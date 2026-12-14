# Kits and ask threads move from git to D1

Status: design, stage 1 of 3. Approved approach: staged (option 3).

## Why

- Kit pages read every kit file through GitHub's REST API. On 2026-12-14 the account's 5,000/hour limit ran out and every kit page returned 502.
- JSON and markdown in git buys nothing here: nobody reads kit history in git, no one edits kits by hand, and every kit run ends in a commit/push retry loop.
- The existing D1 tables are file-shaped too (one JSON blob per row). The goal across all stages is tables shaped for the data, not files moved into rows.

## Goals

- Kit pages, the kits list, the company page's kits and ask threads read only D1. No GitHub call on any of them.
- A run saves only what it changed. Two runs on one kit (resume revise and cover-letter revise) don't overwrite each other.
- Models keep working on a folder of files. Prompts don't change.

## Non-goals

- Settings (`data/*.json`, `master-resume.md`) stay in git (owner's call, 2026-12-14). They change rarely and their git history is useful. The page reads them through the ETag cache shipped today.
- Run reports (`runs/`) stay in git.
- Stages 2 and 3 (below) get their own specs.

## Anti-goals

- A kit page that looks empty when D1 is reachable but a kit has no files. Missing kit → "No such kit.", as today.
- Losing any of the 13 existing kits or 28 threads.

## Stages

1. **This spec:** kits and ask threads into new tables.
2. Company `events` (2,383 nested entries) out of the company blob into their own table. Append-only, the biggest list.
3. The other nested lists (`monitoring`, `rolesSkipped`, `jobs`, `notes`, `applications`, …) one at a time. Each may stay nested if pulling it out doesn't pay.

## Approaches considered

1. Same shapes in D1 (blob rows). Smallest, but repeats the clunky shape.
2. Every table redesigned at once. ~4–5 days, nothing works until all of it does.
3. **Chosen:** same end state in stages, each shippable alone.

## Stage 1 design

### Tables (`db/schema.sql`)

```sql
-- One row per kit. Columns are meta.json; kit.json's fields go in `state`.
CREATE TABLE IF NOT EXISTS kits (
  key TEXT PRIMARY KEY,          -- today's folder name: <companyKey>-<role slug> (bin/kit-dir.js)
  company_key TEXT NOT NULL,
  posting_id TEXT,
  company TEXT NOT NULL, role TEXT NOT NULL, url TEXT,
  pieces TEXT, drafter TEXT,
  started_at TEXT,
  updated_at TEXT NOT NULL,      -- replaces the commit-date lookup (`when=1`)
  state TEXT NOT NULL DEFAULT '{}'  -- kit.json: reviewer, rounds, open, keywords, truth, questions, asked, reviews
);
CREATE INDEX IF NOT EXISTS kits_company ON kits(company_key);
CREATE INDEX IF NOT EXISTS kits_posting ON kits(posting_id);

-- One row per file in the kit folder, named as today: draft-3.md, critique-2.md, resume.docx, posting.md…
CREATE TABLE IF NOT EXISTS kit_files (
  kit_key TEXT NOT NULL, name TEXT NOT NULL,
  body TEXT,                     -- text files
  bin BLOB,                      -- .docx (15–18KB; D1's row limit is 2MB)
  at TEXT NOT NULL,
  PRIMARY KEY (kit_key, name)
);

CREATE TABLE IF NOT EXISTS ask_messages (
  thread TEXT NOT NULL,          -- companyKey, or '_general'
  n INTEGER NOT NULL,
  by TEXT NOT NULL, at TEXT NOT NULL, text TEXT NOT NULL,
  extra TEXT,                    -- any other message fields as JSON (proposal, about, failed), so /api/thread returns today's shape
  PRIMARY KEY (thread, n)
);

-- Follow-up drafts, one row per draft. Not under kits: an application from before kits has no kit.
CREATE TABLE IF NOT EXISTS followups (
  id TEXT NOT NULL,              -- today's folder name (followUpName)
  n INTEGER NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (id, n)
);
```

- File names stay as rows, not a parsed (piece, round) pair: every workflow and prompt already speaks in file names, so nothing downstream changes.
- `state` stays one JSON column: it's always read and written whole with the kit, and nothing queries inside it.
- Ask threads have no header row: `{company, messages[]}` is just the messages. The thread's display company comes from the companies table, `'*'` for `_general`.

### Runner side

Two scripts over `bin/d1rest.js`:

- `bin/kit-export.js <key> <dir>`: writes the kit folder from D1 (`meta.json`, `kit.json`, every file), plus `.export.json`: each file's sha256 and `state`'s top-level fields as exported.
- `bin/kit-save.js <key> <dir>`: compares the folder to `.export.json`.
  - Writes only files that are new or changed. Never deletes, except with `--replace`.
  - `--replace` (only `kit.yml` rerunning with `replace`): deletes the key's `kit_files` rows and resets `state` in the same batch, then writes the folder whole. Today's `rm -rf` of the folder, as rows.
  - Merges `state` per top-level field: only fields that differ from the export are written, on top of the current row.
  - Sets `updated_at`. Upserts the `kits` row from `meta.json`.
  - One D1 batch.

Workflow changes (`kit.yml`, `kit-review.yml`, `kit-revise.yml`, `kit-add.yml`):

- The model job has no Cloudflare secrets. A short `prepare` job (with them) runs `kit-export.js` and uploads the folder as an artifact. The model job downloads it and uses it where it used `applications/<kit>` from the checkout. `kit.yml` (new kit) skips prepare.
- `finish` runs `kit-export.js` into a fresh folder, runs today's apply steps on it (numbering, `render-kit.sh`), then `kit-save.js`.
- The `git add applications` / commit / push retry loops go away.

`ask.yml` prepare: copies the kit's newest pieces into `<askDir>/kit/` from `kit-export.js` instead of the checkout (`findKit` reads `kits.posting_id`).

`followup.yml`: drafts go to the `followups` table (`id` = today's folder name from `followUpName`, `n` = next number) instead of `followups/`. No follow-up has been written yet, so nothing to import.

`ask.yml` finish: `bin/ask-finish.js` appends `ask_messages` rows (next `n` = max+1 in the same batch) instead of writing `asks/<key>.json`. Its commit/push loop goes away. Its prepare reads the thread from D1.

### Page side

New endpoints in `functions/lib/handlers.js`, D1 only:

- `GET /api/kits[?company=<key>]`: kits rows without `state`. Used by `KitsPage`, `CompanyPage`, `data.ts` kit listing.
- `GET /api/kit?key=`: the kit row with `state`, plus file names and `at` (no bodies).
- `GET /api/kit-file?key=&name=`: one file. Text as text, `.docx` with its content type.
- `GET /api/thread`: same path and shape as today, reads `ask_messages`.

Gone: `applications/` reads through `/api/data`, the `when=1` commit-date lookups, `applications` and `applications/` in the allowed-path list, the `meta.json` lookup at `handlers.js:284` (reads `kits` by key instead).

Rows read per page view: kits list 13, a kit page ~20, a thread ~10. Nowhere near the daily limit.

### Move-over

- **Backup:** the daily export (`bin/export-data.js`, `check-postings.yml`) adds `kits`, `kit_files` (text only; `.docx` rebuilds from markdown with `render-kit.sh`), `ask_messages` and `followups`. D1 becomes the only live copy, so this replaces git as the backup.
- `bin/import-kits.js <owner repo>`: reads `applications/*` and `asks/*.json`, writes them to D1. Safe to rerun (upserts).
- Then in the owner repo: delete `applications/` and `asks/`, commit.
- `bin/rekey-companies.js`: re-keys `kits.company_key`, `kits.key` and `ask_messages.thread` instead of renaming folders.
- `bin/privacy-check.js`: drop the `.docx` handling if nothing else uses it.
- `CLAUDE.md`: the "settled" line becomes "D1 for data and kits/ask threads; git for settings and run reports". Add the three tables to the D1 table list.

## Left to the builder

- Exact artifact names and job wiring per workflow.
- Whether `kit-export.js` and `kit-save.js` share one module (`lib/kits.js`) — likely yes.
- Tests: one per goal at minimum — page endpoints, save-only-changed (two saves from one export don't clobber each other's files or state fields), import round-trip, ask append numbering.

## Cost

- Build: ~1 day. Tables and scripts ~2 h, workflows ~2 h, page endpoints and components ~2 h, import and cleanup ~1 h, tests throughout.
