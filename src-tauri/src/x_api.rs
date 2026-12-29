//! 使用登录网页的会话访问 X 官方网页接口，并动态维护查询编号与签名材料。
use base64::Engine;
use regex::Regex;
use reqwest::{Client, Method, RequestBuilder, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;

const CATALOG_LIFETIME: u64 = 6 * 3600;
const WEB_CLIENT_BASE: &str = "https://abs.twimg.com/responsive-web/client-web/";
const UPLOAD_URL: &str = "https://upload.x.com/i/media/upload.json";
const UPLOAD_CHUNK: usize = 4 * 1024 * 1024;
const CHUNK_KEYWORDS: [&str; 3] = ["bundle.HomeTimeline", "bundle.Bookmarks", "bundle.Notifications"];
const WEB_BEARER: &str = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

#[cfg(target_os = "macos")]
const USER_AGENT: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
#[cfg(target_os = "windows")]
const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
#[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
const USER_AGENT: &str =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

static CATALOG: OnceLock<Mutex<Option<Catalog>>> = OnceLock::new();

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Operation {
    query_id: String,
    #[serde(rename = "type")]
    kind: String,
    feature_switches: Vec<String>,
    field_toggles: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    operations: HashMap<String, Operation>,
    feature_values: HashMap<String, Value>,
    transaction_key_bytes: Option<Vec<u8>>,
    transaction_animation_key: Option<String>,
    created_at: u64,
}

impl Catalog {
    /// 网页目录构建失败时保留一组已知查询编号，至少让首页和常用操作继续可用。
    fn fallback() -> Self {
        let fallback = [
            ("HomeLatestTimeline", "wMAJeFu5zFKGqVJYUtf1KA", "query"),
            ("HomeTimeline", "gAjp1FPX2H4BOg7InW6LUA", "query"),
            ("ExplorePage", "pacRL-pH8WzSkAzhWAJoGQ", "query"),
            ("Bookmarks", "-o3LMml9J5Q8INq3-2dxlw", "query"),
            ("NotificationsTimeline", "zKYZSMsrh_LCHnDFT0R8zw", "query"),
            ("SearchTimeline", "sWZ1gDRWJeyq091NSuyu8A", "query"),
            ("UserByScreenName", "AMIBMjtxEEATh4z8V9GtRg", "query"),
            ("UserTweets", "7_KBXBpG0zBPRN6UCIV0-w", "query"),
            ("UserTweetsAndReplies", "JttRpZ1SFc67ffAiIdivOw", "query"),
            ("UserMedia", "o3AFZstutfMe1EMu7T_Rqg", "query"),
            ("Likes", "T3d9dQSqYsXq277yhUgNJQ", "query"),
            ("TweetDetail", "lAupyVZsL-_LtGuRfwzAaQ", "query"),
            ("CreateTweet", "XDnXQiTvqHPuGYj-cyt0dQ", "mutation"),
            ("DeleteTweet", "nxpZCY2K-I6QoFHAHeojFQ", "mutation"),
            ("FavoriteTweet", "lI07N6Otwv1PhnEgXILM7A", "mutation"),
            ("UnfavoriteTweet", "ZYKSe-w7KEslx3JhSIk5LA", "mutation"),
            ("CreateRetweet", "mbRO74GrOvSfRcJnlMapnQ", "mutation"),
            ("DeleteRetweet", "ZyZigVsNiFO6v1dEks1eWg", "mutation"),
            ("CreateBookmark", "aoDbu3RHznuiSkQ9aNM67Q", "mutation"),
            ("DeleteBookmark", "Wlmlj2-xzyS1GN3a6cj-mQ", "mutation"),
            ("PinTweet", "VIHsNu89pK-kW35JpHq7Xw", "mutation"),
            ("UnpinTweet", "BhKei844ypCyLYCg0nwigw", "mutation"),
            ("RemoveFollower", "QpNfg0kpPRfjROQ_9eOLXA", "mutation"),
        ];
        let operations = fallback
            .into_iter()
            .map(|(name, query_id, kind)| {
                (name.to_string(), Operation {
                    query_id: query_id.to_string(),
                    kind: kind.to_string(),
                    feature_switches: Vec::new(),
                    field_toggles: Vec::new(),
                })
            })
            .collect();
        Self {
            operations,
            feature_values: HashMap::new(),
            transaction_key_bytes: None,
            transaction_animation_key: None,
            created_at: 0,
        }
    }

    /// 根据目录保存的材料创建本次请求的签名器。
    fn generator(&self) -> Option<TransactionId> {
        let key_bytes = self.transaction_key_bytes.clone()?;
        let animation_key = self.transaction_animation_key.clone()?;
        if key_bytes.len() < 6 || animation_key.is_empty() {
            return None;
        }
        Some(TransactionId { key_bytes, animation_key })
    }
}

/// 按网页会话发起的接口客户端，集中处理请求头、查询目录和会话失效判断。
pub struct XClient {
    client: Client,
    cookies: Vec<(String, String)>,
    cookie_header: String,
    cache_file: Option<PathBuf>,
}

impl XClient {
    /// 建立只使用当前会话 cookie 的客户端，重定向交给状态判断而不自动跟随。
    pub fn new(cookies: Vec<(String, String)>, cache_file: Option<PathBuf>) -> Result<Self, &'static str> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|_| "无法初始化连接")?;
        let cookie_header = cookies
            .iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect::<Vec<_>>()
            .join("; ");
        Ok(Self { client, cookies, cookie_header, cache_file })
    }

    /// 确认会话同时具备登录 cookie 与写请求所需的 CSRF cookie。
    pub fn signed_in(&self) -> bool {
        self.cookie("auth_token").is_some_and(|value| !value.is_empty())
            && self.cookie("ct0").is_some_and(|value| !value.is_empty())
    }

    /// 读取指定名称的会话 cookie，供请求头和会话检查复用。
    fn cookie(&self, name: &str) -> Option<&str> {
        self.cookies
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    /// 发送 GraphQL 请求；查询编号失效或缺少开关时刷新目录并重试。
    pub async fn graph_ql(
        &self,
        operation: &str,
        variables: Map<String, Value>,
        use_post: Option<bool>,
    ) -> Result<Value, &'static str> {
        let mut extra_features = Map::new();
        let mut refreshed = false;
        let mut force_refresh = false;
        for _ in 0..3 {
            let catalog = self.catalog(force_refresh).await?;
            force_refresh = false;
            let Some(entry) = catalog.operations.get(operation) else {
                if !refreshed {
                    refreshed = true;
                    force_refresh = true;
                    continue;
                }
                return Err("X 接口不可用");
            };
            let mut features = Map::new();
            for name in &entry.feature_switches {
                let value = catalog.feature_values.get(name).cloned().unwrap_or(Value::Bool(false));
                features.insert(name.clone(), value);
            }
            for (name, value) in &extra_features {
                features.insert(name.clone(), value.clone());
            }
            let mut toggles = Map::new();
            for name in &entry.field_toggles {
                toggles.insert(name.clone(), Value::Bool(false));
            }
            let path = format!("/i/api/graphql/{}/{}", entry.query_id, operation);
            let is_post = use_post.unwrap_or(entry.kind == "mutation");
            let generator = catalog.generator();
            let request = if is_post {
                let mut body = Map::new();
                body.insert("variables".to_string(), Value::Object(variables.clone()));
                body.insert("queryId".to_string(), Value::String(entry.query_id.clone()));
                if !features.is_empty() {
                    body.insert("features".to_string(), Value::Object(features));
                }
                if !toggles.is_empty() {
                    body.insert("fieldToggles".to_string(), Value::Object(toggles));
                }
                self.api_request(
                    &format!("https://x.com{path}"),
                    Method::POST,
                    Some(Value::Object(body)),
                    &path,
                    generator.as_ref(),
                )?
            } else {
                let mut url = Url::parse(&format!("https://x.com{path}")).map_err(|_| "无法构造请求")?;
                {
                    let mut query = url.query_pairs_mut();
                    query.append_pair("variables", &Value::Object(variables.clone()).to_string());
                    if !features.is_empty() {
                        query.append_pair("features", &Value::Object(features).to_string());
                    }
                    if !toggles.is_empty() {
                        query.append_pair("fieldToggles", &Value::Object(toggles).to_string());
                    }
                }
                self.api_request(url.as_str(), Method::GET, None, &path, generator.as_ref())?
            };
            let (payload, status) = self.perform(request).await?;
            if (200..300).contains(&status) {
                if payload.get("data").is_none() {
                    let message = first_error_message(&payload);
                    if is_auth_message(&message) {
                        return Err("expired");
                    }
                    let mapped = graph_error(&message);
                    if !mapped.is_empty() {
                        return Err(mapped);
                    }
                    return Err("X 无法返回数据");
                }
                return Ok(payload);
            }
            let message = first_error_message(&payload);
            if status == 400 {
                if let Some(index) = message.find("cannot be null:") {
                    for name in message[index + "cannot be null:".len()..].split(',') {
                        let name = name.trim();
                        if !name.is_empty() {
                            extra_features.insert(name.to_string(), Value::Bool(false));
                        }
                    }
                    continue;
                }
            }
            if (status == 404 || status == 400) && !refreshed {
                refreshed = true;
                force_refresh = true;
                continue;
            }
            if is_auth_message(&message) {
                return Err("expired");
            }
            let mapped = graph_error(&message);
            if !mapped.is_empty() {
                return Err(mapped);
            }
            return Err(failure(status, &message));
        }
        Err("X 接口暂时不可用")
    }

    /// 读取账号设置等 REST 接口，沿用当前网页会话的认证头。
    pub async fn rest_get(&self, path: &str) -> Result<Value, &'static str> {
        let catalog = self.catalog(false).await.ok();
        let request = self.api_request(
            &format!("https://x.com{path}"),
            Method::GET,
            None,
            path,
            catalog.as_ref().and_then(Catalog::generator).as_ref(),
        )?;
        let (payload, status) = self.perform(request).await?;
        if (200..300).contains(&status) {
            return Ok(payload);
        }
        Err(failure(status, &first_error_message(&payload)))
    }

    /// 读取未读通知数量，沿用官方网页端的通知计数接口。
    pub async fn notification_unread_count(&self) -> Result<Value, &'static str> {
        let catalog = self.catalog(false).await.ok();
        let path = "/2/notifications/all/unread_count.json";
        let url = format!("https://api.x.com{path}?include_tweet_replies=true");
        let request = self.api_request(
            &url,
            Method::GET,
            None,
            path,
            catalog.as_ref().and_then(Catalog::generator).as_ref(),
        )?;
        let (payload, status) = self.perform(request).await?;
        if (200..300).contains(&status) {
            return Ok(payload);
        }
        let message = first_error_message(&payload);
        if is_auth_message(&message) {
            return Err("expired");
        }
        Err(failure(status, &message))
    }

    /// 提交 JSON 正文到 api.x.com 的 v2 接口，用于同步通知已读游标。
    pub async fn post_api_json(
        &self,
        path: &str,
        body: Value,
    ) -> Result<Value, &'static str> {
        let catalog = self.catalog(false).await.ok();
        let request = self.api_request(
            &format!("https://api.x.com{path}"),
            Method::POST,
            Some(body),
            path,
            catalog.as_ref().and_then(Catalog::generator).as_ref(),
        )?;
        let (payload, status) = self.perform(request).await?;
        if (200..300).contains(&status) {
            return Ok(payload);
        }
        let message = first_error_message(&payload);
        if is_auth_message(&message) {
            return Err("expired");
        }
        Err(failure(status, &message))
    }

    /// 以表单正文调用 v1.1 写接口，关注、静音和屏蔽都沿用当前网页会话。
    pub async fn rest_post_form(&self, path: &str, form: &[(&str, &str)]) -> Result<Value, &'static str> {
        let catalog = self.catalog(false).await.ok();
        let request = self
            .base_request(
                &format!("https://x.com{path}"),
                Method::POST,
                path,
                catalog.as_ref().and_then(Catalog::generator).as_ref(),
            )?
            .form(form);
        let (payload, status) = self.perform(request).await?;
        if (200..300).contains(&status) {
            return Ok(payload);
        }
        let message = first_error_message(&payload);
        if is_auth_message(&message) {
            return Err("expired");
        }
        let mapped = graph_error(&message);
        if !mapped.is_empty() {
            return Err(mapped);
        }
        Err(failure(status, &message))
    }

    /// 分片上传图片、GIF 或视频，返回站点分配的媒体编号。
    pub async fn upload_media(&self, mime_type: &str, bytes: &[u8]) -> Result<Value, &'static str> {
        if bytes.is_empty() {
            return Err("媒体文件为空");
        }
        let category = upload_category(mime_type)?;
        let media_id = self
            .upload_init(mime_type, category, bytes.len())
            .await?;
        let boundary = format!("----XMan{:016x}", rand::random::<u64>());
        let mut offset = 0usize;
        let mut segment = 0usize;
        while offset < bytes.len() {
            let end = (offset + UPLOAD_CHUNK).min(bytes.len());
            self.upload_append(&media_id, segment, &boundary, &bytes[offset..end])
                .await?;
            offset = end;
            segment += 1;
        }
        let mut status = self.upload_finalize(&media_id).await?;
        loop {
            let Some(processing) = status.get("processing_info") else {
                break;
            };
            let state = processing.get("state").and_then(Value::as_str).unwrap_or("");
            if state == "succeeded" {
                break;
            }
            if state == "failed" {
                return Err("X 无法处理该媒体，请检查格式或大小");
            }
            let wait = processing
                .get("check_after_secs")
                .and_then(Value::as_u64)
                .unwrap_or(1)
                .clamp(1, 10);
            tokio::time::sleep(Duration::from_secs(wait)).await;
            status = self.upload_status(&media_id).await?;
        }
        Ok(json!({ "id": media_id }))
    }

    /// 初始化媒体上传会话，读取站点分配的媒体编号。
    async fn upload_init(
        &self,
        mime_type: &str,
        category: &str,
        total_bytes: usize,
    ) -> Result<String, &'static str> {
        let total = total_bytes.to_string();
        let url = Url::parse_with_params(
            UPLOAD_URL,
            &[
                ("command", "INIT"),
                ("total_bytes", &total),
                ("media_type", mime_type),
                ("media_category", category),
            ],
        )
        .map_err(|_| "无法构造上传请求")?;
        let request = self
            .base_request(url.as_str(), Method::POST, "/i/media/upload.json", None)?
            .header("Content-Type", "application/json");
        let (payload, status) = self.perform(request).await?;
        if !(200..300).contains(&status) {
            return Err(upload_failure(&payload, status));
        }
        payload
            .get("media_id_string")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| {
                payload
                    .get("media_id")
                    .and_then(Value::as_u64)
                    .map(|value| value.to_string())
            })
            .ok_or("X 未返回媒体编号")
    }

    /// 上传单个媒体分片，以 multipart 正文提交到媒体服务。
    async fn upload_append(
        &self,
        media_id: &str,
        segment: usize,
        boundary: &str,
        chunk: &[u8],
    ) -> Result<(), &'static str> {
        let segment_index = segment.to_string();
        let url = Url::parse_with_params(
            UPLOAD_URL,
            &[
                ("command", "APPEND"),
                ("media_id", media_id),
                ("segment_index", &segment_index),
            ],
        )
        .map_err(|_| "无法构造上传请求")?;
        let mut body = Vec::with_capacity(chunk.len() + 256);
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"media\"; filename=\"blob\"\r\nContent-Type: application/octet-stream\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(chunk);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        let request = self
            .base_request(url.as_str(), Method::POST, "/i/media/upload.json", None)?
            .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
            .body(body);
        let (payload, status) = self.perform(request).await?;
        if !(200..300).contains(&status) {
            return Err(upload_failure(&payload, status));
        }
        Ok(())
    }

    /// 完成媒体上传并返回转码处理信息。
    async fn upload_finalize(&self, media_id: &str) -> Result<Value, &'static str> {
        let url = Url::parse_with_params(
            UPLOAD_URL,
            &[("command", "FINALIZE"), ("media_id", media_id)],
        )
        .map_err(|_| "无法构造上传请求")?;
        let request = self.base_request(
            url.as_str(),
            Method::POST,
            "/i/media/upload.json",
            None,
        )?;
        let (payload, status) = self.perform(request).await?;
        if !(200..300).contains(&status) {
            return Err(upload_failure(&payload, status));
        }
        Ok(payload)
    }

    /// 查询视频或 GIF 的转码状态，直到成功或失败。
    async fn upload_status(&self, media_id: &str) -> Result<Value, &'static str> {
        let url = Url::parse_with_params(
            UPLOAD_URL,
            &[("command", "STATUS"), ("media_id", media_id)],
        )
        .map_err(|_| "无法构造上传请求")?;
        let request = self.base_request(
            url.as_str(),
            Method::GET,
            "/i/media/upload.json",
            None,
        )?;
        let (payload, status) = self.perform(request).await?;
        if !(200..300).contains(&status) {
            return Err(upload_failure(&payload, status));
        }
        Ok(payload)
    }

    /// 调用 X 网页端自带的帖子翻译接口，按目标语言和翻译来源返回译文。
    pub async fn translate_tweet(
        &self,
        id: &str,
        destination: Option<&str>,
        source: &str,
        language: &str,
    ) -> Result<Value, &'static str> {
        let catalog = self.catalog(false).await.ok();
        let destination = destination
            .map(|value| format!("Some({value})"))
            .unwrap_or_else(|| "None".to_string());
        let path = format!(
            "/i/api/1.1/strato/column/None/tweetId={id},destinationLanguage={destination},translationSource=Some({source}),feature=None,timeout=None,onlyCached=None/translation/service/translateTweet"
        );
        let request = self
            .api_request(
                &format!("https://x.com{path}"),
                Method::GET,
                None,
                &path,
                catalog.as_ref().and_then(Catalog::generator).as_ref(),
            )?
            .header("x-twitter-client-language", language);
        let (payload, status) = self.perform(request).await?;
        if (200..300).contains(&status) {
            return Ok(payload);
        }
        Err(failure(status, &first_error_message(&payload)))
    }

    /// 组装 X 网页客户端需要的认证、会话和签名请求头。
    fn api_request(
        &self,
        url: &str,
        method: Method,
        body: Option<Value>,
        transaction_path: &str,
        generator: Option<&TransactionId>,
    ) -> Result<RequestBuilder, &'static str> {
        let mut request = self
            .base_request(url, method, transaction_path, generator)?
            .header("Content-Type", "application/json");
        if let Some(payload) = body {
            request = request.json(&payload);
        }
        Ok(request)
    }

    /// 组装认证头与签名，正文类型和内容由具体接口补充。
    fn base_request(
        &self,
        url: &str,
        method: Method,
        transaction_path: &str,
        generator: Option<&TransactionId>,
    ) -> Result<RequestBuilder, &'static str> {
        let mut request = self.client.request(method.clone(), url)
            .header("Authorization", format!("Bearer {WEB_BEARER}"))
            .header("x-csrf-token", self.cookie("ct0").unwrap_or_default())
            .header("x-twitter-auth-type", "OAuth2Session")
            .header("x-twitter-active-user", "yes")
            .header("x-twitter-client-language", "en")
            .header("Accept", "*/*")
            .header("Origin", "https://x.com")
            .header("Referer", "https://x.com/")
            .header("User-Agent", USER_AGENT)
            .header("Cookie", &self.cookie_header);
        if let Some(signer) = generator {
            request = request.header("x-client-transaction-id", signer.generate(method.as_str(), transaction_path));
        }
        Ok(request)
    }

    /// 发送请求并解析 JSON，网络错误统一转换成界面可读提示。
    async fn perform(&self, request: RequestBuilder) -> Result<(Value, u16), &'static str> {
        let response = request.send().await.map_err(|_| "连接 X 失败，请检查网络")?;
        let status = response.status().as_u16();
        let bytes = response.bytes().await.map_err(|_| "无法读取 X 响应")?;
        let payload = serde_json::from_slice::<Value>(&bytes).unwrap_or_else(|_| json!({}));
        Ok((payload, status))
    }

    /// 优先复用内存和磁盘目录，过期或强制刷新时重新抓取网页客户端脚本。
    async fn catalog(&self, force: bool) -> Result<Catalog, &'static str> {
        let slot = CATALOG.get_or_init(|| Mutex::new(None));
        let mut guard = slot.lock().await;
        if !force {
            if let Some(cached) = guard.as_ref() {
                if is_fresh(cached.created_at) {
                    return Ok(cached.clone());
                }
            }
            if let Some(cached) = self.cache_file.as_ref().and_then(|path| read_catalog(path)) {
                if is_fresh(cached.created_at) {
                    *guard = Some(cached.clone());
                    return Ok(cached);
                }
            }
        }
        match build_catalog(&self.client, &self.cookie_header).await {
            Ok(catalog) => {
                if let Some(path) = &self.cache_file {
                    write_catalog(path, &catalog);
                }
                *guard = Some(catalog.clone());
                Ok(catalog)
            }
            Err(_) => {
                if let Some(cached) = guard.clone() {
                    return Ok(cached);
                }
                if let Some(cached) = self.cache_file.as_ref().and_then(|path| read_catalog(path)) {
                    *guard = Some(cached.clone());
                    return Ok(cached);
                }
                Ok(Catalog::fallback())
            }
        }
    }
}

