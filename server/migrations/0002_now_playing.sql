-- What a user is listening to right now, only for people who turned on
-- "Share what I'm listening to" in the app. Deleted when they turn it off.
CREATE TABLE IF NOT EXISTS now_playing (
  user_id    TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  username   TEXT NOT NULL,
  avatar     TEXT,
  track      TEXT,
  is_playing INTEGER NOT NULL DEFAULT 0,
  position   REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
