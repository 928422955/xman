//! 将阅读操作分派给站点页面或应用授权下的关注时间线。
use base64::Engine;
use crate::auth::{LoginState, Session};
use crate::login_view;
use crate::resource::Resource;
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tauri::{State, Window};

/// 仅向固定的官方接口发送只读请求，不将服务端错误或凭据透传到页面。
async fn fetch(request: reqwest::RequestBuilder) -> Result<Value, &'static str> {
    let response = request.send().await.map_err(|_| "连接 X 失败，请检查网络")?;
    match response.status() {
        StatusCode::UNAUTHORIZED => return Err("expired"),
        StatusCode::PAYMENT_REQUIRED => return Err("X API 额度不足"),
        StatusCode::FORBIDDEN => return Err("当前应用未获得此项读取权限"),
        StatusCode::TOO_MANY_REQUESTS => return Err("请求过于频繁，请稍后再试"),
        status if !status.is_success() => return Err("X 暂时无法返回数据"),
        _ => {}
    }
    let payload = response.json::<Value>().await.map_err(|_| "无法解析 X 响应")?;
    if payload.get("data").is_none() && payload["meta"]["result_count"] != 0 {
        return Err("未能取得请求的数据");
    }
    Ok(payload)
}

/// 使用当前会话读取指定页面，退出或切换账号后丢弃旧结果。
#[tauri::command]
pub async fn timeline(
    window: Window,
    session: State<'_, Session>,
    source: Option<Resource>,
    cursor: Option<String>,
) -> Result<Value, &'static str> {
    let source = source.unwrap_or_default();
    let mut current = session.current.lock().await;
    let token = match &mut *current {
        LoginState::Authorized(login) => login,
        LoginState::Web(reader) => {
            let reader = Arc::clone(reader);
            drop(current);
            let result = reader.read(source, cursor.as_deref()).await;
            let mut active = session.current.lock().await;
            if !matches!(&*active, LoginState::Web(page) if Arc::ptr_eq(page, &reader)) {
                return Err("cancelled");
            }
            if matches!(result, Err("expired")) {
                login_view::close_reader(&window)?;
                *active = LoginState::SignedOut;
                session.reset_database();
            }
            if let Ok(page) = &result {
                if let Ok(mut database) = session.database.lock() {
                    database.identify(&page["account"]);
                }
            }
            return result;
        }
        LoginState::SignedOut => return Err("expired"),
    };
    if source != Resource::Following {
        return Err("当前登录方式不支持该页面");
    }
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build().map_err(|_| "无法初始化连接")?;
    let account = match &token.account {
        Some(user) => user.clone(),
        None => {
            let result = fetch(client.get("https://api.x.com/2/users/me")
                .query(&[("user.fields", "profile_image_url")])
                .bearer_auth(token.access.secret())).await;
            match result {
                Ok(payload) => payload["data"].clone(),
                Err(error) => {
                    if error == "expired" {
                        *current = LoginState::SignedOut;
                    }
                    return Err(error);
                }
            }
        }
    };
    let id = account["id"].as_str()
        .filter(|value| !value.is_empty() && value.chars().all(|digit| digit.is_ascii_digit()))
        .ok_or("未能取得当前账号")?;
    let url = format!("https://api.x.com/2/users/{id}/timelines/reverse_chronological");
    let mut request = client.get(url)
        .bearer_auth(token.access.secret())
        .query(&[
            ("max_results", "10"),
            ("tweet.fields", "created_at,author_id,public_metrics,attachments,note_tweet"),
            ("expansions", "author_id,attachments.media_keys"),
            ("user.fields", "name,username,profile_image_url"),
            ("media.fields", "type,url,preview_image_url,alt_text,width,height"),
        ]);
    if let Some(page) = cursor {
        request = request.query(&[("pagination_token", page)]);
    }
    token.account = Some(account.clone());
    if let Ok(mut database) = session.database.lock() {
        database.identify(&account);
    }
    match fetch(request).await {
        Ok(posts) => Ok(json!({ "account": account, "posts": posts })),
        Err(error) => {
            if error == "expired" {
                *current = LoginState::SignedOut;
            }
            Err(error)
        }
    }
}

