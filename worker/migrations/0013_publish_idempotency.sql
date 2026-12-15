-- Publish idempotency keys (24h TTL, cleaned by the cron) + persisted LinkedIn document (PDF carousel) per topic row.
CREATE TABLE IF NOT EXISTS publish_idempotency (
  user_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',   -- 'pending' (claimed, in flight) | 'done' (result_json stored)
  result_json TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,              -- epoch ms
  PRIMARY KEY (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_publish_idempotency_created ON publish_idempotency (created_at);

ALTER TABLE pipeline_state ADD COLUMN document_url TEXT NOT NULL DEFAULT '';
ALTER TABLE pipeline_state ADD COLUMN document_title TEXT NOT NULL DEFAULT '';
