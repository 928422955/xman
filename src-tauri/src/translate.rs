//! 使用当前登录网页会话调用 X 官方翻译接口，供界面原地展开译文。
use crate::auth::{LoginState, Session};
use crate::login_view;
use crate::resource::valid_id;
use serde_json::Value;
use std::sync::Arc;
use tauri::{State, Window};

/// 把界面允许的目标语言转换成 X 网页翻译接口使用的小写语言代码。
fn language_code(target: Option<&str>) -> &'static str {
    match target {
        Some("en") => "en",
        _ => "zh-cn",
    }
}

/// 校验帖子编号与目标语言，通过当前网页会话请求官方翻译并返回译文。
#[tauri::command]
pub async fn translate(
    window: Window,
    session: State<'_, Session>,
    post_id: String,
    target: Option<String>,
) -> Result<Value, &'static str> {
    if !valid_id(&post_id) {
        return Err("帖子编号无效");
    }
    let destination = language_code(target.as_deref());
    let reader = match &*session.current.lock().await {
        LoginState::Web(reader) => Arc::clone(reader),
        _ => return Err("当前登录方式不支持翻译"),
    };
    let result = reader.translate(&post_id, destination).await;
    let mut active = session.current.lock().await;
    if !matches!(&*active, LoginState::Web(page) if Arc::ptr_eq(page, &reader)) {
        return Err("cancelled");
    }
    if matches!(result, Err("expired")) {
        login_view::close_reader(&window)?;
        *active = LoginState::SignedOut;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::language_code;

    #[test]
    fn maps_supported_target_languages() {
        assert_eq!(language_code(Some("en")), "en");
        assert_eq!(language_code(Some("zh-CN")), "zh-cn");
        assert_eq!(language_code(None), "zh-cn");
    }
}
