-- worker/migrations/0012_shared_config.sql
--
-- Moves the workspace-level "shared config" JSON document out of Workers KV (key `shared-config`) into D1.
--
-- Why: KV has no compare-and-set, so two concurrent admin saves (or an OAuth callback racing a settings
-- save) read-modify-wrote the same blob and the last writer silently dropped the other's change. D1 can do
-- an atomic `UPDATE ... WHERE version = ?`, so every write is now a versioned compare-and-set that retries
-- on conflict (see worker/src/config-store.ts).
--
-- Rollout: no data copy is needed. While this table has no row the Worker keeps reading the legacy KV blob
-- and the first successful write seeds the row (version 1) from it. The KV key is never written again.
-- The statement is idempotent so a partially-applied run can be re-run.

CREATE TABLE IF NOT EXISTS shared_config (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
