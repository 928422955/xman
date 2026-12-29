//! 通过登录网页的会话访问 X 官方网页接口，负责阅读、分页和互动。
use crate::resource::{valid_handle, valid_id, NotificationFilter, ProfileTab, Resource, SearchOrder};
use crate::x_api::{parse_translation, XClient};
use crate::x_parser::{parse_author, parse_page, profile_from_user};
use serde_json::{json, Map, Value};
use std::{
    cmp::Ordering,
    collections::BTreeMap,
    path::PathBuf,
};
use tauri::{Manager, Url, Webview};
use tokio::sync::Mutex;

const MAX_UPLOAD_BYTES: usize = 80 * 1024 * 1024;

pub struct Reader {
    view: Webview,
    cache_file: Option<PathBuf>,
    account: Mutex<Option<Value>>,
    cookies: Mutex<Vec<(String, String)>>,
}

impl Reader {
    /// 保留登录网页以读取当前会话 cookie，并准备接口目录缓存位置。
    pub fn new(view: Webview) -> Self {
        let cache_file = view
            .app_handle()
            .path()
            .app_cache_dir()
            .ok()
            .map(|directory| directory.join("web-client-catalog.json"));
        Self {
            view,
            cache_file,
            account: Mutex::new(None),
            cookies: Mutex::new(Vec::new()),
        }
    }

    /// 读取指定阅读目标的一页内容，首页、搜索、个人页和会话共用同一协议结构。
    pub async fn read(&self, source: Resource, cursor: Option<&str>) -> Result<Value, &'static str> {
        let _ = source.url()?;
        if cursor.is_some_and(|value| !valid_cursor(value)) {
            return Err("分页位置无效");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let account = self.load_account(&client).await?;
        let mut profile = None;
        let root = match &source {
            Resource::Following => {
                client
                    .graph_ql("HomeLatestTimeline", home_variables(true, cursor), Some(true))
                    .await?
            }
            Resource::ForYou => {
                client
                    .graph_ql("HomeTimeline", home_variables(false, cursor), Some(true))
                    .await?
            }
            Resource::Explore => {
                client
                    .graph_ql("ExplorePage", explore_variables(cursor), None)
                    .await?
            }
            Resource::Bookmarks => {
                client
                    .graph_ql("Bookmarks", bookmarks_variables(cursor), None)
                    .await?
            }
            Resource::Notifications { filter } => {
                client
                    .graph_ql(
                        "NotificationsTimeline",
                        notification_variables(filter, cursor),
                        None,
                    )
                    .await?
            }
            Resource::Search { query, order } => {
                client
                    .graph_ql("SearchTimeline", search_variables(query, order, cursor), None)
                    .await?
            }
            Resource::Profile { username, tab } => {
                let user_root = client
                    .graph_ql("UserByScreenName", user_variables(username), None)
                    .await?;
                let user_result = &user_root["data"]["user"]["result"];
                profile = profile_from_user(user_result);
                let user_id = user_result
                    .get("rest_id")
                    .and_then(Value::as_str)
                    .ok_or("用户名无效")?;
                let (operation, variables) = profile_variables(tab, user_id, cursor);
                client.graph_ql(operation, variables, None).await?
            }
            Resource::Thread { id, .. } => {
                client
                    .graph_ql("TweetDetail", thread_variables(id, cursor), None)
                    .await?
            }
        };
        let parsed = parse_page(&root);
        let meta = page_meta(&parsed.tweets, parsed.next_token, parsed.top_cursor);
        Ok(json!({
            "account": account,
            "profile": profile,
            "notifications": parsed.notifications,
            "trends": parsed.trends,
            "posts": {
                "data": parsed.tweets,
                "includes": { "users": parsed.users, "media": parsed.media },
                "meta": meta,
            }
        }))
    }

