//! 只有当前账号可读写自己的数据库，文件路径和 SQL 不接受前端输入。
mod feeds;

use crate::auth::{LoginState, Session};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;
use std::{fs, path::Path, sync::{Arc, Mutex}, time::{Duration, SystemTime, UNIX_EPOCH}};
use tauri::{AppHandle, Manager, State};

type StorageResult<T> = Result<T, Box<dyn std::error::Error>>;
const DAY: i64 = 86_400_000;
const WEEK: i64 = 7 * DAY;

#[derive(Default)]
pub struct Database(Option<Arc<UserDatabase>>);

struct UserDatabase {
    id: String,
    connection: Mutex<Option<Connection>>,
}

impl Database {
    /// 只绑定当前账号的数字 ID，跳过用用户名填充的临时资料。
    pub fn identify(&mut self, account: &Value) {
        let Some(id) = account["id"].as_str() else {
            return;
        };
        if id.is_empty() || id.len() > 20 || id.starts_with('0') || !id.bytes().all(|byte| byte.is_ascii_digit())
            || account["username"].as_str() == Some(id) || self.0.as_ref().is_some_and(|db| db.id == id) {
            return;
        }
        self.0 = Some(Arc::new(UserDatabase { id: id.to_owned(), connection: Mutex::new(None) }));
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Table {
    Feed,
    History,
    Connections,
    Translation,
    Draft,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Operation {
    Read,
    Write { value: Value },
    Delete,
}

/// 初始化账号专属文件并按版本迁移，拒绝用旧应用改写高版本数据库。
fn open(directory: &Path, id: &str, now: i64) -> StorageResult<Connection> {
    let path = directory.join("accounts").join(id);
    fs::create_dir_all(&path)?;
    let db = Connection::open(path.join("xman.sqlite3"))?;
    db.busy_timeout(Duration::from_secs(3))?;
    let version: i64 = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version > 1 {
        return Err("数据库版本过高".into());
    }
    db.execute_batch(include_str!("schema.sql"))?;
    db.execute("DELETE FROM feeds WHERE saved_at <= ?1", [now - WEEK])?;
    db.execute("DELETE FROM records WHERE expires_at <= ?1", [now])?;
    db.execute("DELETE FROM posts WHERE NOT EXISTS (SELECT 1 FROM feed_items WHERE post_id=posts.id)", [])?;
    Ok(db)
}

/// 历史记录按最近使用顺序存放，替换和清空均在单个事务中完成。
fn history(db: &mut Connection, operation: Operation) -> StorageResult<Value> {
    if matches!(operation, Operation::Read) {
        let mut query = db.prepare_cached("SELECT term FROM search_history ORDER BY position LIMIT 12")?;
        let entries = query.query_map([], |row| row.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(serde_json::to_value(entries)?);
    }
    let tx = db.transaction()?;
    tx.execute("DELETE FROM search_history", [])?;
    if let Operation::Write { value } = operation {
        for (index, term) in value.as_array().ok_or("无效搜索记录")?.iter().take(12).enumerate() {
            tx.execute("INSERT INTO search_history VALUES(?1,?2)", params![term.as_str().ok_or("无效关键词")?, index as i64])?;
        }
    }
    tx.commit()?;
    Ok(Value::Null)
}

/// 按主键访问业务记录，关系和译文到期失效，草稿不随缓存过期。
fn execute(db: &mut Connection, table: Table, key: &str, operation: Operation, now: i64) -> StorageResult<Value> {
    let (kind, expires) = match table {
        Table::History => return history(db, operation),
        Table::Feed => return match operation {
            Operation::Read => feeds::read(db, key, now),
            Operation::Write { value } => feeds::write(db, key, value),
            Operation::Delete => {
                db.execute("DELETE FROM feeds WHERE key=?1", [key])?;
                Ok(Value::Null)
            }
        },
        Table::Translation => ("translation", Some(now + 30 * DAY)),
        Table::Connections => ("connections", Some(now + WEEK)),
        Table::Draft => ("draft", None),
    };
    match operation {
        Operation::Read => {
            let raw = db.query_row(
                "SELECT payload FROM records WHERE kind=?1 AND key=?2 AND (expires_at IS NULL OR expires_at>?3)",
                params![kind, key, now], |row| row.get::<_, String>(0),
            ).optional()?;
            if let Some(payload) = raw {
                return Ok(serde_json::from_str(&payload)?);
            }
        }
        Operation::Write { value } => {
            db.execute("INSERT OR REPLACE INTO records(kind,key,payload,expires_at) VALUES(?1,?2,?3,?4)",
                params![kind, key, value.to_string(), expires])?;
        }
        Operation::Delete => {
            db.execute("DELETE FROM records WHERE kind=?1 AND key=?2", params![kind, key])?;
        }
    }
    Ok(Value::Null)
}

/// 先核对账号再交给阻塞线程，切号时已排队的任务仍只持有原账号连接。
#[tauri::command]
pub async fn user_storage(
    app: AppHandle,
    session: State<'_, Session>,
    user_id: String,
    table: Table,
    key: String,
    operation: Operation,
) -> Result<Value, &'static str> {
    let database = {
        let current = session.current.lock().await;
        if matches!(*current, LoginState::SignedOut) {
            return Err("cancelled");
        }
        session.database.lock().map_err(|_| "无法读取账号")?.0.clone()
            .filter(|db| db.id == user_id).ok_or("cancelled")?
    };
    let directory = app.path().app_local_data_dir().map_err(|_| "无法读取数据目录")?;
    tauri::async_runtime::spawn_blocking(move || {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "系统时间无效")?.as_millis() as i64;
        let mut connection = database.connection.lock().map_err(|_| "数据库不可用")?;
        if connection.is_none() {
            *connection = Some(open(&directory, &database.id, now).map_err(|error| {
                eprintln!("打开数据库失败：{error}");
                "无法打开数据库"
            })?);
        }
        let db = connection.as_mut().ok_or("数据库不可用")?;
        execute(db, table, &key, operation, now).map_err(|error| {
            eprintln!("读写数据库失败：{error}");
            "无法读写本地数据"
        })
    }).await.map_err(|_| "数据库任务中断")?
}
