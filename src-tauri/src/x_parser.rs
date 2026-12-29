//! 将 X 网页 GraphQL 响应整理为客户端现有的帖子、作者和媒体模型。
use chrono::{DateTime, SecondsFormat, Utc};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

pub struct ParsedPage {
    pub tweets: Vec<Value>,
    pub notifications: Vec<Value>,
    pub trends: Vec<Value>,
    pub users: Vec<Value>,
    pub media: Vec<Value>,
    pub next_token: Option<String>,
    pub top_cursor: Option<String>,
}

#[derive(Default)]
struct PageState {
    users: HashMap<String, Value>,
    user_order: Vec<String>,
    media: HashMap<String, Value>,
    media_order: Vec<String>,
    tweets: Vec<Value>,
    tweet_ids: HashSet<String>,
    notifications: Vec<Value>,
    notification_ids: HashSet<String>,
    trends: Vec<Value>,
    trend_ids: HashSet<String>,
    bottom: Option<String>,
    top: Option<String>,
    show_more_threads: Option<String>,
}

impl PageState {
    /// 读取一个时间线条目，兼容普通条目、模块和游标。
    fn push_entry(&mut self, entry: &Value) {
        let entry_id = entry.get("entryId").and_then(Value::as_str).unwrap_or("");
        if entry_id.starts_with("promoted") {
            return;
        }
        let Some(content) = entry.get("content") else {
            return;
        };
        let kind = content
            .get("entryType")
            .and_then(Value::as_str)
            .or_else(|| content.get("__typename").and_then(Value::as_str))
            .unwrap_or("");
        if kind == "TimelineTimelineCursor" {
            self.read_cursor(content);
            return;
        }
        if kind == "TimelineTimelineItem" {
            if let Some(item_content) = content.get("itemContent") {
                self.read_cursor(item_content);
                self.push_item_content(item_content, entry_id);
                return;
            }
            if content.get("user_results").is_some() {
                self.push_user_entry(content);
            }
            return;
        }
        if kind != "TimelineTimelineModule" {
            return;
        }
        let Some(items) = content.get("items").and_then(Value::as_array) else {
            return;
        };
        for item in items {
            let Some(module_item) = item.get("item") else {
                continue;
            };
            self.read_cursor(module_item);
            if let Some(item_content) = module_item.get("itemContent") {
                self.read_cursor(item_content);
                let fallback_id = module_item
                    .get("entryId")
                    .and_then(Value::as_str)
                    .unwrap_or(entry_id);
                self.push_item_content(item_content, fallback_id);
                continue;
            }
            self.push_item_content(module_item, entry_id);
        }
    }

    /// 记录会话回复或时间线的续页游标，供下一页请求原样带回。
    fn read_cursor(&mut self, content: &Value) {
        let cursor_type = content.get("cursorType").and_then(Value::as_str);
        let is_cursor = cursor_type.is_some()
            && (content.get("__typename").and_then(Value::as_str) == Some("TimelineTimelineCursor")
                || content.get("itemType").and_then(Value::as_str) == Some("TimelineTimelineCursor")
                || content.get("entryType").and_then(Value::as_str) == Some("TimelineTimelineCursor"));
        if !is_cursor {
            return;
        }
        if let Some(value) = content.get("value").and_then(Value::as_str) {
            match cursor_type {
                Some("Bottom") => self.bottom = Some(value.to_string()),
                Some("Top") => self.top = Some(value.to_string()),
                Some("ShowMoreThreads") => self.show_more_threads = Some(value.to_string()),
                _ => {}
            }
        }
    }

    /// 跳过推广条目，按条目类型读取普通帖子或通知。
    fn push_item_content(&mut self, item_content: &Value, fallback_id: &str) {
        if item_content.get("promotedMetadata").is_some() {
            return;
        }
        let kind = item_content
            .get("itemType")
            .and_then(Value::as_str)
            .or_else(|| item_content.get("__typename").and_then(Value::as_str))
            .unwrap_or("");
        if kind == "TimelineNotification" {
            self.push_notification(item_content, fallback_id);
            return;
        }
        if kind == "TimelineUser" || item_content.get("user_results").is_some() {
            self.push_user_entry(item_content);
            return;
        }
        if matches!(kind, "TimelineTrend" | "TimelineNews" | "TimelineEventSummary") {
            self.push_trend(item_content);
            return;
        }
        if kind != "TimelineTweet" {
            return;
        }
        let Some(result) = item_content
            .get("tweet_results")
            .and_then(|value| value.get("result"))
        else {
            return;
        };
        let pinned = item_content
            .get("socialContext")
            .and_then(|value| value.get("contextType"))
            .and_then(Value::as_str)
            .is_some_and(|value| value.eq_ignore_ascii_case("Pin"));
        self.push_tweet_result(result, pinned);
    }

    /// 将用户列表条目里的作者写入本次响应的用户表，供关注和粉丝列表读取。
    fn push_user_entry(&mut self, item_content: &Value) {
        let Some(result) = item_content
            .get("user_results")
            .and_then(|value| value.get("result"))
        else {
            return;
        };
        let Some(author) = parse_author(result) else {
            return;
        };
        let Some(author_id) = author.get("id").and_then(Value::as_str).map(str::to_string) else {
            return;
        };
        if !self.users.contains_key(&author_id) {
            self.user_order.push(author_id.clone());
        }
        self.users.insert(author_id, author);
    }