    /// 读取指定用户的关注或粉丝列表，返回作者、账号和下一页游标。
    pub async fn connections(
        &self,
        username: &str,
        kind: &str,
        cursor: Option<&str>,
    ) -> Result<Value, &'static str> {
        if !valid_handle(username) {
            return Err("用户名无效");
        }
        if cursor.is_some_and(|value| !valid_cursor(value)) {
            return Err("分页位置无效");
        }
        let operation = match kind {
            "followers" => "Followers",
            "following" => "Following",
            _ => return Err("不支持的用户列表"),
        };
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let account = self.load_account(&client).await?;
        let user_root = client
            .graph_ql("UserByScreenName", user_variables(username), None)
            .await?;
        let user_id = user_root["data"]["user"]["result"]
            .get("rest_id")
            .and_then(Value::as_str)
            .ok_or("用户名无效")?;
        let mut variables = Map::new();
        variables.insert("userId".to_string(), json!(user_id));
        variables.insert("count".to_string(), json!(20));
        variables.insert("includePromotedContent".to_string(), json!(false));
        if let Some(page) = cursor {
            variables.insert("cursor".to_string(), json!(page));
        }
        let root = client.graph_ql(operation, variables, None).await?;
        let parsed = parse_page(&root);
        Ok(json!({
            "account": account,
            "users": parsed.users,
            "meta": { "next_token": parsed.next_token, "result_count": parsed.users.len() }
        }))
    }

    /// 切换点赞、转发或书签，直接提交对应接口并返回期望状态。
    pub async fn action(&self, id: &str, action: &str, desired: bool) -> Result<Value, &'static str> {
        if !valid_id(id) {
            return Err("帖子编号无效");
        }
        if !matches!(action, "like" | "repost" | "bookmark") {
            return Err("不支持的操作");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        match action {
            "like" => {
                let operation = if desired { "FavoriteTweet" } else { "UnfavoriteTweet" };
                client.graph_ql(operation, single_variable("tweet_id", id), None).await?;
            }
            "repost" => {
                let operation = if desired { "CreateRetweet" } else { "DeleteRetweet" };
                let mut variables = Map::new();
                if desired {
                    variables.insert("tweet_id".to_string(), json!(id));
                } else {
                    variables.insert("source_tweet_id".to_string(), json!(id));
                }
                variables.insert("dark_request".to_string(), json!(false));
                client.graph_ql(operation, variables, None).await?;
            }
            _ => {
                let operation = if desired { "CreateBookmark" } else { "DeleteBookmark" };
                client.graph_ql(operation, single_variable("tweet_id", id), None).await?;
            }
        }
        Ok(json!({ "state": "ok", "active": desired, "count": Value::Null }))
    }

    /// 发布新帖、回复或引用帖，返回站点确认后的帖子编号。
    pub async fn publish(
        &self,
        text: &str,
        reply_to: Option<&str>,
        quote_url: Option<&str>,
        media_ids: &[String],
    ) -> Result<Value, &'static str> {
        let text = text.trim();
        if text.is_empty() && media_ids.is_empty() && quote_url.is_none() {
            return Err("请输入内容");
        }
        if weighted_length(text) > 280 {
            return Err("内容超过 280 字限制");
        }
        if media_ids.len() > 4 {
            return Err("最多添加 4 个媒体文件");
        }
        for id in media_ids {
            if !valid_id(id) {
                return Err("媒体编号无效");
            }
        }
        if let Some(parent) = reply_to {
            if !valid_id(parent) {
                return Err("回复的帖子编号无效");
            }
        }
        if let Some(url) = quote_url {
            if !valid_status_url(url) {
                return Err("引用的帖子链接无效");
            }
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let mut variables = Map::new();
        variables.insert("tweet_text".to_string(), json!(text));
        variables.insert("dark_request".to_string(), json!(false));
        let entities = media_ids
            .iter()
            .map(|id| json!({ "media_id": id, "tagged_users": [] }))
            .collect::<Vec<_>>();
        variables.insert(
            "media".to_string(),
            json!({ "media_entities": entities, "possibly_sensitive": false }),
        );
        variables.insert("semantic_annotation_ids".to_string(), json!([]));
        variables.insert("disallowed_reply_options".to_string(), Value::Null);
        if let Some(parent) = reply_to {
            variables.insert(
                "reply".to_string(),
                json!({ "in_reply_to_tweet_id": parent, "exclude_reply_user_ids": [] }),
            );
        }
        if let Some(url) = quote_url {
            variables.insert("attachment_url".to_string(), json!(url));
        }
        let payload = client.graph_ql("CreateTweet", variables, None).await?;
        let id = created_tweet_id(&payload).ok_or("发布未被 X 确认，请刷新查看")?;
        Ok(json!({ "id": id }))
    }

    /// 删除当前账号自己的帖子，删除结果以站点响应为准。
    pub async fn delete(&self, id: &str) -> Result<Value, &'static str> {
        if !valid_id(id) {
            return Err("帖子编号无效");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let mut variables = Map::new();
        variables.insert("tweet_id".to_string(), json!(id));
        variables.insert("dark_request".to_string(), json!(false));
        client.graph_ql("DeleteTweet", variables, None).await?;
        Ok(json!({ "state": "ok" }))
    }

    /// 置顶或取消置顶当前账号的帖子，结果以站点响应为准。
    pub async fn pin(&self, id: &str, pinned: bool) -> Result<Value, &'static str> {
        if !valid_id(id) {
            return Err("帖子编号无效");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let operation = if pinned { "PinTweet" } else { "UnpinTweet" };
        client
            .graph_ql(operation, single_variable("tweet_id", id), None)
            .await?;
        Ok(json!({ "state": "ok", "active": pinned }))
    }

    /// 校验大小和类型后上传图片、GIF 或视频，并返回站点媒体编号。
    pub async fn upload_media(&self, mime_type: &str, bytes: &[u8]) -> Result<Value, &'static str> {
        if bytes.is_empty() {
            return Err("媒体文件为空");
        }
        if bytes.len() > MAX_UPLOAD_BYTES {
            return Err("媒体文件不能超过 80MB");
        }
        if !mime_type.starts_with("image/") && !mime_type.starts_with("video/") {
            return Err("不支持的媒体类型");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        client.upload_media(mime_type, bytes).await
    }

    /// 通过网页会话切换关注、静音或屏蔽状态。
    pub async fn relationship(
        &self,
        user_id: &str,
        action: &str,
        desired: bool,
    ) -> Result<Value, &'static str> {
        if !valid_id(user_id) {
            return Err("用户编号无效");
        }
        let path = match (action, desired) {
            ("follow", true) => "/i/api/1.1/friendships/create.json",
            ("follow", false) => "/i/api/1.1/friendships/destroy.json",
            ("mute", true) => "/i/api/1.1/mutes/users/create.json",
            ("mute", false) => "/i/api/1.1/mutes/users/destroy.json",
            ("block", true) => "/i/api/1.1/blocks/create.json",
            ("block", false) => "/i/api/1.1/blocks/destroy.json",
            _ => return Err("不支持的操作"),
        };
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        client.rest_post_form(path, &[("user_id", user_id)]).await?;
        Ok(json!({ "state": "ok", "active": desired }))
    }

    /// 从当前账号的粉丝列表中移除指定用户，结果以站点返回的成功类型为准。
    pub async fn remove_follower(&self, user_id: &str) -> Result<Value, &'static str> {
        if !valid_id(user_id) {
            return Err("用户编号无效");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let payload = client
            .graph_ql("RemoveFollower", single_variable("target_user_id", user_id), None)
            .await?;
        let typename = payload["data"]["remove_follower"]["__typename"]
            .as_str()
            .unwrap_or("");
        if typename != "UnfollowSuccessResult" {
            return Err("移除粉丝未成功");
        }
        Ok(json!({ "state": "ok" }))
    }

    /// 通过当前网页会话更新昵称、简介、位置和网站，成功后同步账号缓存。
    pub async fn update_profile(
        &self,
        name: &str,
        bio: &str,
        location: &str,
        url: &str,
    ) -> Result<Value, &'static str> {
        let name = name.trim();
        let bio = bio.trim();
        let location = location.trim();
        let url = url.trim();
        if name.is_empty() || name.chars().count() > 50 {
            return Err("名称需要为 1 至 50 个字符");
        }
        if bio.chars().count() > 160 {
            return Err("简介不能超过 160 个字符");
        }
        if location.chars().count() > 30 {
            return Err("位置不能超过 30 个字符");
        }
        if url.chars().count() > 100 {
            return Err("网站地址不能超过 100 个字符");
        }
        if !url.is_empty() && !url.starts_with("http://") && !url.starts_with("https://") {
            return Err("网站地址需要以 http:// 或 https:// 开头");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        client
            .rest_post_form(
                "/i/api/1.1/account/update_profile.json",
                &[
                    ("name", name),
                    ("description", bio),
                    ("location", location),
                    ("url", url),
                ],
            )
            .await?;
        let mut account = self.account.lock().await;
        if let Some(Value::Object(object)) = account.as_mut() {
            object.insert("name".to_string(), json!(name));
            object.insert("bio".to_string(), json!(bio));
        }
        Ok(json!({ "state": "ok" }))
    }

    /// 读取当前账号的未读通知数量，响应缺少计数时按零处理。
    pub async fn unread_notifications(&self) -> Result<Value, &'static str> {
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let payload = client.notification_unread_count().await?;
        Ok(json!({ "count": extract_unread_count(&payload) }))
    }

    /// 把指定通知分类标记到最新游标，避免重新打开客户端后未读角标再次出现。
    pub async fn mark_notifications_read(
        &self,
        filter: &str,
        cursor: &str,
    ) -> Result<Value, &'static str> {
        if !valid_cursor(cursor) {
            return Err("通知游标无效");
        }
        let timeline_type = match filter {
            "all" => "all",
            "priority" => "priority",
            "mentions" => "mentions",
            _ => return Err("不支持的通知类型"),
        };
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let path = format!("/2/notifications/{timeline_type}/last_seen_cursor.json");
        client
            .post_api_json(&path, json!({ "cursor": cursor }))
            .await?;
        Ok(json!({ "state": "ok" }))
    }

    /// 读取当前登录账号并缓存，网络异常时允许列表继续以匿名信息展示。
    async fn load_account(&self, client: &XClient) -> Result<Option<Value>, &'static str> {
        if let Some(account) = self.account.lock().await.clone() {
            return Ok(Some(account));
        }
        let settings = match client.rest_get("/i/api/1.1/account/settings.json").await {
            Ok(value) => value,
            Err("expired") => return Err("expired"),
            Err(_) => return Ok(None),
        };
        let Some(screen_name) = settings.get("screen_name").and_then(Value::as_str) else {
            return Ok(None);
        };
        let fallback = json!({
            "id": screen_name,
            "name": screen_name,
            "username": screen_name,
            "profile_image_url": null,
        });
        let account = match client.graph_ql("UserByScreenName", user_variables(screen_name), None).await {
            Ok(root) => parse_author(&root["data"]["user"]["result"]).unwrap_or(fallback),
            Err("expired") => return Err("expired"),
            Err(_) => fallback,
        };
        *self.account.lock().await = Some(account.clone());
        Ok(Some(account))
    }

    /// 用当前网页会话调用 X 官方翻译接口，并整理成界面需要的译文结构。
    pub async fn translate(&self, id: &str, destination: &str) -> Result<Value, &'static str> {
        if !valid_id(id) {
            return Err("帖子编号无效");
        }
        let cookies = self.cookies().await?;
        let client = XClient::new(cookies, self.cache_file.clone())?;
        if !client.signed_in() {
            return Err("expired");
        }
        let payload = client
            .translate_tweet(id, Some(destination), "Google", destination)
            .await?;
        parse_translation(&payload)
    }

    /// 从登录网页读取当前存储的 cookie，失败时沿用上一次成功读取的结果。
    async fn cookies(&self) -> Result<Vec<(String, String)>, &'static str> {
        if let Ok(fresh) = read_cookies(&self.view) {
            if has_auth(&fresh) {
                *self.cookies.lock().await = fresh.clone();
                return Ok(fresh);
            }
            let cached = self.cookies.lock().await.clone();
            if has_auth(&cached) {
                return Ok(cached);
            }
            if !fresh.is_empty() {
                return Ok(fresh);
            }
        }
        let cached = self.cookies.lock().await.clone();
        if cached.is_empty() {
            return Err("无法读取登录状态");
        }
        Ok(cached)
    }
}

