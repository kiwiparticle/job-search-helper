# CLAUDE.md

How this repo fits together and what has bitten before. `README.md` has setup and operations steps. Design notes live in `docs/superpowers/` on the owner's machine only: gitignored, since they name the owner's companies. "The owner" means whoever runs their copy of this engine.

## What this is

A private job-search tool for one person (the owner), run from a private copy of the public engine. A model (Claude by default; any model in `data/models.json`) searches for remote senior engineering roles from `instructions.md` and updates the data in Cloudflare D1. A private page on the owner's Cloudflare Pages domain shows the results, starts runs, changes stances and job states, builds application kits and answers questions about companies. The goal is more applications per week: finding is solved, triage is the work.

- **Subscriptions only.** Models run through the `claude`, `codex`, `opencode` (local llama) and `agy` (Gemini) CLIs on the owner's logins or GPU. Never add paid API keys.
- **One user.** Cloudflare Access allows only the owner's email, pages included.
- **Settled, don't relitigate:** self-hosted runner on the owner's machine; D1 for data, kits, ask threads, follow-ups and pass reasons; git for run reports, owner files and a daily export; React + Vite + TanStack Query + React Router (the owner is learning React).
- **Free Cloudflare plan** (10 ms CPU per request): page writes are versioned D1 row writes, never file edits.
- **Hosting:** a Cloudflare Pages project (direct upload; its name is `name` in `wrangler.toml`) on its `pages.dev` domain and any custom domain, one Access app for all.

## Working here

- Run commands from the repo root.
- Code changes are made in the engine checkout; owner repos pull them with `git pull --no-rebase upstream main`.
- Ship loop: change, `pnpm test`, `npx tsc -p web`, check UI in a real browser with a screenshot, commit, `git pull --rebase`, push, `pnpm run deploy`, say what to reload.
- After a local `git merge`, don't `git pull --rebase` (it flattens the merge). `git fetch`, then `git push`; if the remote moved, `git pull --no-rebase --no-edit`, then push.
- A fresh worktree needs `pnpm install --frozen-lockfile`.
- Another session may be committing to `main`. For multi-file work: `git worktree add .claude/worktrees/<name> -b <name> origin/main`, `pnpm install --frozen-lockfile`, then `git fetch && git rebase origin/main` and `git push origin HEAD:main` per slice.
- Uncommitted files you didn't make in the main checkout belong to another session: `git add` only your paths, `git fetch` and push if not behind; never stash or commit them.
- Small, clear changes: just do them, no spec. Specs only for data-model changes. Design questions: recommend, list options with cost, wait.
- Commits go straight to `main` (the runner and page commit there too). End commits with the harness's `Co-Authored-By` and `Claude-Session` trailers.

## Owner files

Code never edits these unless the entry names its exception. Model runs only return patches or reports.

- `instructions.md`: the rules every search follows (~500 lines, read in full each run). `instructions-local.md` is a condensed copy for local models (registry `"instructions"` field). Exception (both, and `data/sweep-filter.json`): `tune-apply.yml` makes one find/replace from a tune proposal the owner applied.
- `master-resume.md`: every true fact about the owner. Exception: `merge-master.yml` adds one bullet under a heading listed in `data/master-sections.json` when the owner clicks Add to master.
- `examples/`: neutral starting copies of every owner file below; `bin/setup.js` copies any that is missing.
- **Settings page exception:** `#/settings` (`setSettings`, `lib/settings.js`) rewrites `data/reasons.json`, `data/sweep-filter.json` (bumping `version`) and `data/profile.json`, one commit per tab save; only the keys its tab owns, refused (409) when the file moved since the page read it.
- `data/profile.json`: who the search is for (`who`, `levels`, `stack`, `location`, `strengths`, `offStack`, `domainsFirst`, `fitRubric`, `tieBreak` (optional; default ties pay to the floor), `payFloor`, `currency`). `bin/fill-prompt.js` fills it into prompts as `{{PROFILE_*}}`; a missing file refuses the model run.
- `data/models.json`: model registry and defaults. Exceptions: `bin/sync-models.js` (by hand) adds and updates `llama-local/` entries; the page's Models dialog (More ▾, `setModels`) flips `enabled` with one commit. Both write through `lib/modelsText.js` to keep the layout.
- `data/sweep-filter.json`: board-sweep filter (`version`, `roleWords`/`roleNotWords` (which titles the sweep stores at all; absent means the engineering defaults in `lib/sweepFilter.js`), `titleMust`, `titleMustNot`, `titleDrop` (words that drop a role before it is stored; absent means intern, junior, apprentice, co-op), `titleNonSoftware` (rejects only titles with no `softwareWords` word), `softwareWords`, `levels`, `locations`). Bump `version` after an edit so filtered roles are re-checked.
- `wrangler.toml`: Pages project `name` and the D1 binding and id.
- `CLAUDE.local.md`: the owner's own notes, loaded beside this file; exists only in the owner's repo.
- `data/schedule.json`: which runs start on their own and when (UTC), read by `schedule.yml` and the page.
- `data/reasons.json`: the one-tap reasons Skip, Save and Rule out offer (`{ skip: [], save: [], ruleOut: [] }`).
- `data/feeds.json` (`lib/feeds.js` `loadFeedConfig`): `on` (feeds the engine keeps off, `DEFAULT_OFF`, turned on), `off`, `words` (search words for Himalayas and the other searching feeds, 15 at most) and `aiBoards` (the daily Niche boards task, `cleanAiBoards` in `lib/discovery.js`: http(s) links with a name, 20 at most; none means the three ed-tech boards). Missing or broken means engine defaults. A switched-off feed shows `off` in the intake audit.
- `data/sources.json` (culture run sources), `data/verticals.json` (vertical sweep list), `data/master-sections.json`.
- `docs/resume-cover-letter-guidelines.md`, `docs/positioning.md`: read by kit prompts.
- `history.md`: dated archive. Grep by company name, never read whole.
- `data/*.jsonl` is the generated daily export of D1. Don't hand-edit it.

## Data (Cloudflare D1)

Database `job-search`, bound as `DB`. Schema `db/schema.sql`. Each row is one record as JSON text with a `version`.