/// 从 X 官方翻译响应中取出译文和源语言，缺失译文时返回界面可读错误。
pub fn parse_translation(payload: &Value) -> Result<Value, &'static str> {
    let text = payload
        .get("translation")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or("翻译服务返回异常")?;
    let source = payload
        .get("sourceLanguage")
        .and_then(Value::as_str)
        .or_else(|| payload.get("localizedSourceLanguage").and_then(Value::as_str))
        .filter(|value| !value.is_empty())
        .unwrap_or("auto");
    Ok(json!({ "text": text, "source": source }))
}

/// 判断目录是否仍在有效期内，避免每次启动都重新抓取网页脚本。
fn is_fresh(created_at: u64) -> bool {
    epoch_secs().saturating_sub(created_at) < CATALOG_LIFETIME
}

/// 读取本地缓存的网页目录，文件损坏或格式变化时直接忽略。
fn read_catalog(path: &PathBuf) -> Option<Catalog> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<Catalog>(&raw).ok()
}

/// 将网页目录写入应用缓存，失败时不影响本次请求继续完成。
fn write_catalog(path: &PathBuf, catalog: &Catalog) {
    let Some(parent) = path.parent() else {
        return;
    };
    if fs::create_dir_all(parent).is_err() {
        return;
    }
    if let Ok(bytes) = serde_json::to_vec(catalog) {
        let _ = fs::write(path, bytes);
    }
}