/// 从网页存储里筛出 X 站点 cookie，按名称整理成可预测的请求头顺序。
fn read_cookies(view: &Webview) -> Result<Vec<(String, String)>, &'static str> {
    let cookies = view.cookies().map_err(|_| "无法读取登录状态")?;
    let mut values = BTreeMap::new();
    for cookie in cookies {
        let domain = cookie
            .domain()
            .unwrap_or("")
            .trim_start_matches('.')
            .to_ascii_lowercase();
        let relevant = domain == "x.com"
            || domain == "twitter.com"
            || domain.ends_with(".x.com")
            || domain.ends_with(".twitter.com");
        if !relevant || cookie.value().is_empty() {
            continue;
        }
        values.insert(cookie.name().to_string(), cookie.value().to_string());
    }
    Ok(values.into_iter().collect())
}

/// 判断 cookie 列表是否包含登录和写请求所需的会话项。
fn has_auth(cookies: &[(String, String)]) -> bool {
    let auth = cookies
        .iter()
        .any(|(name, value)| name == "auth_token" && !value.is_empty());
    let csrf = cookies
        .iter()
        .any(|(name, value)| name == "ct0" && !value.is_empty());
    auth && csrf
}

/// 只接受站点返回的短游标字符串，拒绝控制字符和超长输入。
fn valid_cursor(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 2048
        && value.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
}