    /// 解析通知里的用户、目标帖和粗体区间，保留打开原帖所需编号。
    fn push_notification(&mut self, content: &Value, fallback_id: &str) {
        let some_rich = content.get("rich_message").or_else(|| content.get("message"));
        let Some(rich) = some_rich else {
            return;
        };
        let Some(message) = rich.get("text").and_then(Value::as_str) else {
            return;
        };
        let id = content
            .get("id")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .unwrap_or(fallback_id);
        if id.is_empty() || !self.notification_ids.insert(id.to_string()) {
            return;
        }
        let template = content.get("template");
        let aggregate = template
            .and_then(|value| value.get("aggregateUserActionsV1"))
            .or(template);
        let user_refs = aggregate
            .and_then(|value| value.get("from_users").or_else(|| value.get("fromUsers")))
            .and_then(Value::as_array);
        let mut users = Vec::new();
        if let Some(user_refs) = user_refs {
            for user_ref in user_refs {
                let Some(author) = user_ref
                    .get("user_results")
                    .and_then(|value| value.get("result"))
                    .and_then(parse_author)
                else {
                    continue;
                };
                if let Some(author_id) = author.get("id").and_then(Value::as_str) {
                    if !self.users.contains_key(author_id) {
                        self.user_order.push(author_id.to_string());
                    }
                    self.users.insert(author_id.to_string(), author.clone());
                }
                users.push(author);
            }
        }
        let targets = aggregate
            .and_then(|value| value.get("target_objects").or_else(|| value.get("targetObjects")))
            .and_then(Value::as_array);
        let mut tweet_id = None;
        if let Some(targets) = targets {
            for target in targets {
                let Some(result) = target
                    .get("tweet_results")
                    .and_then(|value| value.get("result"))
                else {
                    continue;
                };
                if let Some(found) = tweet_id_of(result) {
                    tweet_id = Some(found);
                    self.push_tweet_result(result, false);
                    break;
                }
            }
        }
        if tweet_id.is_none() {
            if let Some(url) = content
                .get("notification_url")
                .and_then(|value| value.get("url"))
                .and_then(Value::as_str)
            {
                if let Ok(pattern) = Regex::new(r"status/(\d+)") {
                    tweet_id = pattern
                        .captures(url)
                        .and_then(|capture| capture.get(1))
                        .map(|matched| matched.as_str().to_string());
                }
            }
        }
        let mut bold_ranges = Vec::new();
        if let Some(entities) = rich.get("entities").and_then(Value::as_array) {
            for entity in entities {
                let from = entity.get("fromIndex").and_then(number);
                let to = entity.get("toIndex").and_then(number);
                if let (Some(from), Some(to)) = (from, to) {
                    if from < to {
                        bold_ranges.push(vec![from, to]);
                    }
                }
            }
        }
        let icon = content
            .get("notification_icon")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        self.notifications.push(json!({
            "id": id,
            "icon": icon,
            "message": message,
            "bold_ranges": bold_ranges,
            "users": users,
            "created_at": timestamp_iso(content.get("timestamp_ms")),
            "tweet_id": tweet_id,
        }));
    }

    /// 解析探索页的趋势、新闻与事件卡片，并保留可跳转地址和配图。
    fn push_trend(&mut self, content: &Value) {
        if content.get("promoted_metadata").is_some() || content.get("promotedMetadata").is_some() {
            return;
        }
        let grouped = trend_groups(content);
        let name = content
            .get("name")
            .and_then(Value::as_str)
            .or_else(|| content.get("title").and_then(Value::as_str))
            .or_else(|| content.get("headline").and_then(Value::as_str))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .or_else(|| grouped.first().map(|item| item["name"].as_str().unwrap_or("").to_string()))
            .filter(|value| !value.is_empty());
        let Some(name) = name else {
            return;
        };
        let url = trend_url(content);
        let id = content
            .get("rest_id")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| url.clone())
            .unwrap_or_else(|| name.clone());
        if !self.trend_ids.insert(id.clone()) {
            return;
        }
        let description = content
            .get("description")
            .and_then(Value::as_str)
            .or_else(|| content.get("summary").and_then(Value::as_str))
            .or_else(|| content.get("supportingText").and_then(Value::as_str))
            .or_else(|| content.get("meta_description").and_then(Value::as_str))
            .or_else(|| {
                content
                    .get("trend_metadata")
                    .and_then(|value| value.get("meta_description"))
                    .and_then(Value::as_str)
            })
            .map(|value| decode_entities(value.trim()))
            .unwrap_or_default();
        let category = content
            .get("trend_metadata")
            .and_then(|value| value.get("domain_context"))
            .and_then(Value::as_str)
            .or_else(|| {
                content
                    .get("social_context")
                    .and_then(|value| value.get("text"))
                    .and_then(Value::as_str)
            })
            .or_else(|| content.get("category").and_then(Value::as_str))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        let image_url = content
            .get("thumbnail_image")
            .and_then(|value| value.get("original_img_url"))
            .and_then(Value::as_str)
            .or_else(|| {
                content
                    .get("originalImage")
                    .and_then(|value| value.get("url"))
                    .and_then(Value::as_str)
            })
            .or_else(|| {
                content
                    .get("image")
                    .and_then(|value| value.get("url"))
                    .and_then(Value::as_str)
            })
            .map(str::to_string);
        let mut trend = Map::new();
        trend.insert("id".to_string(), json!(id));
        trend.insert("name".to_string(), json!(name));
        trend.insert("description".to_string(), json!(description));
        if let Some(category) = category {
            trend.insert("category".to_string(), json!(category));
        }
        if let Some(url) = url {
            trend.insert("url".to_string(), json!(url));
        }
        if let Some(image_url) = image_url {
            trend.insert("image_url".to_string(), json!(image_url));
        }
        if !grouped.is_empty() {
            trend.insert("grouped_trends".to_string(), json!(grouped));
        }
        self.trends.push(Value::Object(trend));
        if let Some(associated) = content
            .get("associated_tweets_results")
            .and_then(Value::as_array)
        {
            for item in associated {
                if let Some(result) = item.get("result") {
                    self.push_tweet_result(result, false);
                }
            }
        }
    }

    /// 展开可见性包装和转推，把原帖整理为协议要求的字段。
    fn push_tweet_result(&mut self, raw: &Value, pinned: bool) {
        let Some(id) = tweet_id_of(raw) else {
            return;
        };
        if !self.tweet_ids.insert(id.clone()) {
            return;
        }
        let Some(tweet) = self.build_tweet(raw, true, pinned) else {
            self.tweet_ids.remove(&id);
            return;
        };
        self.tweets.push(tweet);
    }

    /// 构造单条帖子并收集关联作者、媒体、引用、卡片和回复对象。
    fn build_tweet(&mut self, raw: &Value, include_quote: bool, pinned: bool) -> Option<Value> {
        let outer = unwrap_tweet(raw);
        let target = tweet_target(raw)?;
        let Some(legacy) = target.get("legacy") else {
            return None;
        };
        let Some(id) = target
            .get("rest_id")
            .and_then(Value::as_str)
            .or_else(|| legacy.get("id_str").and_then(Value::as_str))
        else {
            return None;
        };
        let (author_id, media, has_video) = self.collect_relations(target, legacy)?;
        let text = tweet_text(target, legacy);
        let media_keys = media
            .iter()
            .filter_map(|item| item.get("media_key").and_then(Value::as_str).map(str::to_string))
            .collect::<Vec<_>>();
        for item in media {
            self.push_media(item);
        }
        let mut tweet = Map::new();
        tweet.insert("id".to_string(), json!(id));
        tweet.insert("author_id".to_string(), json!(author_id));
        tweet.insert("text".to_string(), json!(text));
        if let Some(created_at) = legacy.get("created_at").and_then(Value::as_str) {
            tweet.insert("created_at".to_string(), json!(iso_date(created_at)));
        }
        tweet.insert("has_video".to_string(), json!(has_video));
        if let Some(parent) = reply_parent(legacy) {
            tweet.insert("in_reply_to_id".to_string(), json!(parent));
        }
        tweet.insert("liked".to_string(), json!(legacy.get("favorited").and_then(Value::as_bool).unwrap_or(false)));
        tweet.insert("reposted".to_string(), json!(legacy.get("retweeted").and_then(Value::as_bool).unwrap_or(false)));
        tweet.insert("bookmarked".to_string(), json!(legacy.get("bookmarked").and_then(Value::as_bool).unwrap_or(false)));
        if pinned {
            tweet.insert("pinned".to_string(), json!(true));
        }
        tweet.insert("attachments".to_string(), json!({ "media_keys": media_keys }));
        tweet.insert("public_metrics".to_string(), public_metrics(target, legacy));
        let replying_to = replying_to(legacy, &text);
        if !replying_to.is_empty() {
            tweet.insert("replying_to".to_string(), json!(replying_to));
        }
        if let Some(card) = link_card(target.get("card")) {
            tweet.insert("card".to_string(), card);
        }
        if include_quote {
            if let Some(quoted) = target
                .get("quoted_status_result")
                .and_then(|value| value.get("result"))
                .and_then(|result| self.build_tweet(result, false, false))
            {
                tweet.insert("quoted".to_string(), quoted);
            }
        }
        let reposted = outer
            .and_then(|value| value.get("legacy"))
            .and_then(|value| value.get("retweeted_status_result"))
            .is_some();
        if reposted {
            if let Some(reposter) = outer
                .and_then(|value| value.get("core"))
                .and_then(|value| value.get("user_results"))
                .and_then(|value| value.get("result"))
                .and_then(parse_author)
            {
                if let Some(reposter_id) = reposter.get("id").and_then(Value::as_str).map(str::to_string) {
                    if !self.users.contains_key(&reposter_id) {
                        self.user_order.push(reposter_id.clone());
                        self.users.insert(reposter_id.clone(), reposter);
                    }
                    tweet.insert("reposted_by_id".to_string(), json!(reposter_id));
                }
            }
        }
        Some(Value::Object(tweet))
    }

    /// 解析作者和媒体，并把作者写入本次响应的用户表。
    fn collect_relations(&mut self, target: &Value, legacy: &Value) -> Option<(String, Vec<Value>, bool)> {
        let author = target
            .get("core")
            .and_then(|core| core.get("user_results"))
            .and_then(|results| results.get("result"))
            .and_then(parse_author)?;
        let author_id = author.get("id").and_then(Value::as_str)?.to_string();
        if !self.users.contains_key(&author_id) {
            self.user_order.push(author_id.clone());
            self.users.insert(author_id.clone(), author);
        }
        let (media, has_video) = tweet_media(legacy);
        Some((author_id, media, has_video))
    }

    /// 按媒体编号去重后保留图片和视频预览。
    fn push_media(&mut self, item: Value) {
        let Some(key) = item.get("media_key").and_then(Value::as_str).map(str::to_string) else {
            return;
        };
        if self.media.contains_key(&key) {
            return;
        }
        self.media_order.push(key.clone());
        self.media.insert(key, item);
    }
}

