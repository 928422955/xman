//! 仅主窗口可检查签名更新，安装包和下载权限始终留在宿主进程。
mod github;

use crate::window_state;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, time::Duration};
use tauri::{ipc::Channel, AppHandle, Manager, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const CHECK_FAILED: &str = "检查失败，点击重试";
const MANUAL_UPDATE: &str = "manualUpdate";

#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Package>>);

struct Package {
    update: Update,
    cli: Option<github::Package>,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum UpdateInfo {
    Available { version: String, ready: bool },
    Manual { releases: String },
}

#[derive(Deserialize)]
struct Release {
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
    size: u64,
    browser_download_url: String,
}

/// 仅发布流水线注入签名配置的正式版启用更新。
pub fn enabled(app: &AppHandle) -> bool {
    !cfg!(debug_assertions) && app.config().plugins.0.contains_key("updater")
}

/// 只缓存一份安装包，版本和签名始终以本次检查的结果为准。
fn cache_path(app: &AppHandle) -> Result<PathBuf, &'static str> {
    let directory = app.path().app_cache_dir().map_err(|_| "无法读取更新目录")?;
    Ok(directory.join("pending-update.bin"))
}

/// 私有仓库只向固定的 GitHub API 地址发送用户在本机配置的只读令牌。
async fn token_update(app: &AppHandle, repo: &str, token: &str) -> Result<Option<Update>, &'static str> {
    let base = format!("https://api.github.com/repos/{repo}/releases");
    let response = reqwest::Client::new()
        .get(format!("{base}/latest"))
        .header("User-Agent", "XMan-Updater")
        .bearer_auth(token.trim())
        .timeout(CHECK_TIMEOUT)
        .send().await.map_err(|_| CHECK_FAILED)?;
    if matches!(response.status().as_u16(), 401 | 403 | 404) {
        return Err(MANUAL_UPDATE);
    }
    let release: Release = response.error_for_status().map_err(|_| CHECK_FAILED)?
        .json().await.map_err(|_| CHECK_FAILED)?;
    let manifest = release.assets.iter().find(|asset| asset.name == "latest.json").ok_or(CHECK_FAILED)?;
    let endpoint = Url::parse(&format!("{base}/assets/{}", manifest.id)).map_err(|_| CHECK_FAILED)?;
    let updater = app.updater_builder()
        .endpoints(vec![endpoint]).map_err(|_| CHECK_FAILED)?
        .header("Accept", "application/octet-stream").map_err(|_| CHECK_FAILED)?
        .header("Authorization", format!("Bearer {}", token.trim())).map_err(|_| CHECK_FAILED)?
        .timeout(CHECK_TIMEOUT)
        .build().map_err(|_| CHECK_FAILED)?;
    let Some(mut update) = updater.check().await.map_err(|_| CHECK_FAILED)? else {
        return Ok(None);
    };
    let asset = release.assets.iter()
        .find(|asset| asset.browser_download_url == update.download_url.as_str())
        .ok_or(CHECK_FAILED)?;
    update.download_url = Url::parse(&format!("{base}/assets/{}", asset.id)).map_err(|_| CHECK_FAILED)?;
    Ok(Some(update))
}

/// 先尝试公开发布地址，兼容私有构建安装后仓库转为公开的情形。
async fn private_update(app: &AppHandle, repo: &str) -> Result<Option<Package>, &'static str> {
    if let Ok(public) = app.updater_builder().timeout(CHECK_TIMEOUT).build().map_err(|_| CHECK_FAILED)?.check().await {
        return Ok(public.map(|update| Package { update, cli: None }));
    }
    if let Ok(token) = std::env::var("XMAN_UPDATE_TOKEN") {
        if !token.trim().is_empty() {
            match token_update(app, repo, &token).await {
                Err(MANUAL_UPDATE) => {}
                result => return result.map(|item| item.map(|update| Package { update, cli: None })),
            }
        }
    }
    let (release, manifest) = github::manifest(repo).await?;
    let updater = app.updater().map_err(|_| CHECK_FAILED)?;
    let Some(update) = updater.restore_update(manifest).map_err(|_| CHECK_FAILED)? else {
        return Ok(None);
    };
    let asset = release.assets.iter()
        .find(|asset| asset.browser_download_url == update.download_url.as_str())
        .ok_or(CHECK_FAILED)?;
    Ok(Some(Package { update, cli: Some(github::Package::new(repo, asset)) }))
}