/// 构造首页时间线变量，推荐流首页额外带上空的已看编号。
fn home_variables(following: bool, cursor: Option<&str>) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert("count".to_string(), json!(20));
    variables.insert("includePromotedContent".to_string(), json!(false));
    variables.insert("latestControlAvailable".to_string(), json!(true));
    variables.insert(
        "requestContext".to_string(),
        json!(if cursor.is_none() { "launch" } else { "ptr" }),
    );
    variables.insert("withCommunity".to_string(), json!(true));
    if let Some(cursor) = cursor {
        variables.insert("cursor".to_string(), json!(cursor));
    }
    if !following {
        variables.insert("seenTweetIds".to_string(), json!([]));
    }
    variables
}

/// 构造探索页时间线变量，沿用官方网页端的上下文标记和续页游标。
fn explore_variables(cursor: Option<&str>) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert("cursor".to_string(), json!(cursor.unwrap_or("")));
    variables.insert("context".to_string(), json!("FETCH_EXPLORE_GQL"));
    variables
}

/// 构造书签时间线变量。
fn bookmarks_variables(cursor: Option<&str>) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert("count".to_string(), json!(20));
    variables.insert("includePromotedContent".to_string(), json!(false));
    if let Some(cursor) = cursor {
        variables.insert("cursor".to_string(), json!(cursor));
    }
    variables
}

