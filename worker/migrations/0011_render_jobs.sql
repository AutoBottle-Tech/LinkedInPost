-- Video render jobs: one row per render request dispatched to GitHub Actions.
-- Status flow: queued -> rendering -> (qa_failed | ready); ready -> approved -> published; any -> failed.
CREATE TABLE IF NOT EXISTS render_jobs (
  job_id          TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL DEFAULT '',
  script_id       TEXT NOT NULL DEFAULT '',
  spec_hash       TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'queued',
  attempts        INTEGER NOT NULL DEFAULT 0,
  gha_run_id      TEXT NOT NULL DEFAULT '',
  output_prefix   TEXT NOT NULL DEFAULT '',
  outputs_json    TEXT NOT NULL DEFAULT '',   -- variant name -> {file, sha256, bytes}
  qa_json         TEXT NOT NULL DEFAULT '',
  publish_json    TEXT NOT NULL DEFAULT '',   -- channel -> {status, id, error, at}; makes publishing idempotent
  error           TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_render_jobs_user ON render_jobs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_render_jobs_hash ON render_jobs(spec_hash, status);