/// 解析一条时间线响应，返回帖子、关联用户、媒体和下一页游标。
pub fn parse_page(root: &Value) -> ParsedPage {
    let mut state = PageState::default();
    if let Some(instructions) = find_instructions(root, 0) {
        for entry in collect_entries(instructions) {
            state.push_entry(&entry);
        }
    }
    ParsedPage {
        tweets: state.tweets,
        notifications: state.notifications,
        trends: state.trends,
        users: state
            .user_order
            .iter()
            .filter_map(|id| state.users.get(id).cloned())
            .collect(),
        media: state
            .media_order
            .iter()
            .filter_map(|key| state.media.get(key).cloned())
            .collect(),
        next_token: state.show_more_threads.or(state.bottom),
        top_cursor: state.top,
    }
}

/// 读取趋势卡片附带的关联话题，保留名称与可访问地址。
fn trend_groups(content: &Value) -> Vec<Value> {
    content
        .get("grouped_trends")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let name = item.get("name").and_then(Value::as_str)?.trim();
                    if name.is_empty() {
                        return None;
                    }
                    let url = normalize_trend_url(item.get("url").and_then(Value::as_str));
                    let mut group = Map::new();
                    group.insert("name".to_string(), json!(name));
                    if let Some(url) = url {
                        group.insert("url".to_string(), json!(url));
                    }
                    Some(Value::Object(group))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// 选取趋势卡片的跳转地址，并把站内相对路径补成完整链接。
fn trend_url(content: &Value) -> Option<String> {
    content
        .get("trend_url")
        .and_then(Value::as_str)
        .or_else(|| content.get("landingUrl").and_then(Value::as_str))
        .or_else(|| content.get("landing_url").and_then(Value::as_str))
        .or_else(|| content.get("eventSummaryUrl").and_then(Value::as_str))
        .or_else(|| content.get("event_summary_url").and_then(Value::as_str))
        .or_else(|| content.get("url").and_then(Value::as_str))
        .or_else(|| {
            content
                .get("trend_metadata")
                .and_then(|value| value.get("url"))
                .and_then(Value::as_str)
        })
        .and_then(|value| normalize_trend_url(Some(value)))
}

/// 只保留 http 或 https 地址，站内相对路径补全到 x.com。
fn normalize_trend_url(raw: Option<&str>) -> Option<String> {
    let value = raw?.trim();
    if value.is_empty() {
        return None;
    }
    if value.starts_with("https://") || value.starts_with("http://") {
        return Some(value.to_string());
    }
    if value.starts_with('/') {
        return Some(format!("https://x.com{value}"));
    }
    None
}

/// 将用户查询结果转换成协议里的作者模型。
pub fn parse_author(result: &Value) -> Option<Value> {
    if result.get("__typename").and_then(Value::as_str) == Some("UserUnavailable") {
        return None;
    }
    let id = result.get("rest_id").and_then(Value::as_str)?;
    let core = result.get("core");
    let legacy = result.get("legacy");
    let username = core
        .and_then(|value| value.get("screen_name"))
        .and_then(Value::as_str)
        .or_else(|| legacy.and_then(|value| value.get("screen_name")).and_then(Value::as_str))?;
    let name = core
        .and_then(|value| value.get("name"))
        .and_then(Value::as_str)
        .or_else(|| legacy.and_then(|value| value.get("name")).and_then(Value::as_str))
        .unwrap_or(username);
    let avatar = result
        .get("avatar")
        .and_then(|value| value.get("image_url"))
        .and_then(Value::as_str)
        .or_else(|| {
            legacy
                .and_then(|value| value.get("profile_image_url_https"))
                .and_then(Value::as_str)
        });
    let mut author = Map::new();
    author.insert("id".to_string(), json!(id));
    author.insert("name".to_string(), json!(name));
    author.insert("username".to_string(), json!(username));
    author.insert("profile_image_url".to_string(), avatar.map(|value| json!(value)).unwrap_or(Value::Null));
    let verified = result.get("is_blue_verified").and_then(Value::as_bool).unwrap_or(false)
        || result
            .get("verification")
            .and_then(|value| value.get("verified"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
        || legacy
            .and_then(|value| value.get("verified"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
    let protected = result
        .get("privacy")
        .and_then(|value| value.get("protected"))
        .and_then(Value::as_bool)
        .or_else(|| legacy.and_then(|value| value.get("protected")).and_then(Value::as_bool))
        .unwrap_or(false);
    author.insert("is_verified".to_string(), json!(verified));
    author.insert("is_protected".to_string(), json!(protected));
    let description = result
        .get("profile_bio")
        .and_then(|value| value.get("description"))
        .and_then(Value::as_str)
        .or_else(|| {
            legacy
                .and_then(|value| value.get("description"))
                .and_then(Value::as_str)
        })
        .map(decode_entities)
        .unwrap_or_default();
    if !description.trim().is_empty() {
        author.insert("bio".to_string(), json!(description.trim()));
    }
    let relationship = result.get("relationship_perspectives");
    let relation_flag = |name: &str, legacy_name: &str| {
        relationship
            .and_then(|value| value.get(name))
            .and_then(Value::as_bool)
            .or_else(|| {
                legacy
                    .and_then(|value| value.get(legacy_name))
                    .and_then(Value::as_bool)
            })
            .unwrap_or(false)
    };
    author.insert("is_following".to_string(), json!(relation_flag("following", "following")));
    author.insert("follows_you".to_string(), json!(relation_flag("followed_by", "followed_by")));
    author.insert("is_muted".to_string(), json!(relation_flag("muting", "muting")));
    author.insert("is_blocking".to_string(), json!(relation_flag("blocking", "blocking")));
    Some(Value::Object(author))
}

/// 在作者资料上补充简介和关注数据，供个人页头部展示。
pub fn profile_from_user(result: &Value) -> Option<Value> {
    let mut profile = parse_author(result)?.as_object()?.clone();
    let core = result.get("core");
    let legacy = result.get("legacy");
    let bio_meta = result.get("profile_bio");
    let description = bio_meta
        .and_then(|value| value.get("description"))
        .and_then(Value::as_str)
        .or_else(|| legacy.and_then(|value| value.get("description")).and_then(Value::as_str))
        .unwrap_or("");
    let entities = bio_meta
        .and_then(|value| value.get("entities"))
        .or_else(|| legacy.and_then(|value| value.get("entities")));
    let urls = entities
        .and_then(|value| value.get("description"))
        .and_then(|value| value.get("urls"))
        .and_then(Value::as_array);
    let bio = expand_urls(description, urls);
    profile.insert("bio".to_string(), json!(decode_entities(bio.trim())));
    let followers = result
        .get("relationship_counts")
        .and_then(|value| value.get("followers"))
        .and_then(number)
        .or_else(|| legacy.and_then(|value| value.get("followers_count")).and_then(number))
        .unwrap_or(0);
    let following = result
        .get("relationship_counts")
        .and_then(|value| value.get("following"))
        .and_then(number)
        .or_else(|| legacy.and_then(|value| value.get("friends_count")).and_then(number))
        .unwrap_or(0);
    let posts = result
        .get("tweet_counts")
        .and_then(|value| value.get("tweets"))
        .and_then(number)
        .or_else(|| legacy.and_then(|value| value.get("statuses_count")).and_then(number))
        .unwrap_or(0);
    profile.insert("followers".to_string(), json!(format!("{} 粉丝", compact_count(followers))));
    profile.insert("following".to_string(), json!(format!("{} 正在关注", compact_count(following))));
    profile.insert("followers_count".to_string(), json!(followers));
    profile.insert("following_count".to_string(), json!(following));
    profile.insert("posts_count".to_string(), json!(posts));

    let banner = result
        .get("banner")
        .and_then(|value| value.get("image_url"))
        .and_then(Value::as_str)
        .or_else(|| legacy.and_then(|value| value.get("profile_banner_url")).and_then(Value::as_str));
    profile.insert(
        "banner_url".to_string(),
        banner
            .filter(|value| !value.is_empty())
            .map(|value| {
                if value.ends_with("/1500x500") {
                    json!(value)
                } else {
                    json!(format!("{value}/1500x500"))
                }
            })
            .unwrap_or(Value::Null),
    );

    let location = result
        .get("location")
        .and_then(|value| value.get("location"))
        .and_then(Value::as_str)
        .or_else(|| legacy.and_then(|value| value.get("location")).and_then(Value::as_str))
        .unwrap_or("");
    profile.insert("location".to_string(), json!(decode_entities(location.trim())));

    let website = entities
        .and_then(|value| value.get("url"))
        .and_then(|value| value.get("urls"))
        .and_then(Value::as_array)
        .and_then(|values| values.first());
    let website_label = website
        .and_then(|value| value.get("display_url"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let website_url = website
        .and_then(|value| value.get("expanded_url"))
        .and_then(Value::as_str)
        .filter(|value| value.starts_with("https://") || value.starts_with("http://"))
        .unwrap_or("");
    profile.insert("website".to_string(), json!(website_label));
    profile.insert("website_url".to_string(), json!(website_url));

    let verified = result.get("is_blue_verified").and_then(Value::as_bool).unwrap_or(false)
        || result
            .get("verification")
            .and_then(|value| value.get("verified"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
        || legacy.and_then(|value| value.get("verified")).and_then(Value::as_bool).unwrap_or(false);
    profile.insert("is_verified".to_string(), json!(verified));
    let verified_type = legacy
        .and_then(|value| value.get("verified_type"))
        .and_then(Value::as_str)
        .or_else(|| {
            result
                .get("verification")
                .and_then(|value| value.get("verified_type"))
                .and_then(Value::as_str)
        })
        .unwrap_or("");
    profile.insert("verified_type".to_string(), json!(verified_type));

    let protected = result
        .get("privacy")
        .and_then(|value| value.get("protected"))
        .and_then(Value::as_bool)
        .or_else(|| legacy.and_then(|value| value.get("protected")).and_then(Value::as_bool))
        .unwrap_or(false);
    let relationship = result.get("relationship_perspectives");
    let relation_flag = |name: &str, legacy_name: &str| {
        relationship
            .and_then(|value| value.get(name))
            .and_then(Value::as_bool)
            .or_else(|| legacy.and_then(|value| value.get(legacy_name)).and_then(Value::as_bool))
            .unwrap_or(false)
    };
    profile.insert("is_protected".to_string(), json!(protected));
    profile.insert("is_following".to_string(), json!(relation_flag("following", "following")));
    profile.insert("follows_you".to_string(), json!(relation_flag("followed_by", "followed_by")));
    profile.insert("is_muted".to_string(), json!(relation_flag("muting", "muting")));
    profile.insert("is_blocking".to_string(), json!(relation_flag("blocking", "blocking")));

    let joined = core
        .and_then(|value| value.get("created_at"))
        .and_then(Value::as_str)
        .or_else(|| legacy.and_then(|value| value.get("created_at")).and_then(Value::as_str))
        .and_then(parse_date_iso);
    profile.insert("joined_at".to_string(), joined.map(Value::String).unwrap_or(Value::Null));
    Some(Value::Object(profile))
}

/// 递归查找第一个 `instructions` 数组，操作包装层可以变化。
fn find_instructions(value: &Value, depth: usize) -> Option<&Vec<Value>> {
    if depth >= 12 {
        return None;
    }
    if let Some(instructions) = value.get("instructions").and_then(Value::as_array) {
        return Some(instructions);
    }
    if let Value::Object(map) = value {
        for child in map.values() {
            if let Some(found) = find_instructions(child, depth + 1) {
                return Some(found);
            }
        }
        return None;
    }
    if let Value::Array(items) = value {
        for child in items {
            if let Some(found) = find_instructions(child, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}

/// 将不同指令里的条目展开成统一顺序，保留置顶、替换和模块追加入口。
fn collect_entries(instructions: &[Value]) -> Vec<Value> {
    let mut entries = Vec::new();
    for instruction in instructions {
        let kind = instruction.get("type").and_then(Value::as_str).unwrap_or("");
        if kind == "TimelineAddEntries" {
            if let Some(items) = instruction.get("entries").and_then(Value::as_array) {
                entries.extend(items.iter().cloned());
            }
            continue;
        }
        if kind == "TimelinePinEntry" || kind == "TimelineReplaceEntry" {
            if let Some(entry) = instruction.get("entry") {
                entries.push(entry.clone());
            }
            continue;
        }
        if kind != "TimelineAddToModule" {
            continue;
        }
        let items = instruction
            .get("moduleItems")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.get("item").cloned())
                    .map(|item| json!({ "item": item }))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        entries.push(json!({
            "entryId": instruction.get("moduleEntryId").and_then(Value::as_str).unwrap_or("module"),
            "content": { "entryType": "TimelineTimelineModule", "items": items }
        }));
    }
    entries
}

/// 去除不可见包装，遇到墓碑或不可用帖子直接跳过。
fn unwrap_tweet(result: &Value) -> Option<&Value> {
    let typename = result.get("__typename").and_then(Value::as_str).unwrap_or("");
    if typename == "TweetWithVisibilityResults" {
        return result.get("tweet");
    }
    if typename == "TweetTombstone" || typename == "TweetUnavailable" {
        return None;
    }
    Some(result)
}

/// 还原可见性包装并展开转推，得到真正要展示的帖子对象。
fn tweet_target(raw: &Value) -> Option<&Value> {
    let unwrapped = unwrap_tweet(raw)?;
    let retweeted = unwrapped
        .get("legacy")
        .and_then(|legacy| legacy.get("retweeted_status_result"))
        .and_then(|result| result.get("result"))
        .and_then(unwrap_tweet);
    Some(retweeted.unwrap_or(unwrapped))
}

/// 只读取帖子编号，便于在构造完整内容前完成去重。
fn tweet_id_of(raw: &Value) -> Option<String> {
    let target = tweet_target(raw)?;
    let id = target
        .get("rest_id")
        .and_then(Value::as_str)
        .or_else(|| {
            target
                .get("legacy")
                .and_then(|legacy| legacy.get("id_str"))
                .and_then(Value::as_str)
        })?;
    Some(id.to_string())
}

/// 组合帖子正文，支持长帖、媒体链接裁剪和 HTML 实体还原。
fn tweet_text(result: &Value, legacy: &Value) -> String {
    let note = result
        .get("note_tweet")
        .and_then(|value| value.get("note_tweet_results"))
        .and_then(|value| value.get("result"))
        .and_then(|value| value.get("text"))
        .and_then(Value::as_str);
    let mut text = match note {
        Some(note) => note.to_string(),
        None => {
            let full = legacy.get("full_text").and_then(Value::as_str).unwrap_or("");
            display_slice(full, legacy.get("display_text_range").and_then(Value::as_array))
        }
    };
    let media = media_entries(legacy);
    if let Some(media) = media {
        for item in media {
            if let Some(short) = item.get("url").and_then(Value::as_str) {
                text = text.replace(short, "");
            }
        }
    }
    let urls = if note.is_some() {
        result
            .get("note_tweet")
            .and_then(|value| value.get("note_tweet_results"))
            .and_then(|value| value.get("result"))
            .and_then(|value| value.get("entity_set"))
            .and_then(|value| value.get("urls"))
            .and_then(Value::as_array)
    } else {
        legacy
            .get("entities")
            .and_then(|value| value.get("urls"))
            .and_then(Value::as_array)
    };
    let mut expanded = expand_urls(&text, urls);
    if let Some(permalink) = legacy.get("quoted_status_permalink") {
        for key in ["display", "expanded", "url"] {
            if let Some(value) = permalink.get(key).and_then(Value::as_str) {
                if !value.is_empty() {
                    expanded = expanded.replace(value, "");
                }
            }
        }
    }
    let has_attached = result
        .get("quoted_status_result")
        .and_then(|value| value.get("result"))
        .and_then(unwrap_tweet)
        .is_some()
        || link_card(result.get("card")).is_some();
    if has_attached {
        if let Some(urls) = urls {
            for entry in urls {
                let candidate = entry
                    .get("display_url")
                    .and_then(Value::as_str)
                    .or_else(|| entry.get("expanded_url").and_then(Value::as_str));
                let Some(candidate) = candidate else {
                    continue;
                };
                if !is_attached_status_link(candidate) {
                    continue;
                }
                let trimmed = expanded.trim_end();
                if let Some(index) = trimmed.rfind(candidate) {
                    if index + candidate.len() == trimmed.len() {
                        expanded.truncate(index);
                    }
                }
            }
        }
    }
    decode_entities(expanded.trim()).trim().to_string()
}

/// 只把 x.com/twitter.com 的帖子链接视为附件末尾的重复地址。
fn is_attached_status_link(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    (lower.contains("x.com/") || lower.contains("twitter.com/")) && lower.contains("/status/")
}

/// 从卡片绑定值中提取标题、域名、目标地址和缩略图。
fn link_card(card: Option<&Value>) -> Option<Value> {
    let legacy = card?.get("legacy")?;
    let raw_bindings = legacy.get("binding_values")?.as_array()?;
    let mut bindings = HashMap::new();
    for binding in raw_bindings {
        let Some(key) = binding.get("key").and_then(Value::as_str) else {
            continue;
        };
        let Some(value) = binding.get("value") else {
            continue;
        };
        bindings.insert(key, value);
    }
    let text = |key: &str| {
        bindings
            .get(key)
            .and_then(|value| value.get("string_value"))
            .and_then(Value::as_str)
    };
    let title = text("title")?.trim();
    let url = text("card_url")
        .or_else(|| legacy.get("url").and_then(Value::as_str))?
        .trim();
    if title.is_empty() || !(url.starts_with("https://") || url.starts_with("http://")) || url.len() > 2048 {
        return None;
    }
    let domain = text("vanity_url")
        .or_else(|| text("domain"))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            url.split("://")
                .nth(1)
                .unwrap_or(url)
                .split('/')
                .next()
                .unwrap_or("")
                .to_string()
        });
    let image = [
        "summary_photo_image_large",
        "thumbnail_image_large",
        "photo_image_full_size_large",
        "summary_photo_image",
    ]
    .iter()
    .find_map(|key| {
        bindings
            .get(key)
            .and_then(|value| value.get("image_value"))
            .and_then(|value| value.get("url"))
            .and_then(Value::as_str)
            .filter(|value| value.starts_with("https://"))
    });
    Some(json!({
        "title": decode_entities(title),
        "domain": decode_entities(&domain),
        "url": url,
        "image_url": image,
    }))
}

/// 汇总回复对象和文中提及，最多保留三个用户名用于上下文提示。
fn replying_to(legacy: &Value, text: &str) -> Vec<String> {
    let Some(reply_to) = legacy
        .get("in_reply_to_screen_name")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
    else {
        return Vec::new();
    };
    let mut names = vec![reply_to.to_string()];
    if let Some(mentions) = legacy
        .get("entities")
        .and_then(|value| value.get("user_mentions"))
        .and_then(Value::as_array)
    {
        for mention in mentions {
            let Some(name) = mention.get("screen_name").and_then(Value::as_str) else {
                continue;
            };
            if names.iter().any(|item| item.eq_ignore_ascii_case(name)) {
                continue;
            }
            if text.to_ascii_lowercase().contains(&format!("@{}", name.to_ascii_lowercase())) {
                continue;
            }
            names.push(name.to_string());
        }
    }
    names.truncate(3);
    names
}

/// 将毫秒时间戳字符串或带时区的英文时间转换成 ISO 时间。
fn timestamp_iso(value: Option<&Value>) -> Option<String> {
    let value = value?;
    if let Some(millis) = value
        .as_i64()
        .or_else(|| value.as_str().and_then(|text| text.parse::<i64>().ok()))
    {
        return DateTime::<Utc>::from_timestamp_millis(millis)
            .map(|time| time.to_rfc3339_opts(SecondsFormat::Secs, true));
    }
    value.as_str().and_then(parse_date_iso)
}

/// 兼容 ISO 与站点英文时间两种资料创建时间格式。
fn parse_date_iso(raw: &str) -> Option<String> {
    DateTime::parse_from_rfc3339(raw)
        .ok()
        .or_else(|| DateTime::parse_from_str(raw, "%a %b %d %H:%M:%S %z %Y").ok())
        .map(|value| {
            value
                .with_timezone(&Utc)
                .to_rfc3339_opts(SecondsFormat::Secs, true)
        })
}

/// 按站点给出的可见范围裁剪正文，范围越界时保留到实际长度。
fn display_slice(text: &str, range: Option<&Vec<Value>>) -> String {
    let Some(range) = range else {
        return text.to_string();
    };
    if range.len() != 2 {
        return text.to_string();
    }
    let lower = range[0].as_u64().unwrap_or(0) as usize;
    let upper = range[1].as_u64().unwrap_or(u64::MAX) as usize;
    let chars = text.chars().collect::<Vec<_>>();
    let end = upper.min(chars.len());
    let start = lower.min(end);
    chars[start..end].iter().collect()
}

/// 返回短视频和长贴共用的媒体实体列表。
fn media_entries(legacy: &Value) -> Option<&Vec<Value>> {
    legacy
        .get("extended_entities")
        .and_then(|value| value.get("media"))
        .and_then(Value::as_array)
        .or_else(|| {
            legacy
                .get("entities")
                .and_then(|value| value.get("media"))
                .and_then(Value::as_array)
        })
}

/// 提取视频媒体里可播放的 MP4 变体，忽略 HLS 清单和站外地址。
fn video_variants(entry: &Value) -> Option<Value> {
    let info = entry
        .get("video_info")
        .or_else(|| entry.get("videoInfo"))?;
    let entries = info.get("variants").and_then(Value::as_array)?;
    let variants = entries
        .iter()
        .filter_map(|variant| {
            let url = variant.get("url").and_then(Value::as_str)?;
            if !url.starts_with("https://video.twimg.com/") {
                return None;
            }
            let content_type = variant
                .get("content_type")
                .or_else(|| variant.get("contentType"))
                .and_then(Value::as_str);
            if content_type != Some("video/mp4") && !url.ends_with(".mp4") {
                return None;
            }
            let mut item = Map::new();
            item.insert("url".to_string(), json!(url));
            item.insert("content_type".to_string(), json!("video/mp4"));
            if let Some(bitrate) = variant.get("bitrate").and_then(number) {
                item.insert("bitrate".to_string(), json!(bitrate));
            }
            Some(Value::Object(item))
        })
        .collect::<Vec<_>>();
    if variants.is_empty() {
        return None;
    }
    Some(Value::Array(variants))
}

/// 解析媒体实体，保留原图地址、视频变体、尺寸和替代文本。
fn tweet_media(legacy: &Value) -> (Vec<Value>, bool) {
    let Some(entries) = media_entries(legacy) else {
        return (Vec::new(), false);
    };
    let mut media = Vec::new();
    let mut has_video = false;
    for (index, entry) in entries.iter().enumerate() {
        let kind = entry.get("type").and_then(Value::as_str).unwrap_or("photo");
        if kind == "video" || kind == "animated_gif" {
            has_video = true;
        }
        let Some(url) = entry.get("media_url_https").and_then(Value::as_str) else {
            continue;
        };
        let media_key = entry
            .get("id_str")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| format!("media-{index}"));
        let mut item = Map::new();
        item.insert("media_key".to_string(), json!(media_key));
        item.insert("type".to_string(), json!(kind));
        item.insert("url".to_string(), json!(url));
        item.insert("preview_image_url".to_string(), json!(url));
        if let Some(alt) = entry.get("ext_alt_text").and_then(Value::as_str) {
            item.insert("alt_text".to_string(), json!(alt));
        }
        if let Some(variants) = video_variants(entry) {
            item.insert("variants".to_string(), variants);
        }
        if let Some(info) = entry.get("video_info").or_else(|| entry.get("videoInfo")) {
            if let Some(duration) = info
                .get("duration_millis")
                .or_else(|| info.get("durationMillis"))
                .and_then(number)
            {
                item.insert("duration".to_string(), json!(duration));
            }
        }
        if let Some(info) = entry.get("original_info") {
            if let Some(width) = info.get("width").and_then(number) {
                item.insert("width".to_string(), json!(width));
            }
            if let Some(height) = info.get("height").and_then(number) {
                item.insert("height".to_string(), json!(height));
            }
        }
        media.push(Value::Object(item));
    }
    (media, has_video)
}

/// 汇总回复、转发、喜欢和浏览计数，全部缺失时返回空值。
fn public_metrics(result: &Value, legacy: &Value) -> Value {
    let reply = legacy.get("reply_count").and_then(number);
    let repost = legacy.get("retweet_count").and_then(number);
    let like = legacy
        .get("favorite_count")
        .and_then(number)
        .or_else(|| legacy.get("like_count").and_then(number));
    let views = result
        .get("views")
        .and_then(|value| value.get("count"))
        .and_then(number)
        .or_else(|| legacy.get("impression_count").and_then(number));
    if reply.is_none() && repost.is_none() && like.is_none() && views.is_none() {
        return Value::Null;
    }
    json!({
        "reply_count": reply,
        "retweet_count": repost,
        "like_count": like,
        "impression_count": views,
    })
}

/// 读取帖子回复的父帖编号，兼容站点返回的两种字段命名。
fn reply_parent(legacy: &Value) -> Option<&str> {
    legacy
        .get("in_reply_to_status_id_str")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            legacy
                .get("in_reply_to_tweet_id")
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
        })
}

/// 把正文中的短链接替换成站点展示地址，保留可读文本。
fn expand_urls(text: &str, urls: Option<&Vec<Value>>) -> String {
    let Some(urls) = urls else {
        return text.to_string();
    };
    let mut output = text.to_string();
    for entry in urls {
        let Some(short) = entry.get("url").and_then(Value::as_str) else {
            continue;
        };
        if short.is_empty() {
            continue;
        }
        let display = entry.get("display_url").and_then(Value::as_str).unwrap_or(short);
        output = output.replace(short, display);
    }
    output
}

/// 还原正文里常见 HTML 实体，以及 X 返回的转义字符。
fn decode_entities(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// 把 X 的英文时间转换成标准 ISO 时间，解析失败时原样保留。
fn iso_date(raw: &str) -> String {
    DateTime::parse_from_str(raw, "%a %b %d %H:%M:%S %z %Y")
        .map(|value| value.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Secs, true))
        .unwrap_or_else(|_| raw.to_string())
}

/// 读取数字或数字字符串，兼容不同版本的计数返回。
fn number(value: &Value) -> Option<u64> {
    if let Some(number) = value.as_u64() {
        return Some(number);
    }
    value.as_str().and_then(|text| text.parse::<u64>().ok())
}

/// 按中文习惯压缩关注数和粉丝数，超过一万时保留一位小数。
fn compact_count(value: u64) -> String {
    if value < 10_000 {
        return value.to_string();
    }
    let formatted = format!("{:.1}", value as f64 / 10_000.0);
    format!("{}万", formatted.trim_end_matches(".0"))
}

#[cfg(test)]
mod tests {
    use super::{parse_page, reply_parent, tweet_media};
    use serde_json::json;

    /// 构造解析器所需的最小帖子结果，便于验证会话分页游标。
    fn tweet_result(id: &str, reply_to: Option<&str>) -> serde_json::Value {
        let mut legacy = json!({
            "full_text": format!("reply {id}"),
            "created_at": "Mon Dec 28 00:00:00 +0000 2026",
            "favorite_count": 0,
            "retweet_count": 0,
            "reply_count": 0,
        });
        if let Some(parent) = reply_to {
            legacy["in_reply_to_status_id_str"] = json!(parent);
        }
        json!({
            "__typename": "Tweet",
            "rest_id": id,
            "core": {
                "user_results": {
                    "result": {
                        "__typename": "User",
                        "rest_id": format!("user-{id}"),
                        "core": { "screen_name": format!("user{id}"), "name": format!("User {id}") }
                    }
                }
            },
            "legacy": legacy
        })
    }

    /// 构造时间线里的帖子条目，模拟会话接口的返回结构。
    fn tweet_entry(id: &str, reply_to: Option<&str>) -> serde_json::Value {
        json!({
            "entryId": format!("tweet-{id}"),
            "content": {
                "entryType": "TimelineTimelineItem",
                "itemContent": {
                    "itemType": "TimelineTweet",
                    "tweet_results": { "result": tweet_result(id, reply_to) }
                }
            }
        })
    }

    /// 构造时间线游标条目。
    fn cursor_entry(cursor_type: &str, value: &str) -> serde_json::Value {
        json!({
            "entryId": format!("cursor-{value}"),
            "content": {
                "entryType": "TimelineTimelineCursor",
                "__typename": "TimelineTimelineCursor",
                "cursorType": cursor_type,
                "value": value
            }
        })
    }

    /// 通知时间线的顶部游标单独保留，用于同步站点侧已读位置。
    #[test]
    fn reads_top_cursor_separately_from_bottom_cursor() {
        let root = json!({
            "data": {
                "instructions": [{
                    "type": "TimelineAddEntries",
                    "entries": [
                        cursor_entry("Top", "top-cursor"),
                        tweet_entry("1", None),
                        cursor_entry("Bottom", "bottom-cursor")
                    ]
                }]
            }
        });
        let page = parse_page(&root);
        assert_eq!(page.top_cursor.as_deref(), Some("top-cursor"));
        assert_eq!(page.next_token.as_deref(), Some("bottom-cursor"));
    }

    /// 会话接口会返回 ShowMoreThreads 游标，且可能位于会话模块内部。
    #[test]
    fn reads_show_more_threads_cursor_from_conversation_module() {
        let root = json!({
            "data": {
                "threaded_conversation_with_injections_v2": {
                    "instructions": [{
                        "type": "TimelineAddEntries",
                        "entries": [
                            tweet_entry("1", None),
                            {
                                "entryId": "conversationthread-1",
                                "content": {
                                    "entryType": "TimelineTimelineModule",
                                    "items": [
                                        {
                                            "entryId": "conversationthread-1-tweet-2",
                                            "item": {
                                                "itemContent": {
                                                    "itemType": "TimelineTweet",
                                                    "tweet_results": { "result": tweet_result("2", Some("1")) }
                                                }
                                            }
                                        },
                                        {
                                            "entryId": "conversationthread-1-cursor-showmorethreads",
                                            "item": {
                                                "itemContent": {
                                                    "itemType": "TimelineTimelineCursor",
                                                    "__typename": "TimelineTimelineCursor",
                                                    "cursorType": "ShowMoreThreads",
                                                    "value": "show-more-threads"
                                                }
                                            }
                                        }
                                    ]
                                }
                            },
                            cursor_entry("Bottom", "bottom-cursor")
                        ]
                    }]
                }
            }
        });
        let page = parse_page(&root);
        assert_eq!(page.tweets.len(), 2);
        assert_eq!(page.next_token.as_deref(), Some("show-more-threads"));
    }

    /// 普通的会话模块内 ShowMore 只用于展开该回复的子回复，不应盖过顶层 Bottom 游标。
    #[test]
    fn ignores_nested_show_more_cursor_when_bottom_exists() {
        let root = json!({
            "data": {
                "threaded_conversation_with_injections_v2": {
                    "instructions": [{
                        "type": "TimelineAddEntries",
                        "entries": [
                            tweet_entry("1", None),
                            {
                                "entryId": "conversationthread-1",
                                "content": {
                                    "entryType": "TimelineTimelineModule",
                                    "items": [{
                                        "entryId": "conversationthread-1-cursor-showmore",
                                        "item": {
                                            "itemContent": {
                                                "itemType": "TimelineTimelineCursor",
                                                "__typename": "TimelineTimelineCursor",
                                                "cursorType": "ShowMore",
                                                "value": "nested-show-more"
                                            }
                                        }
                                    }]
                                }
                            },
                            cursor_entry("Bottom", "bottom-cursor")
                        ]
                    }]
                }
            }
        });
        let page = parse_page(&root);
        assert_eq!(page.next_token.as_deref(), Some("bottom-cursor"));
    }

    #[test]
    fn extracts_reply_parent_id() {
        let legacy = json!({ "in_reply_to_status_id_str": "123456" });
        assert_eq!(reply_parent(&legacy), Some("123456"));
        let empty = json!({ "in_reply_to_status_id_str": "" });
        assert_eq!(reply_parent(&empty), None);
    }

    #[test]
    fn extracts_playable_video_variants() {
        let legacy = json!({
            "extended_entities": {
                "media": [{
                    "id_str": "video-1",
                    "type": "video",
                    "media_url_https": "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/thumb.jpg",
                    "video_info": {
                        "duration_millis": 12000,
                        "variants": [
                            { "content_type": "application/x-mpegURL", "url": "https://video.twimg.com/ext_tw_video/1/pl/playlist.m3u8" },
                            { "bitrate": 256000, "content_type": "video/mp4", "url": "https://video.twimg.com/ext_tw_video/1/pu/vid/480x270/a.mp4" },
                            { "bitrate": 832000, "content_type": "video/mp4", "url": "https://video.twimg.com/ext_tw_video/1/pu/vid/640x360/b.mp4" },
                            { "bitrate": 1280000, "content_type": "video/mp4", "url": "https://evil.example.com/video.mp4" }
                        ]
                    }
                }]
            }
        });
        let (media, has_video) = tweet_media(&legacy);
        assert!(has_video);
        assert_eq!(media.len(), 1);
        let variants = media[0]["variants"].as_array().expect("应返回可播放变体");
        assert_eq!(variants.len(), 2);
        assert_eq!(variants[0]["bitrate"], 256000);
        assert_eq!(variants[1]["bitrate"], 832000);
        assert_eq!(media[0]["duration"], 12000);
    }

    #[test]
    fn parses_user_entries_and_cursor_for_connections() {
        let root = json!({
            "data": {
                "user": {
                    "result": {
                        "timeline": {
                            "timeline": {
                                "instructions": [{
                                    "type": "TimelineAddEntries",
                                    "entries": [
                                        {
                                            "entryId": "user-1",
                                            "content": {
                                                "entryType": "TimelineTimelineItem",
                                                "itemContent": {
                                                    "itemType": "TimelineUser",
                                                    "user_results": {
                                                        "result": {
                                                            "__typename": "User",
                                                            "rest_id": "1",
                                                            "core": {
                                                                "screen_name": "alice",
                                                                "name": "Alice"
                                                            },
                                                            "legacy": {
                                                                "description": "Hello X",
                                                                "following": true
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        },
                                        cursor_entry("Bottom", "next-users")
                                    ]
                                }]
                            }
                        }
                    }
                }
            }
        });
        let page = parse_page(&root);
        assert_eq!(page.users.len(), 1);
        assert_eq!(page.users[0]["username"], "alice");
        assert_eq!(page.users[0]["bio"], "Hello X");
        assert_eq!(page.users[0]["is_following"], true);
        assert_eq!(page.next_token.as_deref(), Some("next-users"));
    }

    /// 探索页的时间线同时包含趋势卡片和普通帖子，趋势地址应补全并保留关联内容。
    #[test]
    fn parses_explore_trends_posts_and_cursor() {
        let root = json!({
            "data": {
                "explore_page": {
                    "body": {
                        "__typename": "Timeline",
                        "timeline": {
                            "instructions": [{
                                "type": "TimelineAddEntries",
                                "entries": [
                                    {
                                        "entryId": "trend-ai",
                                        "content": {
                                            "entryType": "TimelineTimelineItem",
                                            "itemContent": {
                                                "itemType": "TimelineTrend",
                                                "name": "人工智能",
                                                "description": "开发者关注的最新进展",
                                                "trend_url": "/search?q=AI",
                                                "trend_metadata": {
                                                    "domain_context": "科技",
                                                    "meta_description": "今日人工智能讨论"
                                                },
                                                "grouped_trends": [{
                                                    "name": "开源模型",
                                                    "url": "/search?q=open%20model"
                                                }],
                                                "thumbnail_image": {
                                                    "original_img_url": "https://pbs.twimg.com/media/trend.jpg"
                                                },
                                                "associated_tweets_results": [{
                                                    "result": tweet_result("42", None)
                                                }]
                                            }
                                        }
                                    },
                                    cursor_entry("Bottom", "explore-next")
                                ]
                            }]
                        }
                    }
                }
            }
        });
        let page = parse_page(&root);
        assert_eq!(page.trends.len(), 1);
        assert_eq!(page.trends[0]["name"], "人工智能");
        assert_eq!(page.trends[0]["category"], "科技");
        assert_eq!(page.trends[0]["url"], "https://x.com/search?q=AI");
        assert_eq!(page.trends[0]["image_url"], "https://pbs.twimg.com/media/trend.jpg");
        assert_eq!(page.trends[0]["grouped_trends"][0]["name"], "开源模型");
        assert_eq!(page.tweets.len(), 1);
        assert_eq!(page.tweets[0]["id"], "42");
        assert_eq!(page.next_token.as_deref(), Some("explore-next"));
    }
}