/// 返回当前秒级 Unix 时间。
fn epoch_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

/// 从网页客户端目录抓取查询表、开关值和签名材料，构造成可缓存的目录快照。
async fn build_catalog(client: &Client, cookie_header: &str) -> Result<Catalog, &'static str> {
    let html = fetch_text(client, "https://x.com/i/jf/", Some(cookie_header)).await?;
    let chunks = chunk_urls(&html);
    let mut urls: Vec<String> = Vec::new();
    if let Some(main) = first_match(r#"(https://abs\.twimg\.com/responsive-web/client-web/main\.[a-z0-9]+\.js)"#, &html) {
        urls.push(main);
    }
    for (name, url) in &chunks {
        if CHUNK_KEYWORDS.iter().any(|keyword| name.contains(keyword)) {
            urls.push(url.clone());
        }
    }
    let ondemand = chunks.iter().find(|(name, _)| name == "ondemand.s").map(|(_, url)| url.clone());
    let mut handles = Vec::new();
    for url in urls {
        let client = client.clone();
        let cookie = cookie_header.to_string();
        handles.push(tokio::spawn(async move { fetch_text(&client, &url, Some(&cookie)).await }));
    }
    let ondemand_handle = ondemand.map(|url| {
        let client = client.clone();
        let cookie = cookie_header.to_string();
        tokio::spawn(async move { fetch_text(&client, &url, Some(&cookie)).await })
    });
    let mut sources = Vec::new();
    for handle in handles {
        if let Ok(Ok(source)) = handle.await {
            sources.push(source);
        }
    }
    let mut operations = HashMap::new();
    for source in &sources {
        for (name, operation) in parse_operations(source) {
            operations.entry(name).or_insert(operation);
        }
    }
    if !operations.contains_key("HomeTimeline") && !operations.contains_key("TweetDetail") {
        return Err("无法读取 X 网页客户端");
    }
    let mut signer = None;
    if let Some(handle) = ondemand_handle {
        if let Ok(Ok(source)) = handle.await {
            signer = TransactionId::new(&html, &source).ok();
        }
    }
    Ok(Catalog {
        operations,
        feature_values: feature_values(&html),
        transaction_key_bytes: signer.as_ref().map(|value| value.key_bytes.clone()),
        transaction_animation_key: signer.as_ref().map(|value| value.animation_key.clone()),
        created_at: epoch_secs(),
    })
}