/// 只接受高于本地版本的更新，重复检查不会丢弃已下载的包。
#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<Option<UpdateInfo>, &'static str> {
    if !enabled(&app) {
        return Err("此版本不支持更新");
    }
    let mut state = pending.0.try_lock().map_err(|_| "更新处理中")?;
    let mut update = match option_env!("XMAN_PRIVATE_REPO").filter(|repo| !repo.is_empty()) {
        Some(repo) => match private_update(&app, repo).await {
            Err(MANUAL_UPDATE) => {
                *state = None;
                return Ok(Some(UpdateInfo::Manual {
                    releases: format!("https://github.com/{repo}/releases/latest"),
                }));
            }
            result => result?,
        },
        None => app.updater_builder().timeout(CHECK_TIMEOUT).build()
            .map_err(|_| CHECK_FAILED)?.check().await.map_err(|_| CHECK_FAILED)?
            .map(|update| Package { update, cli: None }),
    };
    let path = cache_path(&app)?;
    let info = update.as_mut().map(|package| {
        let item = &mut package.update;
        let ready = fs::read(&path).is_ok_and(|bytes| item.verify(&bytes).is_ok());
        if ready {
            item.headers.clear();
        }
        UpdateInfo::Available { version: item.version.clone(), ready }
    });
    if !matches!(&info, Some(UpdateInfo::Available { ready: true, .. })) {
        let _ = fs::remove_file(path);
    }
    *state = update;
    Ok(info)
}

/// 分块下载并按整数百分比通知界面，验签成功后才允许安装。
#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
    progress: Channel<u8>,
) -> Result<(), &'static str> {
    let mut state = pending.0.try_lock().map_err(|_| "更新处理中")?;
    let Package { update, cli } = state.as_mut().ok_or(CHECK_FAILED)?;
    let path = cache_path(&app)?;
    let directory = path.parent().ok_or("无法读取更新目录")?;
    fs::create_dir_all(directory).map_err(|_| "无法创建更新目录")?;
    let bytes = match cli {
        Some(asset) => {
            let bytes = asset.download(&progress).await.map_err(|_| "下载失败，点击重试")?;
            update.verify(&bytes).map_err(|_| "更新包验签失败")?;
            bytes
        }
        None => download_direct(update, progress).await?,
    };
    fs::write(path, bytes).map_err(|_| "无法保存更新包")?;
    update.headers.clear();
    Ok(())
}

/// 公开发布和显式令牌下载沿用 Tauri 的分块进度与签名验证。
async fn download_direct(update: &mut Update, progress: Channel<u8>) -> Result<Vec<u8>, &'static str> {
    update.timeout = Some(Duration::from_secs(600));
    let mut received = 0;
    let mut reported = 0;
    update.download(
        |chunk, total| {
            received += chunk as u64;
            if let Some(size) = total.filter(|size| *size > 0) {
                let percent = (received * 100 / size).min(99) as u8;
                if percent > reported {
                    reported = percent;
                    let _ = progress.send(percent);
                }
            }
        },
        || {},
    ).await.map_err(|_| "下载或验签失败")
}

/// 用户确认后保存窗口状态，Windows 由安装器重启，其余平台由宿主重启。
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), &'static str> {
    let state = pending.0.try_lock().map_err(|_| "更新处理中")?;
    let update = &state.as_ref().ok_or(CHECK_FAILED)?.update;
    let path = cache_path(&app)?;
    let bytes = fs::read(&path).map_err(|_| "请重新检查更新")?;
    window_state::flush(&app);
    update.install(bytes).map_err(|_| "安装失败，请重新检查")?;
    let _ = fs::remove_file(path);
    app.request_restart();
    Ok(())
}