/// 构造通知时间线变量，按界面筛选全部、优先或提及。
fn notification_variables(filter: &NotificationFilter, cursor: Option<&str>) -> Map<String, Value> {
    let timeline_type = match filter {
        NotificationFilter::All => "All",
        NotificationFilter::Priority => "Priority",
        NotificationFilter::Mentions => "Mentions",
    };
    let mut variables = Map::new();
    variables.insert("timeline_type".to_string(), json!(timeline_type));
    variables.insert("count".to_string(), json!(20));
    if let Some(cursor) = cursor {
        variables.insert("cursor".to_string(), json!(cursor));
    }
    variables
}

/// 构造搜索变量，按界面排序切换热门或最新。
fn search_variables(query: &str, order: &SearchOrder, cursor: Option<&str>) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert("rawQuery".to_string(), json!(query.trim()));
    variables.insert("count".to_string(), json!(20));
    variables.insert("querySource".to_string(), json!("typed_query"));
    let product = match order {
        SearchOrder::Top => "Top",
        SearchOrder::Latest => "Latest",
        SearchOrder::People => "People",
        SearchOrder::Media => "Media",
    };
    variables.insert("product".to_string(), json!(product));
    variables.insert("withGrokTranslatedBio".to_string(), json!(false));
    if let Some(cursor) = cursor {
        variables.insert("cursor".to_string(), json!(cursor));
    }
    variables
}

