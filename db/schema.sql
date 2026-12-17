-- `seq` is the write counter (meta.seq) of the batch that last wrote the row, so the page fetches only rows newer than it has.
-- Existing databases got the column from db/migrations/2026-11-22-seq.sql.
CREATE TABLE IF NOT EXISTS companies (key TEXT PRIMARY KEY, version INTEGER NOT NULL, data TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS postings (id TEXT PRIMARY KEY, version INTEGER NOT NULL, data TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS companies_seq ON companies (seq);
CREATE INDEX IF NOT EXISTS postings_seq ON postings (seq);
-- One row: bumped once by every writeRows batch.
CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL);
INSERT OR IGNORE INTO meta (id, seq) VALUES (1, 0);
-- Companies, postings and supplement rows deleted, at the seq of the deleting batch, so a page's delta fetch drops them too.
CREATE TABLE IF NOT EXISTS deleted (tbl TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (tbl, id));
CREATE INDEX IF NOT EXISTS deleted_seq ON deleted (tbl, seq);
CREATE TABLE IF NOT EXISTS history (company_key TEXT NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (company_key, n));
-- `seq` as on companies and postings; existing databases got it from db/migrations/2026-12-16-supplement-seq.sql.
CREATE TABLE IF NOT EXISTS supplement (id TEXT PRIMARY KEY, version INTEGER NOT NULL, data TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS supplement_seq ON supplement (seq);
-- Rule changes the weekly tune run proposes (lib/tune.js); the owner applies or dismisses each.
CREATE TABLE IF NOT EXISTS tune (id TEXT PRIMARY KEY, version INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS finished_runs (run TEXT PRIMARY KEY, at TEXT NOT NULL, result TEXT NOT NULL);
-- Stale-write guard: a versioned UPDATE/DELETE is followed by
-- INSERT INTO guard (ok) SELECT 0 WHERE changes() = 0
-- which fails this CHECK when the row had a different version, and so aborts the whole batch.
CREATE TABLE IF NOT EXISTS guard (ok INTEGER NOT NULL CHECK (ok = 1));
-- GitHub Actions runs, mirrored from the repo webhook (functions/lib/ghRuns.js), so Status never polls GitHub.
-- `updated` is the run's own updated_at (orders run events); `seen` is the newest event of any kind; `active` is 1 until completed.
CREATE TABLE IF NOT EXISTS gh_runs (id INTEGER PRIMARY KEY, updated TEXT NOT NULL, seen TEXT NOT NULL, active INTEGER NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS gh_runs_active ON gh_runs (active, seen);
-- What is left on each model plan (bin/usage.js, every 15 min): unversioned, one row per plan, replaced whole.
CREATE TABLE IF NOT EXISTS usage (plan TEXT PRIMARY KEY, data TEXT NOT NULL);
-- One row per model run (bin/run-model.sh logs it on the runner, bin/usage.js moves it here): unversioned, add-only,
-- older than 90 days deleted. `data` = { runner, model, task, status, durationMs, tokens, costUSD? }. Read by /api/model-runs.
CREATE TABLE IF NOT EXISTS model_runs (id TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS model_runs_at ON model_runs (at);
-- What the owner has seen, shared by every device (functions/lib/seen.js): `new` = posting ids opened on New,
-- `run` = run folders whose failed searchers were marked seen on Status, `status` (id 'status') = when Status was last opened.
CREATE TABLE IF NOT EXISTS seen (kind TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, id));
-- One row per kit. Columns are meta.json; kit.json's fields go in `state`.
CREATE TABLE IF NOT EXISTS kits (
  key TEXT PRIMARY KEY,          -- today's folder name: <companyKey>-<role slug> (bin/kit-dir.js)
  company_key TEXT NOT NULL,
  posting_id TEXT,
  company TEXT NOT NULL, role TEXT NOT NULL, url TEXT,
  pieces TEXT, drafter TEXT,
  started_at TEXT,
  updated_at TEXT NOT NULL,      -- replaces the commit-date lookup (`when=1`)
  version INTEGER NOT NULL,      -- every save names it (writeRows guard)
  state TEXT NOT NULL DEFAULT '{}'  -- kit.json: reviewer, rounds, open, keywords, truth, questions, asked, reviews
);
CREATE INDEX IF NOT EXISTS kits_company ON kits(company_key);
CREATE INDEX IF NOT EXISTS kits_posting ON kits(posting_id);

-- One row per file in the kit folder, named as today: draft-3.md, critique-2.md, resume.docx, posting.md…
CREATE TABLE IF NOT EXISTS kit_files (
  kit_key TEXT NOT NULL, name TEXT NOT NULL,
  body TEXT,                     -- text files
  b64 TEXT,                      -- .docx as base64 (15–18KB). d1rest binds JSON params only, so no BLOB
  at TEXT NOT NULL,
  PRIMARY KEY (kit_key, name)
);

CREATE TABLE IF NOT EXISTS ask_messages (
  thread TEXT NOT NULL,          -- companyKey, or '_general'
  n INTEGER NOT NULL,
  by TEXT NOT NULL, at TEXT NOT NULL, text TEXT NOT NULL,
  extra TEXT,                    -- any other message fields as JSON (proposal, about, failed), so /api/thread returns today's shape
  PRIMARY KEY (thread, n),
  UNIQUE (thread, by, at)        -- today's redo guard (appendAskMany skips same by|at): INSERT OR IGNORE
);

CREATE TABLE IF NOT EXISTS ask_threads (
  thread TEXT PRIMARY KEY,       -- current companyKey, or '_general'
  company TEXT NOT NULL          -- display name as stored today ('*' for general)
);

-- Follow-up drafts, one row per draft. Not under kits: an application from before kits has no kit.
CREATE TABLE IF NOT EXISTS followups (
  id TEXT NOT NULL,              -- today's folder name (followUpName)
  n INTEGER NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (id, n)
);

CREATE TABLE IF NOT EXISTS pass_reasons (
  posting_id TEXT PRIMARY KEY,
  run TEXT NOT NULL,             -- the run whose note this is
  reason TEXT NOT NULL,          -- already capped by lib/caps.js
  at TEXT NOT NULL
);
