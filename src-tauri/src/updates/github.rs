//! 让 GitHub CLI 直接读取私有 Release，客户端不接触 CLI 的登录令牌。
use super::{Asset, Release, CHECK_FAILED, CHECK_TIMEOUT, MANUAL_UPDATE};
use std::{
    fs::File,
    io::{ErrorKind, Read, Seek},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
#[cfg(target_os = "macos")]
use std::path::Path;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use tauri::ipc::Channel;

pub(super) struct Package {
    endpoint: String,
    size: u64,
}

/// 从桌面启动时也能找到 Homebrew 安装的 CLI，禁止弹出交互提示。
fn command() -> Command {
    #[cfg(target_os = "macos")]
    let executable = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"].into_iter()
        .find(|path| Path::new(path).is_file()).unwrap_or("gh");
    #[cfg(not(target_os = "macos"))]
    let executable = "gh";
    let mut command = Command::new(executable);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    command.args(["api", "--hostname", "github.com", "--method", "GET"])
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env_remove("GH_DEBUG")
        .env_remove("XMAN_UPDATE_TOKEN")
        .stdin(Stdio::null());
    command
}

/// 只有认证或仓库访问失败才切换到发布页，不向界面转发 CLI 原始输出。
fn failure(code: Option<i32>, mut stderr: File) -> &'static str {
    if code == Some(4) {
        return MANUAL_UPDATE;
    }
    let mut message = String::new();
    if stderr.rewind().is_ok() && stderr.take(2048).read_to_string(&mut message).is_ok() {
        for marker in ["(HTTP 401)", "(HTTP 403)", "(HTTP 404)", "gh auth login"] {
            if message.contains(marker) {
                return MANUAL_UPDATE;
            }
        }
    }
    CHECK_FAILED
}

/// 将响应写入匿名临时文件，超时终止子进程，下载完成前最多报告 99%。
async fn fetch(
    endpoint: &str,
    size: Option<u64>,
    timeout: Duration,
    progress: Option<&Channel<u8>>,
) -> Result<Vec<u8>, &'static str> {
    let mut file = tempfile::tempfile().map_err(|_| CHECK_FAILED)?;
    let stderr = tempfile::tempfile().map_err(|_| CHECK_FAILED)?;
    let mut request = command();
    if size.is_some() {
        request.args(["--header", "Accept: application/octet-stream"]);
    }
    let mut child = request.arg(endpoint)
        .stdout(file.try_clone().map_err(|_| CHECK_FAILED)?)
        .stderr(stderr.try_clone().map_err(|_| CHECK_FAILED)?)
        .spawn().map_err(|error| match error.kind() {
            ErrorKind::NotFound | ErrorKind::PermissionDenied => MANUAL_UPDATE,
            _ => CHECK_FAILED,
        })?;
    let start = Instant::now();
    let mut reported = 0;
    loop {
        let received = file.metadata().map(|info| info.len()).unwrap_or(0);
        if start.elapsed() >= timeout || received > size.unwrap_or(4 * 1024 * 1024) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CHECK_FAILED);
        }
        if let Some(status) = child.try_wait().map_err(|_| CHECK_FAILED)? {
            if !status.success() {
                return Err(failure(status.code(), stderr));
            }
            break;
        }
        if let (Some(total), Some(channel)) = (size, progress) {
            let percent = (received.saturating_mul(100) / total.max(1)).min(99) as u8;
            if percent > reported {
                reported = percent;
                let _ = channel.send(percent);
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    file.rewind().map_err(|_| CHECK_FAILED)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(|_| CHECK_FAILED)?;
    if size.is_some_and(|expected| bytes.len() as u64 != expected) {
        return Err(CHECK_FAILED);
    }
    Ok(bytes)
}

/// 只读取构建时指定仓库的最新发布和同一发布下的清单。
pub(super) async fn manifest(repo: &str) -> Result<(Release, serde_json::Value), &'static str> {
    let endpoint = format!("repos/{repo}/releases/latest");
    let bytes = fetch(&endpoint, None, CHECK_TIMEOUT, None).await?;
    let release: Release = serde_json::from_slice(&bytes).map_err(|_| CHECK_FAILED)?;
    let asset = release.assets.iter().find(|asset| asset.name == "latest.json" && asset.size <= 1024 * 1024)
        .ok_or(CHECK_FAILED)?;
    let package = Package::new(repo, asset);
    let bytes = fetch(&package.endpoint, Some(package.size), CHECK_TIMEOUT, None).await?;
    let manifest = serde_json::from_slice(&bytes).map_err(|_| CHECK_FAILED)?;
    Ok((release, manifest))
}

impl Package {
    /// 固定到检查时选定的资产编号，下载时不重新解析最新版本。
    pub(super) fn new(repo: &str, asset: &Asset) -> Self {
        Self { endpoint: format!("repos/{repo}/releases/assets/{}", asset.id), size: asset.size }
    }

    /// 交给宿主验签后才能持久化为待安装包。
    pub(super) async fn download(&self, progress: &Channel<u8>) -> Result<Vec<u8>, &'static str> {
        fetch(&self.endpoint, Some(self.size), Duration::from_secs(600), Some(progress)).await
    }
}
