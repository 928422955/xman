PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    author_id TEXT,
    parent_id TEXT,
    payload TEXT NOT NULL,
    saved_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS posts_author ON posts(author_id, saved_at DESC);
CREATE INDEX IF NOT EXISTS posts_replies ON posts(parent_id, saved_at DESC) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS feeds (
    key TEXT PRIMARY KEY,
    saved_at INTEGER NOT NULL,
    metadata TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS feeds_age ON feeds(saved_at DESC);

CREATE TABLE IF NOT EXISTS feed_items (
    feed_key TEXT NOT NULL REFERENCES feeds(key) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    post_id TEXT NOT NULL REFERENCES posts(id),
    PRIMARY KEY(feed_key, position)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS feed_items_post ON feed_items(post_id);

CREATE TABLE IF NOT EXISTS search_history (
    term TEXT PRIMARY KEY,
    position INTEGER NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS records (
    kind TEXT NOT NULL CHECK(kind IN ('translation', 'connections', 'draft')),
    key TEXT NOT NULL,
    payload TEXT NOT NULL,
    expires_at INTEGER,
    PRIMARY KEY(kind, key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS records_expiry ON records(expires_at) WHERE expires_at IS NOT NULL;
PRAGMA user_version = 1;
COMMIT;