| Table | Holds | Written by |
| --- | --- | --- |
| `companies` | identity, stance (`stanceBy` when a model set it), facts, `rolesSkipped`, job states (`jobs`), applications, `proposals`, `events` | page actions, search/ask/fill finish |
| `postings` | slim postings: role, url, `modelSays`, `payEstimate`, `wasLead`, `posted`, `goneAt`, `source`, `feed`, `location`, `filteredBy` | search finish, sweep, posting check (also prunes) |
| `supplement` | owner facts outside the master (`open`, `merging`, `merged`, `dismissed`), and tidy proposals (`proposed`, `accepted`; answers they replace are `folded`) | page supplement actions, `bin/merge-master.js`, tidy finish |
| `tune` | tune-run proposals: one find/replace in an allowed file with its `baseSha` (`open`, `applying`, `applied`, `dismissed`, `stale`) | tune finish, page `applyTune`/`dismissTune`, `bin/tune-apply.js` |
| `history` | history excerpts from the v1 migration (nothing writes it now) | none |
| `finished_runs` | one row per finished run/ask/fill, with the change list Undo needs | the same finish batch |
| `gh_runs` | GitHub Actions runs for Status (unversioned mirror, newest 300) | `POST /api/github-hook` |
| `usage` | % left on each model plan, one row per plan (unversioned, replaced whole) | `bin/usage.js` |
| `model_runs` | one row per model run: runner, model, task (prompt name plus `/WORKFLOW`), status, minutes, tokens, Claude's `costUSD` (unversioned, add-only, 90 days) | `bin/usage.js`, from the runner's `~/.cache/job-search-usage.jsonl` |
| `kits` | one row per kit (key = `<companyKey>-<role slug>`, `bin/kit-dir.js`): the old `meta.json` as columns, `kit.json` as `state`, `version` | kit workflows' finish (`bin/kit-save.js`), `bin/import-kits.js` |
| `kit_files` | one row per kit file, names as before (`draft-3.md`, `review-claude.md`, `resume.docx`); `.docx` as base64 in `b64` | the same save |
| `ask_threads` | one row per thread: key `companyKey(name)` or `_general`, display `company` | ask finish (`appendMessages`) |
| `ask_messages` | one row per message, numbered `n`; `UNIQUE (thread, by, at)` makes a rerun add nothing | ask finish |
| `followups` | follow-up drafts, one row per (`id` = `followUpName`, `n`) | followup finish (`bin/followup-save.js`) |
| `pass_reasons` | why a model passed a posting (the Passed page) | search finish, recover-dropped |
| `seen` | what the owner has seen, shared by every device: `new` (posting ids opened on New), `run` (failed searchers marked seen on Status), `status` (when Status was last opened); add-only, pruned after 90 days (unversioned) | page `markRead` (`functions/lib/seen.js`), read by `/api/seen` (`useSeen`) |

- **Versioned writes.** Every UPDATE/DELETE names the version it read and is followed by `INSERT INTO guard (ok) SELECT 0 WHERE changes() = 0`. A moved version fails the CHECK and aborts the whole batch. `lib/store.js` `writeRows` turns that into `409 stale write`. Write the versioned tables (`companies`, `postings`, `supplement`, `tune`, `history`) only through `writeRows`.
- **Outside `writeRows`:** `kits`, `kit_files`, `ask_threads`, `ask_messages` and `followups` are written by `lib/kits.js` (`saveKit`, versioned with the same `GUARD`), `lib/askThreads.js` and `lib/followups.js`; `pass_reasons` by `writeRows`' `passReasons` (and deleted with a pruned posting). None are in `TABLES`.
- **Script reads are cached** (`loadAll` with `db.cache`, `fileCache` in `bin/d1rest.js`): runner scripts keep companies and postings in `~/.cache/job-search-d1/<db id>/` (`D1_CACHE_DIR`) and read only rows changed since the cached seq. D1 bills rows read: a full read of both is ~11k, and the free 5M/day ran out on 2026-12-13 (130 recovery batches, two full reads each). A stale write clears the cache. Never add a per-row `json_extract` scan to a hot path.
- **Delta reads.** Each `writeRows` batch that writes companies, postings or supplement bumps `meta.seq` once, stamps those rows' `seq` and records deletes in `deleted`. `/api/companies`, `/api/postings` and `/api/supplement` send `x-seq` with a full load; `?since=<seq>` returns only rows and deleted ids after it (`deltaJson`, over 700 rows says `full`). The page keeps the seq in its cache. A write that skips `writeRows` is never seen by an open page.
- **Page writes:** read the rows, run a pure function from `lib/ownerActions.js`, write naming the versions. One retry, then "Someone else changed the data at the same moment. Nothing was saved."
- **Run patches apply once:** only when the run's `finished_runs` row is absent; otherwise the report is rebuilt from the stored result. Deleting the row re-applies.
- **Token:** `CLOUDFLARE_API_TOKEN` (GitHub secret, D1 edit only) goes only to trusted script steps: search `setup`/`finish`, recover-dropped, ask/fill/triage/find-boards `prepare`/`finish`, kit-review/kit-revise/kit-add/followup `prepare`/`finish`, kit `facts`/`finish`, check-postings, resolve-links, sweep, merge-master, tune `prepare`/`finish`, rescore `prepare`/`finish`, classify `prepare`/`finish`, tidy-facts `prepare`/`finish`, tune-apply, usage. Never to a job that runs a model.
- **New versioned table:** add it to `TABLES`, the `writeRows` table list and the UNIQUE regex in `lib/store.js`, plus `db/schema.sql`. Run `npx wrangler d1 execute job-search --remote --file db/schema.sql` before `pnpm run deploy`.
- **Backup:** `check-postings.yml` (twice daily) exports `data/*.jsonl` (kits, text kit files, threads, follow-ups and pass reasons included; a `.docx` rebuilds from its markdown) and commits. D1 Time Travel covers 7 days. There is no loader from the export back to D1.

## How it fits together

```
GitHub Actions on the owner's machine (self-hosted runner, polls outbound)
  search.yml   setup -> search (1+ searchers) -> review (optional) -> finish
  ask.yml / fill.yml           prepare -> model -> finish
  kit-review/revise/add.yml, followup.yml   prepare -> model -> finish
  kit.yml                      model -> finish
  sweep.yml, check-postings.yml, resolve-links.yml, merge-master.yml   scripts only
        | D1 writes from trusted jobs only; git commits for runs/, data/
        v
Cloudflare Pages Functions (functions/): Access JWT on every request, D1 binding, GitHub API
        ^ same-origin JSON
React page (web/), hash router
```