/// 下载网页客户端脚本时带上浏览器请求头，首次未登录也能读取公开资源。
async fn fetch_text(client: &Client, url: &str, cookie: Option<&str>) -> Result<String, &'static str> {
    let mut request = client.get(url)
        .header("User-Agent", USER_AGENT)
        .header("Accept", "text/html,application/xhtml+xml,*/*")
        .header("Accept-Language", "en-US,en;q=0.9");
    if url.starts_with("https://x.com") {
        if let Some(cookie) = cookie {
            request = request.header("Cookie", cookie);
        }
    }
    let response = request.send().await.map_err(|_| "无法读取网页客户端")?;
    if !response.status().is_success() {
        return Err("无法读取网页客户端");
    }
    response.text().await.map_err(|_| "无法读取网页客户端")
}

/// 从首页 HTML 解析脚本块名称和哈希，还原每个 chunk 的实际地址。
fn chunk_urls(html: &str) -> Vec<(String, String)> {
    let Some(anchor) = html.find("\"ondemand.s\"") else {
        return Vec::new();
    };
    let Some(open) = html[..anchor].rfind("({") else {
        return Vec::new();
    };
    let Some(close_rel) = html[anchor..].find("})") else {
        return Vec::new();
    };
    let close = anchor + close_rel;
    let names = pairs(&html[open + 2..close]);
    let rest = &html[close + 2..];
    let Some(hash_open_rel) = rest.find("\".\"+({") else {
        return Vec::new();
    };
    let hash_open = hash_open_rel + "\".\"+({".len();
    let Some(hash_close_rel) = rest[hash_open..].find("})") else {
        return Vec::new();
    };
    let hashes = pairs(&rest[hash_open..hash_open + hash_close_rel]);
    names
        .into_iter()
        .filter_map(|(id, name)| {
            let hash = hashes.get(&id)?;
            Some((name.clone(), format!("{WEB_CLIENT_BASE}{name}.{hash}a.js")))
        })
        .collect()
}

