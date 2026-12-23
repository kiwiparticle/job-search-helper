# Search controls and coverage

Settings → Searches edits `data/search.json`. The defaults are 20 queries and 20 screened candidates per searcher, three source ecosystems per culture run, and one industry per vertical run. Missing settings use those defaults. The scheduled board sweep and monitoring cadence are unchanged.

Preparation assigns specific discovery work and divides the query budget across it. Searchers report progress in `coverage.json`; reports display completed, partial and unfinished assignments plus a continuation. Interrupted or incomplete assignments remain due. Every model's leftover note reaches the next run of that assignment, even when another model completed it; completion still decides which assignment is due. Completion and usage are model-reported, not a physical tool-call limit. A source visit is not a claim to have searched the whole internet.

Profile settings supply base salary, location, exclusions, fit and pay tie-breaks to a shared decision-rules section in search, triage, review and re-scoring. Owner instructions retain the nuanced culture and work preferences. Company-only discoveries stay in company records and run reports, outside New. An owner decision always wins.

Passed → Worth another look highlights borderline passes without changing any verdict or owner decision. Passed → Intake records shows the latest five scripted sweeps, with source failures and partial checks separated from empty successful checks. A bounded sample (up to 200 rejected listings per sweep) explains pre-storage rejection decisions. Counts cover the full sweep; older sweeps and records beyond the sample are outside that view. Records start with the first updated sweep and do not reconstruct past drops.

Companies → Needs board check shows missing board links and checks still due under the existing monitoring rules. Verified and model-reported evidence stay distinct; Dormant companies keep monthly sweeps.

No new database table is required. Intake records live in `finished_runs.result.intake`; discovery assignments and coverage live in run context/report JSON. `/api/intake` is protected by the same middleware as the other APIs and reads a bounded single-table range.

## Recover overlooked jobs

Searches → Review and recover → Recover overlooked jobs revisits old model passes, filtered roles, triage drops and unscored passed roles. It does not discover new employers. Scripts check official postings and preserve unknown/blocked cases. A fresh agent assesses at most ten jobs per batch, with a serialized input context capped at 50,000 characters. A role comes back only when its Location check confirms US remote and its Pay check has no concern; an unconfirmed location stays blocked, an office or hybrid requirement or low posted pay is rejected (`cleanRecovery`). Each trigger stops after ten recovered roles or thirty batches; another trigger resumes unchecked work under the current rules. Previously blocked checks get a retry after untouched jobs. Owner skips, saved/applying jobs, flags, applications, rule-outs and paused companies are protected.

New and Status show checked/total, in progress, left, recovered this run, blocked and ready for later. Recovered roles are tagged in New and carry their current assessment instead of the old rejection. Extra candidates stay ready behind the ten-role shortlist. Deferred candidates are checked against fresh official evidence before publication. Rules and meaningful evidence changes invalidate cached decisions; routine board timestamps do not.

Only recovery candidates receive full assessments with nine checks, pros/cons, overview and questions. Passed results keep the failed rule and evidence; unknown results keep the missing information. Both retain the compact fit and verdict. This reduces generated text without changing the review rules.

Recovery runs only when started by the owner. Successful batches chain with a saved session, while a failed model, missing output, failed next-batch launch, exhausted budget or lack of progress leaves a resumable state. Progress polls one indexed finished-run record, with a webhook lookup or GitHub fallback for interrupted batches. There is no new database table. Current no-web model assessment supports Claude and Codex runners; unsupported configured runners fail before recording an active batch. Model contexts identify truncated evidence as incomplete.