- **Trust split.** A job that runs a model holds no token and runs no repo code afterwards. It uploads named, size-capped output files. A separate job checks out fresh, collects them through `bin/collect-output.sh` and runs the trusted step.
- **Runners:** one or more on the owner's machine (`~/actions-runner*`, auto-update on). GPU models still queue on the `flock`. The opencode and agy policies deny the secret files of every `~/actions-runner*` folder (`runnerRoots`), so a new runner folder is covered by its name.
- **Accepted risk:** model CLIs run as the owner's Linux user and read untrusted pages. `bin/`, runner files and `.env` are owner-writable. agy is not contained at all (writes anywhere, runs shell).
- **Schedule (UTC):** `data/schedule.json` says which runs start on their own, keyed by `WORKFLOWS` id plus `check-postings` (`vertical-preferred` is a vertical run with topic `@Preferred`, run-name `search vertical (preferred)`: prepare expands `@<group>` to that group's verticals; no topic means the first group in the file) (`days` 0-6 Sunday 0 or null, `hours`); `lib/schedule.js` (`dueAt`, `dueSince`, `dispatchOf`). `schedule.yml` ticks hourly at :05 (`concurrency: schedule`) and `bin/schedule-tick.js` dispatches what is due with `gh workflow run`. GitHub fires that cron only 2-4 times a day, so setup step 8 adds a crontab line on the runner's machine that starts `schedule.yml` at :05 (`tickCronLine` in `lib/setupSteps.js`); GitHub's cron stays as a backup. A tick also catches up any slot from the last 24 hours that has no run of that workflow since (`gh run list`). No other workflow has a `schedule:` trigger except `usage.yml` (every 15 min, where a dropped tick only leaves the numbers older); `sweep.yml` dispatches `triage.yml` as its last step. The page reads the file (`useSchedule`). Keep the setup step's `wf`, `run-name` (`search <kind>`) and `WORKFLOWS` in `web/src/components/SearchesPage.tsx` together.

### Search run

1. **setup** (token): `bin/prepare.js` (`prepareRun`) reads D1, writes `context.json`, `base.jsonl` and `company-state.jsonl`. `tracked` sweeps due boards and queues up to 10 unjudged roles (`SWEEP_ROLES_PER_RUN`) after the sweep filter; a stored swept role waits until title triage has read it (`selectRoles`). The queue is New's "Found on boards, not reviewed" list (`isUnjudged` in `lib/newQueue.js`, which hides swept roles until triage reads them). Judge roles (dispatch `sweep_roles`, `judgeOnly`) judges only that list: no board sweep, no rotation. Judge all (`chain`) with repo variable `JUDGE_PARALLEL` set to 2-10: the first run's setup starts parts 2..N (`shard: i/N`) and keeps part 1; each part judges only the companies `inShard` gives it (FNV-1a of the company key, `lib/chain.js`), so no two parts share a role or a company write, and each chains on with its own part. `bin/route.js` resolves searchers and reviewer into `route.json`, trimming context for local models over budget (`lib/budget.js`). `daily`/`vertical`/`culture` context carries `recentQueries`: the `## Queries` lines from the last 20 runs' model `report.md` (newest 400 kept), so searchers pick new angles. A vertical run reads them only from earlier vertical runs that shared one of its verticals (`verticalRuns`, each run's `context.json` topic), so each vertical keeps its own memory. A scheduled vertical run (no topic, or `@<group>`) covers the 3 verticals of its group searched longest ago (`dueVerticals`, `VERTICALS_PER_RUN`). The page's vertical picker sends `each: true` by default: the handler dispatches one run per picked vertical (15 at most), titled `search vertical (<name>)`. Retries reuse the frozen `prep` upload.
2. **search** (per searcher, no token): `bin/run-model.sh <id> prompts/search.md` writes one file per candidate in `candidates/` as it screens (`bin/merge-candidates.js` folds them into `candidates.json`, best fit first, so a mid-run compaction loses none), `ledger-patch.json`, `coverage.json`, `pending.json`, `report.md`, `status.txt`. A `claude` search with thin write-ups (`bin/thin-reviews.js`: under 300 characters of `assessment`, Skips aside) is resumed once to rewrite them; a file it breaks or shrinks goes back to the first version, and a failed rewrite never fails the search. Its tokens count in the search's own usage row.
3. **review** (only with a reviewer): `bin/review-input.js` gives each reviewer every find it did not make (reviewing each other: only finds one searcher made alone); `prompts/review.md` writes `review/<id>.json`.
4. **finish** (token): `lib/run.js` `finishRun` merges finds, applies patches against `base.jsonl`, writes D1 and `finished_runs` in one batch, then `report.json`, `report.md`, `runs/index.json`. `bin/finish-push.sh` commits, redoing on a moved `main`.

Run folders: `runs/YYYY-MM-DD-<workflow>-HHMMSS`. `job` runs screen one posting the owner gave (`searchJob`/`reviewJob`). `directed` runs follow the owner's typed direction (dispatch input `topic`, kept as `topic` in `report.json` and `runs/index.json`, run-name `directed <text>`); the Directed page lists them as folds.

### Merge and patch rules (`lib/`)

- **Leads** (`mergeCandidates.js`): one lead per posting, matched by board job id or `leadKey` (company + normalized role). Different roles at one company stay separate. When searchers disagree, a lead verdict beats a pass. Every searcher's and reviewer's opinion rides along in `lead.opinions`; reviews never change verdicts or data.
- **Patches** (`applyPatches.js`), per field, first searcher in route order with a value wins. Guards:
  - Protected company (active application or Ruled out): no company field changes. Postings still update.
  - Stale: a field whose current value differs from `base.jsonl` is skipped and listed in the report. No `base.jsonl`: nothing is written.
  - Stance: a model may change an empty stance or one a model set (`stanceBy`). An owner-set stance (no `stanceBy`) never changes. `To review` never changes. Owner stance actions clear `stanceBy`.
  - A model's Ruled out is never applied: it is saved as `ruleOutSuggested: { by, reason }` and shown on Passed → Companies with Rule out (`setStance`, which clears it) and Keep (`keepCompany`: the stance becomes the owner's, Watching if empty, so runs stop suggesting).
  - Links fill empty fields only. `rolesSkipped` is add-only.
  - A searcher that did not finish `ok` contributes nothing.
- **Undo** reverts a run's change to a company when each field still equals its `to` value. Fact fills from finds are logged as changes too.
- **Postings** (`postingId.js`): board id when the URL has one (`greenhouse:`, `lever:`, `ashby:`, `workday:`), else `key:<FNV-1a of leadKey>`. Job state follows the posting id or `leadKey`.
- **Model output is untrusted:** read only through `readModelOutput.js` with caps from `lib/caps.js` (40 candidates per model, 20 new companies per searcher, per-field limits). Statuses: `ok`, `failed`, `auth`, `limit`.
- **Per-lead fields:** nine checks (`lib/checks.js`), `assessment`, `payEstimate` (always unverified, never counts toward the pay floor).
- Reports before 2026-11-20 may carry `disputed`, `held` and top-level `claude`/`codex` opinions; the Runs page still renders them.
- **Fit score:** each candidate carries `fit` 1-5 (rubric in `prompts/search.md`); several searchers give the highest; postings store it. New sorts leads into Strong fit, Good fit, Maybe, Low fit (2 or below) and Not scored; each bucket folds, folded ones are kept per device (`new-closed-fit` in localStorage) and drop out of the pick order.

### Scripts (no model)

