//! 只下载受信媒体域名的内容，保存位置必须由系统对话框返回。
use std::{io::Write, time::Duration};
use tauri::Window;
use tauri_plugin_dialog::DialogExt;

const MAX_IMAGE: u64 = 32 * 1024 * 1024;
const MAX_VIDEO: u64 = 256 * 1024 * 1024;

/// 限定来源、格式和下载体积，不跟随重定向到其他站点。
async fn response(url: &str, video: bool) -> Result<(reqwest::Response, &'static str), &'static str> {
    if !crate::media::valid_source(url, video) {
        return Err("媒体地址无效");
    }
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(180))
        .build().map_err(|_| "无法初始化下载")?
        .get(url).send().await.map_err(|_| "下载失败")?
        .error_for_status().map_err(|_| "下载失败")?;
    let mime = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok()).unwrap_or_default().split(';').next().unwrap_or_default();
    let extension = match (video, mime) {
        (true, "video/mp4") => "mp4",
        (false, "image/jpeg") => "jpg",
        (false, "image/png") => "png",
        (false, "image/webp") => "webp",
        (false, "image/gif") => "gif",
        _ => return Err("不支持的媒体格式"),
    };
    let limit = if video { MAX_VIDEO } else { MAX_IMAGE };
    if response.content_length().is_some_and(|size| size > limit) {
        return Err("媒体文件过大");
    }
    Ok((response, extension))
}

/// 只用媒体路径中的文件标识命名，扩展名取自实际响应，不带查询参数。
fn suggested_name(url: &tauri::Url, extension: &str) -> String {
    let filename = url.path_segments().and_then(|mut parts| parts.next_back()).unwrap_or_default();
    let stem = filename.split_once('.').map_or(filename, |(name, _)| name);
    let id: String = stem.chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_'))
        .take(80).collect();
    if id.is_empty() {
        return format!("XMan.{extension}");
    }
    format!("XMan-{id}.{extension}")
}

/// 将图片字节交给本地界面转换成剪贴板支持的 PNG。
#[tauri::command]
pub async fn media_image(url: String) -> Result<tauri::ipc::Response, &'static str> {
    let (mut response, _) = response(&url, false).await?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "无法读取图片")? {
        if (bytes.len() + chunk.len()) as u64 > MAX_IMAGE {
            return Err("图片过大");
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// 选择目标后分块写入同目录临时文件，下载成功才替换目标文件。
#[tauri::command]
pub async fn save_media(window: Window, url: String, video: bool) -> Result<bool, &'static str> {
    let (mut response, extension) = response(&url, video).await?;
    let dialog = window.dialog().file().set_parent(&window)
        .set_title(if video { "视频另存为" } else { "图片另存为" })
        .add_filter(extension, &[extension]).set_file_name(suggested_name(response.url(), extension));
    let selected = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
        .await.map_err(|_| "无法打开保存窗口")?;
    let Some(file) = selected else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|_| "无效保存位置")?;
    let parent = path.parent().ok_or("无效保存位置")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|_| "无法写入该目录")?;
    let limit = if video { MAX_VIDEO } else { MAX_IMAGE };
    let mut size = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| "下载中断")? {
        size += chunk.len() as u64;
        if size > limit {
            return Err("媒体文件过大");
        }
        temp.write_all(&chunk).map_err(|_| "保存失败")?;
    }
    if size == 0 {
        return Err("媒体内容为空");
    }
    temp.persist(path).map_err(|_| "无法保存文件")?;
    Ok(true)
}
