-- Replay protection for signed render callbacks: each accepted signature is recorded once.
CREATE TABLE IF NOT EXISTS render_callback_nonces (
  sig_hash   TEXT PRIMARY KEY,
  seen_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_render_callback_nonces_seen ON render_callback_nonces(seen_at);
