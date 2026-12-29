//! 将帖子里的站外链接交给系统默认浏览器打开。
use tauri::Url;

/// 只接受不带凭据的 http/https 链接，其他协议或超长地址直接拒绝。
#[tauri::command]
pub fn open_external(url: String) -> Result<(), &'static str> {
    if url.len() > 2048 {
        return Err("链接过长");
    }
    let parsed = Url::parse(url.trim()).map_err(|_| "链接无效")?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("链接无效");
    }
    webbrowser::open(parsed.as_str()).map_err(|_| "无法打开默认浏览器")
}