/// 提取 `id:"value"` 形式的映射项，供 chunk 名称和哈希共用。
fn pairs(text: &str) -> HashMap<String, String> {
    let Ok(pattern) = Regex::new(r#"(\d+):"([^"]+)""#) else {
        return HashMap::new();
    };
    pattern.captures_iter(text)
        .filter_map(|capture| Some((capture.get(1)?.as_str().to_string(), capture.get(2)?.as_str().to_string())))
        .collect()
}

/// 从脚本源码里解析操作名、查询编号以及该操作要求的开关列表。
fn parse_operations(source: &str) -> HashMap<String, Operation> {
    let pattern = Regex::new(
        r#"queryId:"([^"]+)",operationName:"([^"]+)",operationType:"(\w+)",metadata:\{featureSwitches:\[([^\]]*)\],fieldToggles:\[([^\]]*)\]"#,
    );
    let Ok(pattern) = pattern else {
        return HashMap::new();
    };
    let mut operations = HashMap::new();
    for capture in pattern.captures_iter(source) {
        let name = capture.get(2).map(|value| value.as_str().to_string()).unwrap_or_default();
        let query_id = capture.get(1).map(|value| value.as_str().to_string()).unwrap_or_default();
        let kind = capture.get(3).map(|value| value.as_str().to_string()).unwrap_or_default();
        let feature_switches = split_names(capture.get(4).map(|value| value.as_str()).unwrap_or_default());
        let field_toggles = split_names(capture.get(5).map(|value| value.as_str()).unwrap_or_default());
        if name.is_empty() || query_id.is_empty() {
            continue;
        }
        operations.insert(name, Operation { query_id, kind, feature_switches, field_toggles });
    }
    operations
}

