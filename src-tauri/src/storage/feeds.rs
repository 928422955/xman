//! 列表快照按顺序关联帖子，游标和水位与关联关系在同一事务提交。
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use super::{StorageResult, WEEK};

/// 按列表主键读取有效快照，通过顺序索引恢复帖子。
pub(super) fn read(db: &Connection, key: &str, now: i64) -> StorageResult<Value> {
    let metadata = db.query_row(
        "SELECT metadata FROM feeds WHERE key=?1 AND saved_at>?2",
        params![key, now - WEEK], |row| row.get::<_, String>(0),
    ).optional()?;
    let Some(metadata) = metadata else {
        return Ok(Value::Null);
    };
    let mut feed: Value = serde_json::from_str(&metadata)?;
    let mut query = db.prepare_cached(
        "SELECT p.payload FROM feed_items i JOIN posts p ON p.id=i.post_id
         WHERE i.feed_key=?1 ORDER BY i.position",
    )?;
    let mut rows = query.query([key])?;
    let mut posts = Vec::new();
    while let Some(row) = rows.next()? {
        posts.push(serde_json::from_str::<Value>(&row.get::<_, String>(0)?)?);
    }
    feed["posts"] = Value::Array(posts);
    Ok(feed)
}

/// 新快照覆盖旧排序，拒绝迟到的页面覆盖较新的帖子。
pub(super) fn write(db: &mut Connection, key: &str, mut feed: Value) -> StorageResult<Value> {
    let saved = feed["saved_at"].as_i64().ok_or("缺少缓存时间")?;
    let posts = feed.as_object_mut().and_then(|page| page.remove("posts")).ok_or("缺少帖子")?;
    let tx = db.transaction()?;
    let changed = tx.execute(
        "INSERT INTO feeds(key, saved_at, metadata) VALUES(?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET saved_at=excluded.saved_at, metadata=excluded.metadata
         WHERE excluded.saved_at>=feeds.saved_at",
        params![key, saved, feed.to_string()],
    )?;
    if changed == 0 {
        return Ok(Value::Null);
    }
    tx.execute("DELETE FROM feed_items WHERE feed_key=?1", [key])?;
    {
        let mut upsert = tx.prepare_cached(
            "INSERT INTO posts(id,author_id,parent_id,payload,saved_at) VALUES(?1,?2,?3,?4,?5)
             ON CONFLICT(id) DO UPDATE SET author_id=excluded.author_id, parent_id=excluded.parent_id,
             payload=excluded.payload, saved_at=excluded.saved_at WHERE excluded.saved_at>=posts.saved_at",
        )?;
        let mut link = tx.prepare_cached("INSERT INTO feed_items VALUES(?1,?2,?3)")?;
        for (index, post) in posts.as_array().ok_or("无效帖子列表")?.iter().enumerate() {
            let id = post["id"].as_str().ok_or("缺少帖子编号")?;
            upsert.execute(params![id, post["author_id"].as_str(), post["in_reply_to_id"].as_str(), post.to_string(), saved])?;
            link.execute(params![key, index as i64, id])?;
        }
    }
    tx.commit()?;
    Ok(Value::Null)
}
