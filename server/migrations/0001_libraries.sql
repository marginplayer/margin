-- One library per Discord user. `data` is the JSON library the app syncs,
-- `version` increases on every write so two computers never overwrite each other.
CREATE TABLE IF NOT EXISTS libraries (
  user_id    TEXT PRIMARY KEY,
  data       TEXT NOT NULL,
  version    INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
