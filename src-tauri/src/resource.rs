//! 只接受支持的阅读目标，由宿主校验并构造站内地址。
use serde::{Deserialize, Serialize};
use tauri::Url;

#[derive(Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Resource {
    #[default]
    Following,
    ForYou,
    Explore,
    Bookmarks,
    Notifications { filter: NotificationFilter },
    Search { query: String, order: SearchOrder },
    Profile { username: String, tab: ProfileTab },
    Thread { username: String, id: String },
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum NotificationFilter {
    All,
    Priority,
    Mentions,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum SearchOrder {
    Top,
    Latest,
    People,
    Media,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum ProfileTab {
    Posts,
    Replies,
    Media,
    Likes,
}

/// 帖子和分页位置只接受非空十进制编号。
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 24 && id.bytes().all(|digit| digit.is_ascii_digit())
}

/// 路径里的账号段只接受站点允许的字符和长度。
pub fn valid_handle(username: &str) -> bool {
    !username.is_empty() && username.len() <= 15
        && username.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

/// 用户名只占一个路径段，保留站点功能路径。
fn handle(username: &str) -> Result<&str, &'static str> {
    if !valid_handle(username)
        || matches!(username.to_ascii_lowercase().as_str(),
            "i" | "home" | "login" | "logout" | "settings" | "search" | "notifications" | "messages" | "explore") {
        return Err("用户名无效");
    }
    Ok(username)
}

impl Resource {
    /// 搜索词独立编码，排序和页面路径由枚举决定。
    pub fn url(&self) -> Result<Url, &'static str> {
        let mut target = Url::parse("https://x.com/home").unwrap();
        match self {
            Self::Following | Self::ForYou => {}
            Self::Explore => target.set_path("/explore"),
            Self::Bookmarks => target.set_path("/i/bookmarks"),
            Self::Notifications { .. } => target.set_path("/notifications"),
            Self::Search { query, order } => {
                if query.trim().is_empty() || query.chars().count() > 512 {
                    return Err("请输入 1 至 512 个字符的搜索词");
                }
                target.set_path("/search");
                target.query_pairs_mut().append_pair("q", query.trim());
                match order {
                    SearchOrder::Top => {}
                    SearchOrder::Latest => {
                        target.query_pairs_mut().append_pair("f", "live");
                    }
                    SearchOrder::People => {
                        target.query_pairs_mut().append_pair("f", "user");
                    }
                    SearchOrder::Media => {
                        target.query_pairs_mut().append_pair("f", "media");
                    }
                }
            }
            Self::Profile { username, tab } => {
                let suffix = match tab {
                    ProfileTab::Posts => "",
                    ProfileTab::Replies => "/with_replies",
                    ProfileTab::Media => "/media",
                    ProfileTab::Likes => "/likes",
                };
                target.set_path(&format!("/{}{suffix}", handle(username)?));
            }
            Self::Thread { username, id } => {
                if !valid_id(id) {
                    return Err("帖子编号无效");
                }
                let path = if username.eq_ignore_ascii_case("i") { "i" } else { handle(username)? };
                target.set_path(&format!("/{path}/status/{id}"));
            }
        }
        Ok(target)
    }

}
