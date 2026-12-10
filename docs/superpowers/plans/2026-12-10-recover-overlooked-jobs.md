# Recover overlooked jobs

## Approved behavior
Add Recover overlooked jobs to Searches as a maintenance action. Revisit model passes, filtered roles and unscored passed jobs under current rules. Inspect live postings using scripts, reassess plausible jobs in bounded model contexts, and put at most ten recovered roles per user-triggered session into New, tagged Recovered with a current write-up. Preserve owner skips, saved jobs, flags, applications, rule-outs and paused companies. Company-only discoveries stay out of New.

## Architecture and limits
- Dedicated recovery workflow with trusted prepare/finish jobs and a token-free model job. Follow the existing rescore workflow trust split.
- Ten model jobs per batch, total serialized context capped at 40,000 characters, each text field capped. Large or omitted text is labeled incomplete. Fresh official posting text, pay evidence and relevant stored culture/notes go into each batch. No free-form model browsing.
- Maximum thirty chained batches per trigger; stop at ten recovered roles, exhaustion, failure or no progress. New trigger resumes unchecked work under the current rule hash. Earlier model mistakes are eligible regardless of old fit, including fit 1 and old triage drops. Missing/blocked pages remain pending, with bounded automatic retry.
- No new D1 table. Each posting stores recovery metadata (rules/input fingerprint, state, reason, date/session and sanitized review). Existing immutable finished_runs records store prepare/finish progress snapshots. API reads latest progress by indexed recovery prefix; no polling joins/full-table scans.
- Counts: total = checked + inProgress + left. blocked is a subset of left; ready is checked potential recoveries waiting behind the session's shortlist limit. Expose checked/total, in progress, remaining, recovered, blocked, ready and whether continuation is needed. Label rule resets and incomplete runs honestly.
- Per-posting completion guards are checked again against fresh owner decisions before writes. A failed/partial model output cannot mark omitted jobs checked. Repeated workflow finish is idempotent. No owner-controlled field is overwritten.
- Model routing uses defaults.searches.recovery when set, otherwise the first normal searcher. Model runner context checks still apply.

## Interfaces for independent implementation
Backend lib/recovery.js exports prepareRecovery(db, dir, repoDir, {at, session, ghRun, deps}) returning {model,count,session,next,progress}, and finishRecovery(db, outputDir, contextDir, {at,model,ghRun}) returning {next,session,progress,error?}. Empty session starts a new user session; chained batches carry the returned session. Job metadata uses recovery.state ('rejected','blocked','candidate','recovered','closed'), recovery.rules, recovery.at, recovery.session, recovery.reason, recovery.review = {by,at,fit,verdict,note,checks,assessment,overview,questions}. Bound all model fields.

Progress snapshots are stored as finished_runs.result.recovery = {session,rules,phase,total,checked,inProgress,left,recovered,rejected,blocked,ready,batch,updatedAt,ghRun,message?}. Phase is reviewing, continuing, complete, paused or failed. Result also carries existing ghRun and summary for Status. Prefix run key recovery:<batch at>:<batch ghRun>:0-prepare / :1-finish ensures finish sorts after prepare. Writes go through writeRows; use stale guards/retry.

## Tasks
- [x] Backend selection, rule hashing, script checks, bounded preparation, guarded/idempotent finish, progress, and regression tests.
- [x] Recovery prepare/finish CLIs, bounded sanitized model prompt, isolated three-job workflow, next-batch control and safety tests.
- [x] Authenticated progress endpoint, trigger, grouped Searches menu, visible progress in Status and New, Recovered badges and current write-up rendering, and UI/API tests.
- [x] Full tests/build, desktop/mobile browser verification, fresh review and fixes, privacy scan, separate engine/private installation push and deployment.

## Verification focus
Owner decisions changed while a batch runs; duplicate roles; partial/blocked pages; untrusted output with missing/unknown ids; omitted jobs; repeated finish; rule changes; an old fit-1 rejection becoming a recovery; failed/cancelled batches; shortlist overflow; contexts exceeding the cap; reliable progress on a completed or interrupted session.

## Verification and review
- Full suite: 743 Node tests and 337 UI tests pass; TypeScript, production build and workflow YAML validation pass.
- Chromium synthetic fixtures verify desktop/mobile trigger, grouped menu, current recovered assessment, badges and visible progress. No private owner data was served.
- Fresh review findings addressed: real fetch/DNS wiring; failed continuation snapshots and cancellation reconciliation; bounded compatible output; prior-rejection evidence; fresh source hashes for deferred candidates.
- Additional regressions cover source footer requirements, original vs fresh pay/verdict, blocked-job starvation, count invariants and stable resume across routine board updates.
- Model runners currently supported for no-web recovery: Claude and Codex. Unsupported configured runners fail before an active batch snapshot is written.