/// 读取指定用户的关注或粉丝列表，供个人页关系入口独立分页展示。
#[tauri::command]
pub async fn connections(
    window: Window,
    session: State<'_, Session>,
    username: String,
    kind: String,
    cursor: Option<String>,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.connections(&username, &kind, cursor.as_deref()).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 在网页会话中执行点赞、转发或书签操作，结果以页面实际状态为准。
#[tauri::command]
pub async fn react(
    window: Window,
    session: State<'_, Session>,
    post_id: String,
    action: String,
    active: bool,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.action(&post_id, &action, active).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 发布新帖、回复或引用，返回新帖编号供界面刷新。
#[tauri::command]
pub async fn compose(
    window: Window,
    session: State<'_, Session>,
    text: String,
    reply_to: Option<String>,
    quote_url: Option<String>,
    media_ids: Option<Vec<String>>,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let media_ids = media_ids.unwrap_or_default();
    let result = reader
        .publish(
            &text,
            reply_to.as_deref(),
            quote_url.as_deref(),
            &media_ids,
        )
        .await;
    settle_reader(&window, &session, &reader, result).await
}

/// 删除当前账号发布的帖子。
#[tauri::command]
pub async fn delete_post(
    window: Window,
    session: State<'_, Session>,
    post_id: String,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.delete(&post_id).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 置顶或取消置顶当前账号的帖子。
#[tauri::command]
pub async fn pin_post(
    window: Window,
    session: State<'_, Session>,
    post_id: String,
    pinned: bool,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.pin(&post_id, pinned).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 接收前端读取的媒体内容并上传到 X，供发帖面板附加图片或视频。
#[tauri::command]
pub async fn upload_media(
    window: Window,
    session: State<'_, Session>,
    mime_type: String,
    data: String,
) -> Result<Value, &'static str> {
    if data.len() > 112_000_000 {
        return Err("媒体文件不能超过 80MB");
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| "媒体文件无效")?;
    let reader = current_reader(&session).await?;
    let result = reader.upload_media(&mime_type, &bytes).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 通过网页会话关注、静音或屏蔽指定用户。
#[tauri::command]
pub async fn relationship(
    window: Window,
    session: State<'_, Session>,
    user_id: String,
    action: String,
    active: bool,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.relationship(&user_id, &action, active).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 通过网页会话从当前账号的粉丝中移除指定用户。
#[tauri::command]
pub async fn remove_follower(
    window: Window,
    session: State<'_, Session>,
    user_id: String,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.remove_follower(&user_id).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 更新当前账号的资料文本，供个人页内的编辑弹窗保存。
#[tauri::command]
pub async fn update_profile(
    window: Window,
    session: State<'_, Session>,
    name: String,
    bio: String,
    location: String,
    url: String,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.update_profile(&name, &bio, &location, &url).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 读取当前账号的通知未读数，供主导航和抽屉展示提醒。
#[tauri::command]
pub async fn unread_notifications(
    window: Window,
    session: State<'_, Session>,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.unread_notifications().await;
    settle_reader(&window, &session, &reader, result).await
}

/// 将通知分类标记到最新游标，供前端进入通知页时同步已读状态。
#[tauri::command]
pub async fn mark_notifications_read(
    window: Window,
    session: State<'_, Session>,
    filter: String,
    cursor: String,
) -> Result<Value, &'static str> {
    let reader = current_reader(&session).await?;
    let result = reader.mark_notifications_read(&filter, &cursor).await;
    settle_reader(&window, &session, &reader, result).await
}

/// 取得当前网页登录的读取器，其他登录方式不支持这些写操作。
async fn current_reader(session: &State<'_, Session>) -> Result<Arc<crate::web_feed::Reader>, &'static str> {
    match &*session.current.lock().await {
        LoginState::Web(reader) => Ok(Arc::clone(reader)),
        _ => Err("当前登录方式不支持此操作"),
    }
}

/// 确认会话仍是同一个读取器，并在过期时关闭页面回到登录入口。
async fn settle_reader(
    window: &Window,
    session: &State<'_, Session>,
    reader: &Arc<crate::web_feed::Reader>,
    result: Result<Value, &'static str>,
) -> Result<Value, &'static str> {
    let mut current = session.current.lock().await;
    if !matches!(&*current, LoginState::Web(page) if Arc::ptr_eq(page, reader)) {
        return Err("cancelled");
    }
    if matches!(&result, Err("expired")) {
        login_view::close_reader(window)?;
        *current = LoginState::SignedOut;
        session.reset_database();
    }
    result
}