/// 构造个人页不同分类的查询操作和变量。
fn profile_variables(tab: &ProfileTab, user_id: &str, cursor: Option<&str>) -> (&'static str, Map<String, Value>) {
    let (operation, mut variables) = match tab {
        ProfileTab::Posts => {
            let mut variables = Map::new();
            variables.insert("userId".to_string(), json!(user_id));
            variables.insert("count".to_string(), json!(20));
            variables.insert("includePromotedContent".to_string(), json!(false));
            variables.insert("withQuickPromoteEligibilityTweetFields".to_string(), json!(true));
            variables.insert("withVoice".to_string(), json!(true));
            ("UserTweets", variables)
        }
        ProfileTab::Replies => {
            let mut variables = Map::new();
            variables.insert("userId".to_string(), json!(user_id));
            variables.insert("count".to_string(), json!(20));
            variables.insert("includePromotedContent".to_string(), json!(false));
            variables.insert("withCommunity".to_string(), json!(true));
            variables.insert("withVoice".to_string(), json!(true));
            ("UserTweetsAndReplies", variables)
        }
        ProfileTab::Media => ("UserMedia", media_profile_variables(user_id)),
        ProfileTab::Likes => ("Likes", media_profile_variables(user_id)),
    };
    if let Some(cursor) = cursor {
        variables.insert("cursor".to_string(), json!(cursor));
    }
    (operation, variables)
}

/// 个人页媒体和喜欢列表共用的基础变量。
fn media_profile_variables(user_id: &str) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert("userId".to_string(), json!(user_id));
    variables.insert("count".to_string(), json!(20));
    variables.insert("includePromotedContent".to_string(), json!(false));
    variables.insert("withClientEventToken".to_string(), json!(false));
    variables.insert("withBirdwatchNotes".to_string(), json!(false));
    variables.insert("withVoice".to_string(), json!(true));
    variables
}

/// 构造单条帖子会话变量，续页时附带会话来源。
fn thread_variables(id: &str, cursor: Option<&str>) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert("focalTweetId".to_string(), json!(id));
    variables.insert("referrer".to_string(), json!("tweet"));
    variables.insert("with_rux_injections".to_string(), json!(false));
    variables.insert("rankingMode".to_string(), json!("Relevance"));
    variables.insert("includePromotedContent".to_string(), json!(false));
    variables.insert("withCommunity".to_string(), json!(true));
    variables.insert("withQuickPromoteEligibilityTweetFields".to_string(), json!(true));
    variables.insert("withBirdwatchNotes".to_string(), json!(true));
    variables.insert("withVoice".to_string(), json!(true));
    if let Some(cursor) = cursor {
        variables.insert("cursor".to_string(), json!(cursor));
    }
    variables
}

/// 构造按用户名查询资料的变量。
fn user_variables(screen_name: &str) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert("screen_name".to_string(), json!(screen_name));
    variables.insert("withGrokTranslatedBio".to_string(), json!(false));
    variables
}

/// 构造只包含一个字段的互动变量。
fn single_variable(name: &str, value: &str) -> Map<String, Value> {
    let mut variables = Map::new();
    variables.insert(name.to_string(), json!(value));
    variables
}

/// 汇总当前页的帖子水位、顶部游标和下一页游标，保持与界面缓存逻辑一致。
fn page_meta(tweets: &[Value], next_token: Option<String>, top_cursor: Option<String>) -> Value {
    let mut meta = Map::new();
    if let Some(token) = next_token {
        meta.insert("next_token".to_string(), json!(token));
    }
    if let Some(cursor) = top_cursor {
        meta.insert("top_cursor".to_string(), json!(cursor));
    }
    if tweets.is_empty() {
        return Value::Object(meta);
    }
    let ids = tweets
        .iter()
        .filter_map(|tweet| tweet.get("id").and_then(Value::as_str))
        .collect::<Vec<_>>();
    let newest = ids.iter().copied().max_by(|left, right| compare_ids(left, right));
    let oldest = ids.iter().copied().min_by(|left, right| compare_ids(left, right));
    meta.insert("result_count".to_string(), json!(tweets.len()));
    if let Some(id) = newest {
        meta.insert("newest_id".to_string(), json!(id));
    }
    if let Some(id) = oldest {
        meta.insert("oldest_id".to_string(), json!(id));
    }
    Value::Object(meta)
}