- **Sweep** (`bin/sweep.js`, `lib/boardSweep.js`, `lib/sweepPostings.js`): lists the owner's roles (any level; `roleTest` from `roleWords`/`roleNotWords`, engineering by default, then `titleDrop` words) on tracked companies' public boards (Greenhouse, Lever, Ashby, BambooHR, Breezy, Workable, Pinpoint, Rippling, Workday (POST, 10 pages), Gem, SmartRecruiters, Recruitee, Personio, ADP Workforce Now (`job-requisitions` JSON by `cid`), UKG Pro (`LoadSearchResults` POST), iCIMS (iframe listing HTML, 10 pages; Paycom and Gusto have no listing a script can read), and by page parsing Paylocity, Teamtailor RSS, ApplyToJob/JazzHR). A company with no known board but a careers link gets its page read (`pageOf`, kind `page`, ids `page:<fnv1a(url)>`): engineering-looking job links, minus nav and docs links. A page drawn by script reads as empty; the tracked rotation still covers those. New roles arrive unjudged (`modelSays: ''`) unless `data/sweep-filter.json` rejects them (`modelSays: 'pass'`, `filteredBy`, `filterReason`). A new filter version re-checks still-listed filtered roles. Still-listed roles get `lastRun` touched daily so the monthly prune keeps them. `sweepOff` companies are skipped. Dormant companies are swept only on the 1st of the month and get no `tracked` rotation slot unless they have a lead or application (`dueTargets`). Finish never passes a swept role on its own.
- **Remote-job feeds** (`lib/feeds.js`, run by the sweep): Remote OK, Himalayas (search API, `words` from `data/feeds.json` or 5 defaults × 3 pages, US), We Work Remotely (full-stack and front-end RSS), Remotive, Jobicy, Working Nomads, 4dayweek (v2 API, one page of 100 per word, remote US engineering), Adzuna (free key from secrets `ADZUNA_APP_ID`/`ADZUNA_APP_KEY`, one page of 50 per word, every search adds `what_and=remote`; no key reads `skipped`), US-RSE (the site repo's `_data/jobs.yml`, unexpired only; off unless the owner's `on` lists it) and the latest HN "Who is hiring" thread (REMOTE comments, `Company | Role | ...`). Roles the sweep filter rejects are not stored at all. A passing role's company is added with no stance when it isn't on file. Rows are `source: 'sweep'` plus `feed: '<name>'`, so triage and tracked judging treat them like board roles. Wellfound, YC and Built In have no feed.
- **Posting check** (`bin/check-postings.js`, `lib/postingCheck.js`): `readPosting` is shared with triage. Greenhouse/Lever/Ashby by API; Workday, Rippling, BambooHR, Workable, SmartRecruiters by their job-detail APIs; Gem and Recruitee from their board lists; other pages by 404/410, closed phrases or the title in HTML, a redirect that drops the job's id from the URL counts as gone, else `unknown`. Each answer stores its evidence in `postedWhy` ("HTTP 404", "redirected to …"), shown after the posted note. Public hosts only; redirects followed by hand.
- **Browser board finder** (`find-boards.yml`, scheduled in `data/schedule.json`, or Run in Searches): prepare (token) lists tracked companies with a page and no known board (`browserTargets`); render (no token, `pnpm install` then `bin/find-boards-render.mjs`) opens each page in headless Chromium from `~/.cache/ms-playwright` and saves every URL it requested or linked to; finish (token, `bin/find-boards-finish.js`) maps them to one board (`boardFromUrl`, `pickBoard`: board links and board API calls), keeps it only if its API answers, and sets `jobsUrl`. ~425 pages in ~6 minutes.
- **Board resolver** (`bin/resolve-links.js`, `lib/boardResolve.js`): finds one embedded board behind a careers page (short forms, or any full link `boardOf` reads) and sets `jobsUrl`.
- **Recover dropped** (`recover-dropped.yml`, by hand; `bin/recover-dropped.js`, `recoverDropped` in `lib/run.js`): adds the companies and finds a finished run dropped for the new-company limit, from its committed model outputs. Patches only for companies still missing; finds attach under the original run. Once per run (`recover:<run>` in `finished_runs`).
- **Coverage:** when the owner adds a job by hand (`addJob`, `searchJob`), the handler records on the job entry whether the search had seen it (`unseen`, `unjudged`, `filtered`, `passed`, `lead`). The Runs page shows the counts. A posting pruned after a month off its board reads as `unseen`.

### Title triage (after every sweep)

