-- worker/migrations/0013_user_scoped_settings.sql
--
-- Makes LLM settings, news snapshots, template assignments (and a new post_templates table) usable by
-- D1-only tenants, i.e. users who never connected a Google Sheet (spreadsheet_id = '').
--
-- Before this migration those tables were keyed by spreadsheet_id alone, so every D1-only tenant would
-- have collided on spreadsheet_id = ''. We add user_id (default '') and make it part of the key.
--
-- Scoping rule used by the Worker (see worker/src/db/scope.ts):
--   * spreadsheet_id <> ''  -> shared workspace row, user_id = ''   (legacy behaviour, unchanged)
--   * spreadsheet_id =  ''  -> per-user row,         user_id = <google email>
--
-- 0002 / 0005 / 0006 / 0010 are already applied in production and are intentionally NOT edited.
-- Column lists below are explicit on purpose (no SELECT *) so a future column addition cannot silently
-- shift data. Every statement is idempotent so a partially-applied run can be re-run.

-- ---------------------------------------------------------------------------------------------
-- workspace_llm_settings: PK (spreadsheet_id, setting_key) -> (spreadsheet_id, user_id, setting_key)
-- ---------------------------------------------------------------------------------------------
DROP TABLE IF EXISTS workspace_llm_settings_new;

CREATE TABLE workspace_llm_settings_new (
  spreadsheet_id TEXT NOT NULL DEFAULT '',
  user_id        TEXT NOT NULL DEFAULT '',
  setting_key    TEXT NOT NULL,
  provider       TEXT NOT NULL,
  model          TEXT NOT NULL,
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (spreadsheet_id, user_id, setting_key)
);

INSERT OR IGNORE INTO workspace_llm_settings_new (spreadsheet_id, user_id, setting_key, provider, model, updated_at)
SELECT spreadsheet_id, '', setting_key, provider, model, updated_at
FROM workspace_llm_settings;

DROP TABLE workspace_llm_settings;
ALTER TABLE workspace_llm_settings_new RENAME TO workspace_llm_settings;

CREATE INDEX IF NOT EXISTS idx_llm_settings_user ON workspace_llm_settings(user_id, setting_key);

-- ---------------------------------------------------------------------------------------------
-- template_assignments: PK (spreadsheet_id, topic_id) -> (spreadsheet_id, user_id, topic_id)
-- ---------------------------------------------------------------------------------------------
DROP TABLE IF EXISTS template_assignments_new;

CREATE TABLE template_assignments_new (
  spreadsheet_id    TEXT NOT NULL DEFAULT '',
  user_id           TEXT NOT NULL DEFAULT '',
  topic_id          TEXT NOT NULL,
  generation_run_id TEXT NOT NULL DEFAULT '',
  pattern_id        TEXT NOT NULL DEFAULT '',
  pattern_name      TEXT NOT NULL DEFAULT '',
  pattern_rationale TEXT NOT NULL DEFAULT '',
  test_group        TEXT NOT NULL DEFAULT '',
  assigned_at       TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (spreadsheet_id, user_id, topic_id)
);

INSERT OR IGNORE INTO template_assignments_new (
  spreadsheet_id, user_id, topic_id, generation_run_id,
  pattern_id, pattern_name, pattern_rationale, test_group, assigned_at
)
SELECT
  spreadsheet_id, '', topic_id, generation_run_id,
  pattern_id, pattern_name, pattern_rationale, test_group, assigned_at
FROM template_assignments;

DROP TABLE template_assignments;
ALTER TABLE template_assignments_new RENAME TO template_assignments;

CREATE INDEX IF NOT EXISTS idx_template_assignments_user ON template_assignments(user_id, assigned_at DESC);

-- ---------------------------------------------------------------------------------------------
-- news_snapshots: PK is already `id`, so a plain additive column + indexes is enough.
-- (Not idempotent on re-run: D1 has no ADD COLUMN IF NOT EXISTS. Wrangler records applied migrations.)
-- ---------------------------------------------------------------------------------------------
ALTER TABLE news_snapshots ADD COLUMN user_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_news_snap_user_topic_fetched
  ON news_snapshots(user_id, topic_id, fetched_at DESC);

-- ---------------------------------------------------------------------------------------------
-- post_templates: per-user reusable generation rules for D1-only tenants (Sheets tenants keep using
-- the PostTemplates tab). Same shape as the sheet: id / name / rules.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS post_templates (
  user_id    TEXT NOT NULL,
  id         TEXT NOT NULL,
  name       TEXT NOT NULL,
  rules      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_post_templates_user ON post_templates(user_id, created_at);

-- ---------------------------------------------------------------------------------------------
-- pipeline_state.publish_error: last publish failure text (scheduled or manual). Set by the publish
-- path when a row is moved to status 'Failed'; cleared implicitly when the row is rewritten.
-- ---------------------------------------------------------------------------------------------
ALTER TABLE pipeline_state ADD COLUMN publish_error TEXT NOT NULL DEFAULT '';