/// 去掉数组字面量中的引号和空白，转换为开关名称列表。
fn split_names(text: &str) -> Vec<String> {
    text.split(',')
        .map(|item| item.trim().trim_matches('"').to_string())
        .filter(|item| !item.is_empty())
        .collect()
}

/// 读取初始化状态里的功能开关，用户配置覆盖默认值。
fn feature_values(html: &str) -> HashMap<String, Value> {
    let Some(index) = html.find("\"featureSwitch\":") else {
        return HashMap::new();
    };
    let Some(object) = balanced_object(&html[index + "\"featureSwitch\":".len()..]) else {
        return HashMap::new();
    };
    let Ok(parsed) = serde_json::from_str::<Value>(object) else {
        return HashMap::new();
    };
    let mut values = HashMap::new();
    for section in [parsed.get("defaultConfig"), parsed.get("user").and_then(|user| user.get("config"))] {
        let Some(map) = section.and_then(Value::as_object) else {
            continue;
        };
        for (name, entry) in map {
            if let Some(value) = entry.get("value") {
                values.insert(name.clone(), value.clone());
            }
        }
    }
    values
}

/// 从指定位置截取配对的 JSON 对象，跳过字符串里的括号和转义字符。
fn balanced_object(text: &str) -> Option<&str> {
    let bytes = text.as_bytes();
    let start = bytes.iter().position(|byte| *byte == b'{')?;
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (offset, byte) in bytes.iter().enumerate().skip(start) {
        if in_string {
            if escaped {
                escaped = false;
            } else if *byte == b'\\' {
                escaped = true;
            } else if *byte == b'"' {
                in_string = false;
            }
            continue;
        }
        if *byte == b'"' {
            in_string = true;
            continue;
        }
        if *byte == b'{' {
            depth += 1;
            continue;
        }
        if *byte == b'}' {
            depth -= 1;
            if depth == 0 {
                return text.get(start..=offset);
            }
        }
    }
    None
}

/// 返回正则的第一个捕获组。
fn first_match(pattern: &str, text: &str) -> Option<String> {
    let regex = Regex::new(pattern).ok()?;
    regex.captures(text)?.get(1).map(|value| value.as_str().to_string())
}

/// 提取 GraphQL 响应中的首条错误文案，用于判断认证失效和功能开关缺失。
fn first_error_message(payload: &Value) -> String {
    payload
        .get("errors")
        .and_then(Value::as_array)
        .and_then(|errors| errors.iter().find_map(|error| error.get("message").and_then(Value::as_str)))
        .unwrap_or_default()
        .to_string()
}

/// 识别 X 在响应体里返回的登录失效提示。
fn is_auth_message(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("authenticat") || message.contains("(32)")
}

/// 将发帖和账号操作的站点错误转换成可读提示，无法识别时返回空串交给状态码兜底。
fn graph_error(message: &str) -> &'static str {
    let lower = message.to_ascii_lowercase();
    if lower.contains("duplicate") {
        return "内容重复，未发布";
    }
    if lower.contains("shorter") || lower.contains("character limit") || lower.contains("too long") {
        return "内容超过字数限制";
    }
    if lower.contains("automated") || lower.contains("(226)") {
        return "X 判定当前操作异常，请稍后在网页端重试";
    }
    if lower.contains("not allowed") || lower.contains("permission") || lower.contains("forbidden") {
        return "当前账号无法执行此操作";
    }
    if lower.contains("not found") || lower.contains("no status found") {
        return "内容不存在或已删除";
    }
    ""
}

/// 将 HTTP 状态转换成界面可读错误，并保留会话失效信号。
fn failure(status: u16, message: &str) -> &'static str {
    if status == 401 || (status == 403 && is_auth_message(message)) {
        return "expired";
    }
    match status {
        403 => "当前内容不可访问",
        404 => "内容不存在或已失效",
        429 => "请求过于频繁，请稍后再试",
        500..=599 => "X 暂时无法返回数据",
        _ => "X 无法返回数据",
    }
}

/// 根据 MIME 类型选择 X 要求的媒体分类，拒绝不支持的媒体。
fn upload_category(mime_type: &str) -> Result<&'static str, &'static str> {
    if mime_type == "image/gif" {
        return Ok("tweet_gif");
    }
    if mime_type.starts_with("image/") {
        return Ok("tweet_image");
    }
    if mime_type.starts_with("video/") {
        return Ok("tweet_video");
    }
    Err("不支持的媒体类型")
}

/// 将媒体上传错误转换成界面可读提示，并保留会话失效信号。
fn upload_failure(payload: &Value, status: u16) -> &'static str {
    let message = first_error_message(payload);
    if status == 401 || (status == 403 && is_auth_message(&message)) {
        return "expired";
    }
    let mapped = graph_error(&message);
    if !mapped.is_empty() {
        return mapped;
    }
    match status {
        413 => "媒体文件过大",
        415 => "媒体格式不支持",
        429 => "请求过于频繁，请稍后再试",
        _ => "媒体上传失败，请重试",
    }
}

#[cfg(test)]
mod tests {
    use super::{failure, parse_operations, parse_translation, feature_values};
    use serde_json::json;

    #[test]
    fn extracts_translation_and_source_language() {
        let payload = json!({
            "destinationLanguage": "zh-cn",
            "entities": [],
            "id": "20",
            "id_str": "20",
            "localizedSourceLanguage": "en",
            "sourceLanguage": "en",
            "translation": "正在设置我的推特",
            "translationSource": "Google",
            "translationState": "Success"
        });
        let parsed = parse_translation(&payload).expect("应解析出译文");
        assert_eq!(parsed["text"], "正在设置我的推特");
        assert_eq!(parsed["source"], "en");
    }

    #[test]
    fn rejects_translation_without_text() {
        assert_eq!(
            parse_translation(&json!({ "translation": "   " })).unwrap_err(),
            "翻译服务返回异常"
        );
        assert_eq!(parse_translation(&json!({})).unwrap_err(), "翻译服务返回异常");
    }