- `triage.yml` (`workflow_run` after `sweep`, or Run in Searches; dispatch input `filtered: true` triages the sweep filter's drops instead).
- `bin/triage-prepare.js` (`lib/triage.js`) picks up to 80 unjudged swept roles with no `triage` (250 filtered ones; repo variable `TRIAGE_LIMIT` replaces either cap), reads each posting (Greenhouse/Lever job API, Ashby board API, else page text from the title on, 2,500 chars) and marks dead ones gone (`posted: 'no'`, `goneAt`). The model (`defaults.searches.triage`, else the search default) reads `prompts/triage.md` and writes `triage.json`. `bin/triage-finish.js` applies it once per run (`finished_runs` `triage:<at>`).
- Posting field `triage: { by, at, keep, fit?, reason }`. A drop is `modelSays: 'pass'`, shown under Filtered on Passed ("Triaged out"), not counted. A kept filtered role loses `filteredBy` and goes back to unjudged. `selectRoles` gives kept roles the tracked judging slots first, highest fit first.

### Tune (weekly, from the owner's reasons)

- `tune.yml` (scheduled in `data/schedule.json`, or Run in Searches): `bin/tune-prepare.js` collects reasons since the last tune (`finished_runs` `tune:<at>`); none means the model never runs. The model (`defaults.searches.tune`, else the search default) reads `prompts/tune.md` and writes `proposals.json`. `bin/tune-finish.js` (`lib/tune.js`) keeps up to 8 whose `find` occurs exactly once in an allowed file and saves them with the file's git blob sha.
- Apply (`applyTune`, confirms first) sets `applying` and dispatches `tune-apply.yml`, which refuses (`stale`) if the `find` text no longer occurs exactly once or a JSON file would stop parsing, else commits the one edit with push retry and marks `applied`.

### Re-check (rescore)

- `rescore.yml` (dispatch only, `runSearch` workflow `rescore`): `bin/rescore-prepare.js` lists saved, applying and flagged jobs that have a posting row, at companies not Ruled out and without an application for the posting, with their companies' stored text and owner notes; none means the model never runs. The model reads only that and the rules, no web.
- **Re-check all** (dispatch input `scope: wide`, `inWideRescoreScope` in `lib/tags.js`): also open leads and near misses (passes with fit 2-3, not sweep-filtered, no job state), 100 a run (`WIDE_BATCH`), saved first, then leads, then near misses best first. Finish prints `next=1` when jobs are left and the batch saved scores; the workflow then dispatches itself with `since` (the first batch's time: jobs re-scored since are skipped) and `batches` minus one (10 runs at most). A near miss re-scored to 4+ becomes a lead (`modelSays: 'lead'`, `wasLead: true`) and shows in New. The run's Status line: `100 jobs · 205 left · 12 changed · 3 now leads`.
- **Fingerprints only** (dispatch input `scope: companies`, no button; `pickCompanies`): companies with a score or culture text, not protected, 100 a run, chained the same way (`-f batches=0` runs one batch alone). Writes the fingerprint and `fingerprintCheckedAt`, never a posting.
- Fingerprint text starts `N/5 solid` or `N/5 some` (`fingerprintConfidence`), 1-5. Outstanding is 4+ and solid; `*` in the tables means not solid.
- `bin/rescore-finish.js` (`lib/rescore.js`) writes one batch: each posting's `fit` and `rescore` (`fitFrom/To`, `fingerprintFrom/To`, `why`), a company event per moved score, and the company's new `fingerprint` text. Once per run (`rescore:<at>`); rows are re-read at finish, one retry on 409.
- Rescore and follow-up run `run-model.sh` with `NO_WEB=1` (claude and codex lose their web tools; opencode and agy don't).
- A local model set as `defaults.searches.rescore` is not trimmed for its context budget, so it may refuse; the run then fails with "did not finish ok".
- Guards: the fingerprint text is skipped (counted) for a company with an active application or Ruled out, or whose fingerprint changed since prepare. Text must start with its score.

### Classify (company verticals)

- `classify.yml` (scheduled daily in `data/schedule.json`, or Run in Searches): `bin/classify-prepare.js` (`lib/classify.js`) lists companies whose `vertical` is not a current `data/verticals.json` name or `Other` (`isVertical` in `lib/companies.js`) and not owner-set (`verticalBy: 'owner'`), tracked first, 300 a run (`CLASSIFY_BATCH`); none means the model never runs. The model (`defaults.searches.classify`, else the search default) reads only `name`, `domain` and 400 chars of `facts`, `NO_WEB=1`, and writes `classify.json`.
- `bin/classify-finish.js` writes `vertical` where it is still unset, once per run (`classify:<at>`), one retry on 409. It prints `next=1` while companies are left and the batch wrote any; the workflow dispatches itself (`batches`, 15 runs at most). Writes protected companies too: it is a label, not a judgement.
- Renaming a vertical makes its companies unset again; the next run re-sorts them. Vertical runs still set the assigned vertical on a lead's empty company (`lib/postings.js`). The owner sets one with `setVertical` (company page); runs never change it after.
- The filter row (`CompanyFilters.tsx`) filters by short name (text before ` (`).

### Ask, fill, kits, supplement

- **Ask** (`ask.yml`): one question about one company to a registry model or `both` (Claude and Codex, separately). A reply may carry a patch, saved as a `proposal` the owner applies or dismisses. Asked from a job's Ask tab or a kit page, it also sends `job` (posting id) and `kit`: prepare adds the posting and its write-up (`job`, `jobLead`) and exports the kit from D1 and copies its newest pieces, posting, reviews and critique into `<askDir>/kit/` (`findKitByPosting` finds it by `kits.posting_id` when none is named). The thread stays per company in `ask_messages`; the question carries `about` (the role).
- **Fill** (`fill.yml`): fills only empty fields (`FILL_FIELDS` in `lib/fill.js`, plus `vertical`).
- **Auto-fill** (`auto-fill.yml`: after every search and triage, or Run in Searches): with `autoFillFit` (3-5) in `data/search.json`, dispatches one fill per company behind a New job at that fit that is missing info, once ever (`factsTried`).
- **Follow-up** (`followup.yml`, `followup` action): Claude drafts a stage-fitting email for an open application from its stored fields (`sendTo` via `setSendTo`), saved as the next `followups` row for id `<kit key>-<last 12 of the application id slug>` (one id per application; `followUpName` in `web/src/data.ts` and `followup.yml` build it alike). Prepare exports the kit's posting and draft for the model. Nothing is sent. The handler builds the inputs; only `note` comes from the page. Draft follow-up shows when `needsFollowUp`, or from the card's Actions menu.
- **Kits stay Claude/Codex only** (kit, kit-review, kit-revise, kit-add). With one of them off: ask and kit-review `both` run only the one on, `kit.yml` drafts one round with no critique, and the page hides the off one.
- Kits live in D1 (`kits`, `kit_files`), keyed by company and role. Prepare exports the kit to a folder for the model (`bin/kit-export.js`); finish exports it again, applies the run, renders and saves (`bin/kit-save.js`: only changed files, naming the exported version; exit 75 means another run saved first, so the loop exports and redoes, 4 tries). `kit.yml` saves with `--replace`, dropping old files and state. The `kit` action refuses when the kit exists, unless the kit page's rerun sends `replace`; it always refuses for another posting with the same title.
- **Posting read** (`kit.yml`, no `posting_text`): `bin/read-posting.mjs` tries `readPosting` (board API or page HTML), then headless Chromium (`--render`), then a Claude fetch; each keeps text only when it names the role. All three failing stops the run. The job then shows Kit failed (`kitStatus` `failed`, from `/api/activity`) with a link to the run and a paste box that reruns with `posting_text`.
- `kit.yml` drafts and critiques; `kit-review.yml` reviews the latest draft (never edits it); `kit-revise.yml` writes the next `draft-N.md` and `resume.docx` (input `piece: cover-letter`: the next `cover-letter-N.md` and `cover-letter.docx`, from `prompts/kit-revise-letter.md`); `kit-add.yml` adds a cover letter or answers. The kit page has one row per piece (Resume, Cover letter, Form answers) with its own Rewrite… or Write… button (`kitRevise(piece)`, `kitAdd(piece, again)` in `web/src/actions.ts`); Mark applied and Get feedback are header buttons, no Actions menu. Revise and piece run titles end in ` | <piece>`, so a piece's buttons wait only for runs on that piece or the whole kit (`pieceBusy`). Draft, revise and add prompts put a `<!-- Notes: ... -->` comment at the top of the resume and cover letter (the .docx drops it); the kit page shows the newest ones as Notes from the writer (`topNotes`). Reviews and critiques open with a Big picture section; revisers may make changes nobody asked for and list them in those notes. Only truth, the resume layout and the owner's punctuation rules stay strict. `bin/page-count.sh` checks the two-page target.
- **Supplement:** reviewer `questions` answered on the kit page become `supplement` rows. Open and merging facts go to kit prompts as `SUPPLEMENT_BLOCK`, every one: each kit workflow's token job writes them from D1 (`bin/facts-export.js`, into the kit upload or kit.yml's `facts` upload). They were once a dispatch input capped at 20,000 chars, which dropped older answers and got them asked again. A `kitOnly` answer goes only to its own `kit`. Skip saves one as `dismissed`; `factsBlock` lists it to its own kit's runs as not to ask again. `kit.json` `asked` keeps every question a review asked; `kit-review.yml` sends it, plus an earlier model's questions from the same run, as `ASKED_BLOCK` so reviewers don't repeat them. The second reviewer also gets the first one's changes, as `SUGGESTED_BLOCK`. How a question is answered (`kind`, `options`, `followUps`) is set in one guide, `prompts/question-formats.md`, which `bin/fill-prompt.js` puts in every kit prompt as `{{QUESTION_FORMATS}}`; `readQuestion` (`lib/kitReview.js`) checks it on save and on the kit page. The Master page merges one into `master-resume.md` through `merge-master.yml`.
- **Tidy answers** (`tidy-facts.yml`, Run now on the Master page or Run in Searches, schedulable as `tidy`): prepare (`lib/tidyFacts.js`) sends open answers not in an open proposal and not `kitOnly`. The model (`defaults.searches.tidy`, else the search default, `NO_WEB=1`, `prompts/tidy-facts.md`) writes `tidy.json`. Finish (`cleanTidy`) keeps proposals whose answers are all still open, each answer in one proposal. It saves them as `proposed` rows `tidy:<at>:<n>`, once per run (`tidy:<at>`). There are three kinds (`tidy`): `master` (one bullet, `section`, optional `conflict`), `kit` and `drop` (`why`). `acceptTidy` (`lib/supplement.js`) writes the proposal and its `from` answers in one batch and refuses if any answer moved:
  - `master` goes `merging` (Add to master, then `merge-master.yml`) or `open` (Keep as one fact), and its answers become `folded` with `into`
  - `kit` sets `kitOnly` on its answers
  - `drop` dismisses its answers

  The nav count and Waiting for a decision use `waiting()`: proposals, plus open answers no proposal covers.
- Ask and fill D1 ids include a dispatch-time `at`, so a retried finish records nothing twice.

## Models

- **Registry** (`lib/models.js` `loadModels`): `models` entries `{ id, label, runner, model?, ctx?, enabled?, missing?, instructions? }`; `defaults` `search: { searchers, reviewer }`, optional `searches.<workflow>` (a whole entry), `ask`, `fill`. Runners: `claude`, `codex`, `opencode` (needs `model`), `agy`. Ids match `^[a-z0-9][a-z0-9-]{0,29}$`; `both`, `owner`, `review`, `incoming`, `none`, `each` are reserved. Bad entries are dropped silently. A model turned off (`enabled: false`) drops out of every default: off searchers go, an off reviewer (or one left as the sole searcher) becomes `none`, ask `both` becomes `claude`. A broken file falls back to Claude alone, no review. A disabled default with a disabled fallback fails setup with a message naming it.
- **Routes:** one or more searchers plus a reviewer: `'none'`, a model id, or `null` ("each other": with two or more searchers, each reviews the finds one other searcher made alone; a find several made counts as reviewed). A joint find's `foundBy` is its finders joined by `+` (`both` on older runs). A model never reviews its own finds. `route.json` holds `{ searchers, reviewer, trimmed? }`; a missing one reads as legacy Claude + Codex. Old routes may carry `advisory`; it is ignored.
- **Failure = report and stop.** No fallback model. `run-model.sh` writes why beside `status.txt` (`reason.txt`: timed out, exit code, limit, auth, writes blocked); `readModelOutput` adds its own (no `candidates.json`, bad JSON). The report's `models[id].reason` shows on the run page, a "failed" tag on Runs, and Status ("Searchers that failed", counted in the bar's red dot) since GitHub calls those runs a success.
- **opencode:** permissions built per call (`lib/opencodeConfig.js`) and passed as `OPENCODE_CONFIG_CONTENT`. Edit rules match the path as the model wrote it, so the output folder is allowed by absolute and repo-relative path (verified on opencode 1.18.30). `llama-local/` models queue on `flock /tmp/job-search-gpu.lock`, then `swap-model`. Permission keys are unverified (an unknown key is ignored silently).
- **agy:** `bin/agy-run.sh` writes a session-only settings file from `lib/agyPolicy.js`. Deny rules apply; write and shell limits do not. Deny targets must not be globs. `agy -p` may hang with no TTY: the script stops it once outputs are idle for `AGY_IDLE` (300 s).
- **claude runs are lean** (`run-model.sh`): `--effort medium`, `--setting-sources project` (no owner hooks/plugins), `--strict-mcp-config`, no CLAUDE.md or auto-memory, auto-compact at 140k (`CLAUDE_COMPACT_WINDOW`). Start context ~19k instead of ~58k. A `sonnet` searcher costs far less than Opus. Web runs may run `python3`, `curl` and read-only shell commands; `bin/jobs.py` (probe, board, page, workday) checks many boards in one call so searchers don't spend helper agents on fetches. Fetch helpers (`web-fetch` subagents) run on Haiku (`CLAUDE_SUBAGENT_MODEL`).
- **Context budget** (`lib/budget.js`): tokens = chars/4, limit 60% of `ctx`. `run-model.sh` refuses over budget (`refused.txt`).
- **Page pickers** (`web/src/components/ModelPicker.tsx`, `web/src/models.ts`) mirror the server's default cleaning and send `searchers`/`reviewer` only when they differ from the defaults.
- `bin/sync-models.js` (by hand) syncs `llama-local/` aliases from the owner's model config. Owner checklist: `docs/model-routing-owner-checklist.md`.

## The page

- **Stack:** React 19, TypeScript, Vite, `createHashRouter`, TanStack Query, Vitest + Testing Library. Base UI (`@base-ui/react`) for every widget; shared wrappers live in `web/src/components/ui.tsx` (`Fold`, `Choice`, `Tip`, `Button`, `Popup`, `Tabs`), one-off menus and cards may import Base UI directly. No native `<dialog>`, `<details>`, `<select>`, `window.confirm` or `title=` tooltips.
- **Data:** `/api/companies` and `/api/postings` page JSON Lines (sent as `text/plain` so Cloudflare compresses them) (`?after=`, `x-next-after`); a failed page fails the load. Refetches ask `?since=` (delta reads); an action's reply carries the rows it `written`, patched into the cache. Hooks in `web/src/data.ts`.
- **Routes:** `#/new` (default), `/jobs`, `/jobs/:id`, `/applications`, `/companies`, `/companies/:key`, `/passed`, `/directed`, `/searches`, `/runs`, `/runs/:run`, `/status`, `/kits`, `/kits/:name`, `/master`, `/activity` (every company's `events`, newest first; Mine/Runs/All from `by`, or the text for older events), `/settings` (tabs Reasons, Job titles, Profile; title matching shared with the sweep through `lib/titleWords.js`).
- **Sidebar** (`AppBar.tsx`): brand, Search (a popup: `/`, Ctrl/⌘-K; Companies, Jobs and Go to), then the nav in three groups: Triage (New, Jobs, Applications, Kits), Research (Companies, Passed, Directed, Ask), Setup (Searches, Runs, Status, Activity, Master resume, Settings, Models…). Status shows a dot and count for running or failed runs (`web/src/status.ts`); visiting Status marks failures seen. Below 900px the sidebar is a slim top bar (brand, search), with a bottom bar (New, Jobs, Applications, More); More opens the whole nav and Usage as a sheet (`TabBar`). Fixed and bottom-sticky things offset by `--tabbar-h`.
- **Phones** (600px and under): a list table with class `cards` shows each row as a block, first cell (and `c-pay`) on top, the rest under it labelled from `data-label` (`useTable().cells` adds it); tables meant for comparing side by side keep scrolling. A job or company page (`detail-card`) drops its panel, puts the title first and pins its buttons above the bottom bar. Controls are 38px tall.
- **Usage** (`UsageStrip.tsx`, at the foot of the sidebar, a meter per plan): % left on each plan the enabled models use (`plansOf` in `lib/usage.js`: Claude, Codex, Gemini, GLM via `zai-coding-plan/`), from `/api/usage`. `usage.yml` runs `bin/usage.js` every 15 min with no model: `claude -p "/usage"`, the newest Codex session log's `rate_limits`, `agy usage`, and Z.ai's quota endpoint (undocumented) with opencode's saved key. A plan it can't read keeps its last row and fails the run. Under 40% left is amber, with the reset time. Successful usage runs never show on Status (`QUIET` in `ghRuns.js`).
- **Usage by task** (`#/usage`, `UsagePage.tsx`, "By task" in the strip): each plan's tasks over 30 days, share by Claude's cost or Codex's tokens (`byTask` in `lib/modelUsage.js`, `/api/model-runs`). `run-model.sh` runs `bin/log-usage.js` after every model run (claude runs with `--output-format json`; codex's "tokens used" line; opencode and agy log time only) into `~/.cache/job-search-usage.jsonl` (`JOB_SEARCH_USAGE_LOG`); `usage.yml` moves the lines to D1. A model can write that file, so `cleanRow` checks every field.
- **Job pane** (`JobPanel`): a pinned top line (company, tags, buttons) over the `Scorecard` (pay against the floor, fit, merged checks); open applications show `StageControls` there. Then tabs Job, Company, Ask, History.
- **Applications:** a strip counting each stage (Applied, Screening, Interviewing, Offer from `stage`) and Closed (a button that lists closed applications below), then Needs you (`needsFollowUp` in `web/src/pipeline.ts`, oldest first, amber "Follow up?" and a primary Draft follow-up) and Waiting on them. Rows set stage (`setStage`) and next step (`setNextStep`).
- **Pay floor:** `payRange`/`belowFloor` (`web/src/format.ts`) compare against `payFloor` from `data/profile.json` (`useFloor()` in `web/src/data.ts`; null when unset) and compare only yearly US dollars; hourly/monthly units next to the range, other currencies and estimates stay text, never amber.
- **Watch:** a company flag (`setFlag`) also watches it: the sweep covers its board even with an active application, and every role first seen since `flag.at` (not sweep-filtered, no job state) shows under Flagged in New, judged or not (`isWatched`).
- **New** (`lib/newQueue.js`): tune proposals (`TuneBox`) over a segmented control with one tab per non-empty group (Flagged, Applying, Leads in fit buckets, Recovered, Updated, Not reviewed, Taken down, Proposals, Saved). The picked item (`?item=`) says which tab is open, else `?tab=`, else the first. Only an owner action moves an item out; the pick then moves to the next row and takes focus. A row is the job title, then company and pay, then what the company does. List and pane sit side by side from 1200px, one at a time below. Keys on wide screens: J/K or arrows move, A/V/S/O press the pane's button marked `data-key` (Apply, Save, Skip, Posting), Enter goes to the pane. Tabs and fit buckets show their unread count; Unread only (`new-unread-only` in localStorage), on Leads only, hides read rows, keeping rows opened under it until the page is left.
- **Updated:** when a search finish changes a saved job's pay amounts, fit or verdict (`jobChanges` in `lib/postings.js`; reworded pay doesn't count), the posting gets `update: { run, what, why }` (`why`: the run's first model note and its points against, `runWhy`), unseen changes adding up. New's row and the job page show the why; the job page links the run. New lists it (`isUpdated`) until `markSeen` with `update` sets the job entry's `seenUpdate` to that run (Mark seen on the job, or Mark all seen). Rescore fit moves don't count.
- **Skip / Save** (`Decide.tsx`): opens the same dialog as Rule out (`ActionModal`): a reason chip sends at once, or type an optional why and confirm. Job entries keep every reason in `reasons: [{ state, reason, at }]`. The toast's Undo (`undoJob`) restores what the company's `lastDecision` holds: one slot, so only its newest Skip or Save can be undone.
- **Passed:** model passes (counted in the nav) and a Filtered chip for sweep-filter passes (not counted).
- **Actions:** one endpoint, `POST /api/action` (`functions/lib/handlers.js`). The `ACTIONS` registry (`web/src/actions.ts`) drives `ActionModal`, `OpenAction` and `Actions ▾`. Confirm before: Rule out, a stance change or second application with an active application, Delete application, Merge companies.
- **Working status:** `useActiveRuns` matches workflow `run-name` titles (`ask <company>`, `job <company> | <role>`, `kit ...`, `review ...`, `revise ...`, `piece ...`). Change a title and the page stops matching. The bar names the working model from job names: `search (<id>)`, `review (<id>)`, and `run (<ids>)` on every other workflow's model job.
- **Runs on Status come from a webhook** (`functions/lib/ghRuns.js`, table `gh_runs`): GitHub posts `workflow_run` and `workflow_job` events to `POST /api/github-hook`, the one path the middleware and a Cloudflare Access Bypass app let through without an Access token; the handler checks `x-hub-signature-256` against `GITHUB_WEBHOOK_SECRET`. `/api/status` and `/api/activity` then read only D1 (an empty table seeds once from GitHub). GitHub never retries a failed delivery (a 502 left a finished search "running" on 2026-12-17), so `/api/status` asks GitHub (`getRun`) about any running row with no event for 10 min and stores its real state; one GitHub can't answer drops off after 12 h. Without the secret they poll GitHub through a 30 s shared cache (`functions/lib/ghCache.js`); `/api/token` is cached 10 min. One-time setup: `bin/setup-webhook.sh https://<domain>`. The page token shares the owner's 5,000-an-hour GitHub limit with their `gh` CLI.
- **Times** are shown in the browser's zone (`web/src/format.ts`). Page tests pin `TZ` to America/New_York.
- **Safety:** model text renders as text nodes; `safeHref` allows only http(s) and same-site; `RichText` renders only links and bold.
- Every row tied to a position shows its posting link (`PostingLink`; New's rows have it in the pane). Company-wide actions confirm first; a single role is skipped with "Skip this role". A re-render must not lose scroll or typed text.
- **Recovery** (`RecoveryProgress.tsx`) shows on Status only while a recovery is under way or paused (and on Status when its progress fails to load); it is started from Searches.
- **Look:** graphite (a very dark page, neutral greys, dark only; long text sits on the page color, grey fills are for small boxes), one job per hue: violet for the main button and focus ring, green for a good signal and as the app's own color (headings, the selected tab and row, unread dots; the owner finds all-grey too plain), amber for needs a look, red for failure or what can't be taken back. Each menu section has a color for its label, open page and count (no colored bar down the left of an item: the owner reads it as a stock AI look): Triage green, Research blue, Setup pink, used nowhere else. Links are an underline (tokens at the top of `web/src/style.css`). Headings and big figures in IBM Plex Sans Condensed (`--font-head`), the rest in Plex Sans. Status is a dot and a word (`Tag` tones), scores are pips (`Score`), list rows carry no buttons. Companies and Jobs filters are chips added from + Filter (`CompanyFilters.tsx`).
- **Design:** use the frontend-design and design-taste-frontend skills before any new page layout or a visual change you choose yourself, not before CSS tweaks the owner specifies.
- **Backend secrets** (Cloudflare, never in the repo): `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`, `GITHUB_REPO`, `GITHUB_TOKEN`, `OWNER_EMAIL`, and optional `GITHUB_WEBHOOK_SECRET`.

## Commands

```bash
pnpm install
pnpm test          # node --test test/ (pipeline, store, backend) and vitest run (page)
pnpm run build     # tsc -p web && vite build
pnpm run deploy    # vite build, wrangler pages deploy dist
pnpm sync          # owner repo: pull origin + upstream, test, push, deploy (bin/sync.sh)
npx tsc -p web
pnpm run preview   # dist/ on localhost:8099 with repo files behind /api/* (writes discarded)
node dev/shot.mjs '#/new' out.png [width] [height]   # screenshot + console errors
pkill -f 'node dev/preview-serve[r].mjs'
npx wrangler d1 execute job-search --remote --json --command "select ..."   # read live D1 (json_extract works)
ruby -ryaml -e 'YAML.load_file(".github/workflows/x.yml")'   # validate workflow YAML
sudo ~/actions-runner/svc.sh status|start|stop   # each runner folder has its own svc.sh
```

- Live D1 queries: by key or single-table only. Analysis (joins, `exists` per row, cross-table counts) runs on `data/*.jsonl` after `git pull`, or after a fresh `node bin/export-data.js .` (~2,600 reads). One join across companies × postings costs ~1M reads, a fifth of the free daily limit.
- Node 26, ESM. Pipeline and backend have zero npm dependencies. Plain JS (4-space indent) in `lib/`, `bin/`, `functions/`; TypeScript only in `web/`.
- Backend tests use `test/sqliteD1.js` as the D1 stand-in. The `playwright` import resolves only under `dev/`.
- The preview's data rarely covers a new state: a throwaway `dev/tmp-*.mjs` uses Playwright `page.route('**/api/postings*', …)` to inject fixture rows, then screenshots. Delete it after.
- Hover, tab clicks, scrolled states and run cards need the same throwaway script (`locator.hover()`, `getByRole('tab').click()`, `page.route('**/api/status*', …)` for running runs).
- Page-test quirks: Base UI popups mount late (`await findByRole`), a closing menu blocks a second `userEvent.click` (use `fireEvent.click`), toasts have `role="dialog"`.
- Dependency versions: newest release at least two weeks old.
- Privacy: the owner's email never goes in code or to outside services. Secrets only through `gh secret set` or `wrangler pages secret put` in the owner's terminal; variables through `gh api -X POST repos/<repo>/actions/variables -f name=… -f value=…` (old gh has no `gh variable`).

## Gotchas that have bitten before

- **YAML plain scalars with `: `** break a workflow (dispatch then returns 422). Use `run: |`.
- **Files pass between a run's jobs through R2, never GitHub artifacts** (`bin/run-files.js`): GitHub's small storage quota is billed by the hour, so one full month blocked every upload until the next. Variables `R2_BUCKET` and `R2_ACCESS_KEY_ID`, secret `R2_SECRET_ACCESS_KEY`; keys are `<run id>/<name>.tgz`, deleted by a 1-day bucket rule, so a retry works for about a day. Jobs that run a model get one-file links (`links`, `ctx_link`, `out_link` outputs), never the key. The key id is a variable because GitHub drops a job output that contains a secret. `unpack` refuses links and special files.
- **`claude -p`:** prompt on stdin (`--add-dir` swallows a trailing argument); run from the repo directory. `codex --search` goes before `exec`.
- **`run-model.sh`** judges success from the last 15 log lines only ("401(k)" once read as an auth failure).
- **Persist-credentials is off** on checkouts; pushes pass the token explicitly.
- **A D1 batch aborts whole.** Don't split one logical change across batches.
- **The stale guard depends on SQLite's CHECK message** (`CHECK constraint failed: ok`). Re-test the stale path after any D1 change.
- **`base.jsonl` goes only to the token jobs**, not to a model job's links. A finish without it writes no company field.
- **The daily export overwrites `data/*.jsonl`,** even when D1 returns nothing.
- **Browser caching:** `web/public/_headers` sets `no-cache` on HTML, long cache only on hashed assets.
- **Query cache** (IndexedDB, `main.tsx`) lives 7 days and survives deploys. Bump `CACHE_VERSION` only when cached data changes shape: dropping it costs every device a full ~10 MB reload.
- **The sidebar is `white-space: nowrap`** (`.side`), and `StatusBar` cards render inside it: anything there that should wrap sets `white-space: normal`.
- **`style.css` reuses short class names** (`.running`, `.dot`, `.status`): give a new element a prefixed class (`bar-dot-running`), not a second generic one.
- **Names differing by a suffix** (Acme / Acme PBC, Acme / Acme Software) don't match by script; use Merge companies. Only legal forms (Inc, LLC, Ltd, Co, Corp) are dropped from keys: Software, Technologies and Health were dropped until 2026-12-14 and merged Acme Software into Acme Technologies. A possible-duplicate check (prefix match) was removed 2026-12-10: it flagged only different companies.
- **`SUFFIXES` in `lib/keys.js` builds company row keys,** and page actions look rows up by `companyKey(name)`. Changing the list re-keys existing companies: it needs a re-key of companies and their postings in the same change. `bin/rekey-companies.js` (dry run, then `--apply --repo <owner repo>`) does it: companies, postings, job states, history, seen marks, and the `kits`, `kit_files`, `followups`, `ask_threads` and `ask_messages` rows, after checking every new key is free.
- **Test files define helpers between tests.** Deleting a test block can take a helper with it. Grep for the helper after removing tests.
- **Prompt injection:** model CLIs read untrusted pages on the owner's machine and logins.

## Known loose ends

- Deferred minors: `saveJob` with an active application sets Watching without a confirm; `getLines` has no repeated-cursor stop; `useAct` has no in-flight guard; `AskPanel` keys proposals by index; `finish-push.sh` parses `route.json` with an inline parser.
- JWT check has no `nbf` check, and an unknown `kid` doesn't refetch certs.
- Kits: `pandoc --sandbox` in `render-kit.sh` is not done. A failed kit started from the Kits page (no posting) shows only on Status.
- Local models and agy are unverified until the owner's checklist passes.
