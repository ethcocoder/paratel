CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_chat_status
  ON sessions (chat_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS session_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  sent_at INTEGER NOT NULL,
  tg_message_ids TEXT NOT NULL DEFAULT '[]',
  tg_sent_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_messages_session_order
  ON session_messages (session_id, ordinal ASC);