    #[test]
    fn parses_operation_metadata() {
        let source = r#"queryId:"abc123",operationName:"TweetDetail",operationType:"query",metadata:{featureSwitches:["foo","bar"],fieldToggles:["baz"]}"#;
        let operations = parse_operations(source);
        let operation = operations.get("TweetDetail").expect("应解析出 TweetDetail");
        assert_eq!(operation.query_id, "abc123");
        assert_eq!(operation.kind, "query");
        assert_eq!(operation.feature_switches, vec!["foo", "bar"]);
        assert_eq!(operation.field_toggles, vec!["baz"]);
    }

    #[test]
    fn reads_and_overrides_feature_switches() {
        let html = r#"<script>window.__INITIAL_STATE__={"featureSwitch":{"defaultConfig":{"a":{"value":true},"b":{"value":false}},"user":{"config":{"b":{"value":true}}}}};</script>"#;
        let values = feature_values(html);
        assert_eq!(values.get("a"), Some(&json!(true)));
        assert_eq!(values.get("b"), Some(&json!(true)));
    }

    #[test]
    fn maps_x_errors_to_readable_messages() {
        assert_eq!(failure(401, ""), "expired");
        assert_eq!(failure(403, "Authorization: Authenticating"), "expired");
        assert_eq!(failure(403, "Forbidden"), "当前内容不可访问");
        assert_eq!(failure(404, ""), "内容不存在或已失效");
        assert_eq!(failure(429, ""), "请求过于频繁，请稍后再试");
    }
}

/// 为网页请求生成 `x-client-transaction-id`，搬运自开源参考实现并保持相同取整方式。
struct TransactionId {
    key_bytes: Vec<u8>,
    animation_key: String,
}