/// 按雪花编号长度和字典序比较帖子新旧。
fn compare_ids(left: &str, right: &str) -> Ordering {
    let left = left.trim_start_matches('0');
    let right = right.trim_start_matches('0');
    left.len().cmp(&right.len()).then_with(|| left.cmp(right))
}

/// 按 X 的加权规则估算字数：链接固定 23，宽字符和表情按 2 计。
fn weighted_length(text: &str) -> usize {
    let mut total = 0;
    let mut rest = text;
    while !rest.is_empty() {
        if rest.starts_with("http://") || rest.starts_with("https://") {
            let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
            total += 23;
            rest = &rest[end..];
            continue;
        }
        let Some(character) = rest.chars().next() else {
            break;
        };
        total += if wide_character(character) { 2 } else { 1 };
        rest = &rest[character.len_utf8()..];
    }
    total
}

/// 判断字符是否按双倍权重计入 X 字数。
fn wide_character(character: char) -> bool {
    matches!(
        character as u32,
        0x1100..=0x11ff
            | 0x2e80..=0xa4cf
            | 0xac00..=0xd7a3
            | 0xf900..=0xfaff
            | 0xfe10..=0xfe6f
            | 0xff00..=0xff60
            | 0xffe0..=0xffe6
            | 0x1f000..=0x1faff
            | 0x20000..=0x3fffd
    )
}

/// 校验引用帖地址来自 X 且路径包含状态编号。
fn valid_status_url(raw: &str) -> bool {
    if raw.len() > 2048 {
        return false;
    }
    let Ok(url) = Url::parse(raw) else {
        return false;
    };
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let valid_host = host == "x.com"
        || host.ends_with(".x.com")
        || host == "twitter.com"
        || host.ends_with(".twitter.com");
    if url.scheme() != "https" || !valid_host {
        return false;
    }
    let path = url.path();
    let Some((_, id)) = path.rsplit_once("/status/") else {
        return false;
    };
    valid_id(id)
}

/// 从 CreateTweet 响应里取出新帖编号，兼容可见性包装。
fn created_tweet_id(payload: &Value) -> Option<String> {
    let result = payload
        .get("data")?
        .get("create_tweet")?
        .get("tweet_results")?
        .get("result")?;
    let target = if result.get("__typename").and_then(Value::as_str) == Some("TweetWithVisibilityResults") {
        result.get("tweet")?
    } else {
        result
    };
    target
        .get("rest_id")
        .and_then(Value::as_str)
        .or_else(|| {
            target
                .get("legacy")
                .and_then(|legacy| legacy.get("id_str"))
                .and_then(Value::as_str)
        })
        .map(str::to_string)
}

/// 从通知未读响应里提取数量，兼容顶层计数和嵌套对象两种结构。
fn extract_unread_count(value: &Value) -> u64 {
    let Some(object) = value.as_object() else {
        return 0;
    };
    for key in ["unread_count", "total_unread_count", "count", "notifications"] {
        if let Some(number) = object.get(key).and_then(Value::as_u64) {
            return number;
        }
    }
    for (key, child) in object {
        let lower = key.to_ascii_lowercase();
        if !lower.contains("unread") && !lower.contains("count") {
            continue;
        }
        if let Some(number) = child.as_u64() {
            return number;
        }
        if child.is_object() {
            let nested = extract_unread_count(child);
            if nested > 0 {
                return nested;
            }
        }
    }
    for child in object.values() {
        if !child.is_object() {
            continue;
        }
        let nested = extract_unread_count(child);
        if nested > 0 {
            return nested;
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::extract_unread_count;
    use serde_json::json;

    #[test]
    fn extracts_unread_count_from_common_shapes() {
        assert_eq!(extract_unread_count(&json!({ "unread_count": 7 })), 7);
        assert_eq!(extract_unread_count(&json!({ "data": { "count": 12 } })), 12);
        assert_eq!(extract_unread_count(&json!({ "notifications": { "unread_count": 3 } })), 3);
        assert_eq!(extract_unread_count(&json!({ "notifications": [] })), 0);
    }
}