impl TransactionId {
    /// 从首页校验密钥、加载动画路径和按需脚本里解析签名材料。
    fn new(home_html: &str, ondemand_js: &str) -> Result<Self, &'static str> {
        let key = first_match(r#"name=["']twitter-site-verification["'][^>]*?content=["']([^"']+)["']"#, home_html)
            .or_else(|| first_match(r#"content=["']([^"']+)["'][^>]*?name=["']twitter-site-verification["']"#, home_html))
            .ok_or("网页缺少校验密钥")?;
        let key_bytes = base64::engine::general_purpose::STANDARD
            .decode(key)
            .map_err(|_| "校验密钥无效")?;
        if key_bytes.len() < 6 {
            return Err("校验密钥过短");
        }
        let indices = all_matches(r#"\(\w\[(\d{1,2})\],\s*16\)"#, ondemand_js)
            .into_iter()
            .filter_map(|value| value.parse::<usize>().ok())
            .collect::<Vec<_>>();
        if indices.len() < 2 {
            return Err("无法读取密钥索引");
        }
        let row_source = indices[0];
        let key_indices = &indices[1..];
        let frames = animation_frames(home_html);
        if frames.len() < 4 {
            return Err("无法读取加载动画");
        }
        let row_index = *key_bytes.get(row_source).ok_or("密钥索引越界")? as usize % 16;
        let mut frame_time = 1.0f64;
        for index in key_indices {
            let byte = key_bytes.get(*index).ok_or("密钥索引越界")?;
            frame_time *= (*byte % 16) as f64;
        }
        let frame_time = js_round(frame_time / 10.0) * 10.0;
        let frame_index = *key_bytes.get(5).ok_or("密钥索引越界")? as usize % 4;
        let grid = animation_grid(&frames[frame_index]);
        let row = grid.get(row_index).ok_or("加载动画行缺失")?;
        if row.is_empty() {
            return Err("加载动画为空");
        }
        let animation_key = animate(row, frame_time / 4096.0);
        if animation_key.is_empty() {
            return Err("无法生成动画密钥");
        }
        Ok(Self { key_bytes, animation_key })
    }

    /// 按请求方法、路径和当前时间生成签名值。
    fn generate(&self, method: &str, path: &str) -> String {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
        let time_now = ((now - 1_682_924_400) as f64).floor() as i64;
        let time_bytes = (0..4)
            .map(|index| ((time_now >> (8 * index)) & 0xff) as u8)
            .collect::<Vec<_>>();
        let payload = format!("{method}!{path}!{time_now}obfiowerehiring{}", self.animation_key);
        let hash = Sha256::digest(payload.as_bytes());
        let mut bytes = self.key_bytes.clone();
        bytes.extend_from_slice(&time_bytes);
        bytes.extend_from_slice(&hash[..16]);
        bytes.push(3);
        let random_byte: u8 = rand::random();
        let mut output = Vec::with_capacity(bytes.len() + 1);
        output.push(random_byte);
        for byte in bytes {
            output.push(byte ^ random_byte);
        }
        base64::engine::general_purpose::STANDARD
            .encode(output)
            .trim_end_matches('=')
            .to_string()
    }
}

/// 收集页面里每个加载动画 SVG 的第二条路径数据。
fn animation_frames(html: &str) -> Vec<String> {
    let pattern = Regex::new(r#"<path[^>]*?\sd="([^"]*)""#);
    let Ok(pattern) = pattern else {
        return Vec::new();
    };
    let mut frames = Vec::new();
    let mut offset = 0usize;
    while let Some(relative) = html[offset..].find("id=\"loading-x-anim-") {
        let start = offset + relative + "id=\"loading-x-anim-".len();
        let Some(end_relative) = html[start..].find("</svg>") else {
            break;
        };
        let end = start + end_relative;
        let paths = pattern
            .captures_iter(&html[start..end])
            .filter_map(|capture| capture.get(1).map(|value| value.as_str().to_string()))
            .collect::<Vec<_>>();
        if paths.len() > 1 {
            frames.push(paths[1].clone());
        }
        offset = end + "</svg>".len();
    }
    frames
}

/// 将动画路径中的数字拆成二维网格，保持参考实现丢弃前缀和分隔符的行为。
fn animation_grid(path: &str) -> Vec<Vec<i32>> {
    let rest = path.chars().skip(9).collect::<String>();
    rest.split('C')
        .map(|item| {
            let cleaned = item
                .chars()
                .map(|character| if character.is_ascii_digit() { character } else { ' ' })
                .collect::<String>();
            cleaned
                .split_whitespace()
                .filter_map(|value| value.parse::<i32>().ok())
                .collect()
        })
        .collect()
}

/// 按参考实现逐帧插值颜色与旋转角度，得到签名串中的动画片段。
fn animate(frames: &[i32], target_time: f64) -> String {
    let values = frames.iter().map(|value| *value as f64).collect::<Vec<_>>();
    if values.len() < 7 {
        return String::new();
    }
    let from_color = [values[0], values[1], values[2], 1.0];
    let to_color = [values[3], values[4], values[5], 1.0];
    let to_rotation = solve(values[6], 60.0, 360.0, true);
    let curves = values[7..]
        .iter()
        .enumerate()
        .map(|(index, value)| {
            let min = if index % 2 == 1 { -1.0 } else { 0.0 };
            solve(*value, min, 1.0, false)
        })
        .collect::<Vec<_>>();
    let progress = cubic_value(&curves, target_time);
    let color = from_color
        .iter()
        .zip(to_color.iter())
        .map(|(from, to)| (from * (1.0 - progress) + to * progress).max(0.0))
        .collect::<Vec<_>>();
    let rotation = to_rotation * progress;
    let radians = rotation * std::f64::consts::PI / 180.0;
    let matrix = [radians.cos(), -radians.sin(), radians.sin(), radians.cos()];
    let mut parts = color[..3]
        .iter()
        .map(|value| format!("{:x}", js_round(*value) as i64))
        .collect::<Vec<_>>();
    for value in matrix {
        let rounded = (js_round(value * 100.0) / 100.0).abs();
        let hex = float_to_hex(rounded);
        if hex.starts_with('.') {
            parts.push(format!("0{}", hex.to_lowercase()));
            continue;
        }
        if hex.is_empty() {
            parts.push("0".to_string());
            continue;
        }
        parts.push(hex);
    }
    parts.push("0".to_string());
    parts.push("0".to_string());
    parts.join("").replace('.', "").replace('-', "")
}

/// 将 0 到 255 的动画值映射到目标区间，并按参考实现选择取整方式。
fn solve(value: f64, min: f64, max: f64, rounding: bool) -> f64 {
    let result = value * (max - min) / 255.0 + min;
    if rounding {
        return result.floor();
    }
    js_round(result * 100.0) / 100.0
}

/// 按给定的贝塞尔控制点求出目标时间对应的进度，限制迭代避免浮点边界死循环。
fn cubic_value(curves: &[f64], time: f64) -> f64 {
    if curves.len() < 4 {
        return time;
    }
    if time <= 0.0 {
        if curves[0] > 0.0 {
            return curves[1] / curves[0] * time;
        }
        if curves[1] == 0.0 && curves[2] > 0.0 {
            return curves[3] / curves[2] * time;
        }
        return 0.0;
    }
    if time >= 1.0 {
        if curves[2] < 1.0 {
            return 1.0 + (curves[3] - 1.0) / (curves[2] - 1.0) * (time - 1.0);
        }
        if curves[2] == 1.0 && curves[0] < 1.0 {
            return 1.0 + (curves[1] - 1.0) / (curves[0] - 1.0) * (time - 1.0);
        }
        return 1.0;
    }
    let calc = |a: f64, b: f64, m: f64| -> f64 {
        3.0 * a * (1.0 - m) * (1.0 - m) * m + 3.0 * b * (1.0 - m) * m * m + m * m * m
    };
    let mut start = 0.0f64;
    let mut end = 1.0f64;
    let mut mid = 0.0f64;
    for _ in 0..64 {
        if start >= end {
            break;
        }
        mid = (start + end) / 2.0;
        let estimate = calc(curves[0], curves[2], mid);
        if (time - estimate).abs() < 0.00001 {
            return calc(curves[1], curves[3], mid);
        }
        if estimate < time {
            start = mid;
            continue;
        }
        end = mid;
    }
    calc(curves[1], curves[3], mid)
}

/// 将非负浮点数转换成参考实现使用的十六进制字符串。
fn float_to_hex(input: f64) -> String {
    let mut x = input;
    let mut output = Vec::new();
    let mut quotient = x.floor();
    let mut fraction = x - quotient;
    while quotient > 0.0 {
        quotient = (x / 16.0).floor();
        let remainder = (x - quotient * 16.0).floor() as i32;
        output.insert(0, hex_digit(remainder));
        x = quotient;
    }
    if fraction == 0.0 {
        return output.concat();
    }
    output.push(".".to_string());
    while fraction > 0.0 {
        fraction *= 16.0;
        let integer = fraction.floor() as i32;
        fraction -= integer as f64;
        output.push(hex_digit(integer));
    }
    output.concat()
}

/// 将 0 到 15 的数字转成大写十六进制字符。
fn hex_digit(value: i32) -> String {
    if value > 9 {
        return char::from_u32((value + 55) as u32)
            .map(|character| character.to_string())
            .unwrap_or_default();
    }
    value.to_string()
}

/// 对应 JavaScript `Math.round`，遇到 .5 时向正无穷取整。
fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

/// 返回正则第一捕获组的全部匹配。
fn all_matches(pattern: &str, text: &str) -> Vec<String> {
    let Ok(regex) = Regex::new(pattern) else {
        return Vec::new();
    };
    regex
        .captures_iter(text)
        .filter_map(|capture| capture.get(1).map(|value| value.as_str().to_string()))
        .collect()
}
