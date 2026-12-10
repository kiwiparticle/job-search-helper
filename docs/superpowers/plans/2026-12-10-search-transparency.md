# Search reliability and visibility implementation plan

> **For agentic workers:** Use the approved scope from the job-search conversation. Implement independent slices with focused agents; the coordinator integrates and verifies the branch.

**Goal:** Broaden intake, account for rejected jobs and incomplete coverage, and give discovery bounded assignments without putting company-only discoveries in New.

**Architecture:** Extend the existing sweep, finished-run audit records, profile slots, run context and Passed/Settings pages. No new database table. Existing owner decisions and the trust split stay authoritative. Personal values live only in owner files.

**Tech Stack:** Node ESM, Cloudflare D1, React/TypeScript, existing node:test and Vitest suites.

**Spec:** The user approved these three slices: intake/rejection visibility; consistent rules; bounded, resumable search assignments and coverage controls.

## Global constraints
- Company-only discoveries stay out of New.
- No paid APIs, new dependencies, destructive migrations or changes to owner decisions.
- Engine changes belong in job-search-helper; personal rules belong in job-search.
- Source failure and partial coverage must never be presented as an empty successful check.
- Unknown facts do not constitute hard failures. Ambiguous titles reach assessment.

## Review focus
- Feed failures, empty success and truncated audit samples must be distinguished.
- Unusual software titles including Programmer/Analyst III must survive default title intake.
- Earlier owner skips and rule-outs must never be automatically reversed.
- Partial and failed discovery assignments remain due, including across interrupted runs.
- Old records and missing optional settings must remain readable.

## Task 1: Intake audit and conservative title intake
Files: lib/feeds.js, lib/titleWords.js, lib/boardSweep.js, bin/sweep.js and focused tests.
- [x] Add regression tests for unusual titles, failed/empty feeds and rejected-feed audit records.
- [x] Preserve bounded rejection records and per-source status/counts in finished_runs.result.intake; include honest failure/drop counts in the existing summary.
- [x] Keep actual rejected software/feed listings available for inspection without creating company or job rows for obvious noise.
- [x] Broaden software title matching while preserving clear non-software and owner exclusions.
- [x] Verify focused tests.

## Task 2: Bounded, resumable discovery assignments
Files: new lib/discovery.js, lib/run.js, lib/sources.js, prompts/search.md, focused tests and a generic search-settings contract.
- [x] Test assignment budgets, incomplete coverage retry, next steps and old-record compatibility.
- [x] Prepare bounded discovery assignments from existing workflow sources/domains, controlled by data/search.json defaults.
- [x] Collect sanitized assigned coverage/continuation via existing coverage.json; retain model-reported provenance; expose assignments and completion in report JSON/Markdown.
- [x] Prioritize unfinished assignments and stop using a partial visit as completed coverage.
- [x] Remove open-ended saturation instructions; explain query and candidate budgets and recording unfinished work.
- [x] Verify focused tests.

## Task 3: Shared decision rules, Passed visibility and controls
Files: lib/profile.js, prompts/{search,review,triage,rescore}.md, lib/settings.js, functions routing/handlers, web/src/{data,model}.ts, Passed/Settings/Companies/Run components and tests.
- [x] Build common decision precedence from profile slots; conservative triage keeps unclear titles and learnable gaps for assessment.
- [x] Add an Intake audit view in Passed and highlight borderline model passes without changing owner decisions or putting companies in New.
- [x] Expose search assignment budgets in Settings, plus observed search coverage and monitoring gaps in existing pages.
- [x] Update personal instructions to refer to structured pay/profile rules, remove conflicting skip/size/domain rules and preserve nuanced culture preferences.
- [x] Test API boundary, settings validation, rendering and backward compatibility.

## Integration and completion
- [x] Run focused tests first, then pnpm test and build/type checks.
- [x] Inspect changed pages in a real browser with fixtures and screenshots.
- [x] Have a fresh reviewer inspect the integrated diff; resolve substantive findings.
- [x] Commit engine and personal changes separately, push to the authorized repos and deploy the updated installed app after verification.

## Decisions and evidence
- Approved scope is recorded above; no extra approval cycle for routine implementation choices.
- Intake audit uses existing finished_runs result JSON, read by a bounded authenticated endpoint; samples are capped and labeled.
- Search limits are operational controls; they do not promise complete internet coverage or physically constrain every model tool invocation.

## Verification and review evidence
- Full suite: 701 Node tests and 334 UI tests pass; production build and TypeScript pass.
- Browser: desktop 1280px and mobile 390px fixtures verified Passed, intake records, Settings searches, company monitoring and discovery coverage without page errors.
- Fresh review: removed a hidden default title veto; partial board reads now preserve roles, receive fallback and never stamp verification. The partial API regression failed before the fix and passes afterward.
- Preview binding changed to loopback; browser checks used only synthetic data after automatic approval review rejected an all-interface preview with private owner data.
- Existing failed model outputs remain untrusted: an interrupted assignment stays due, but bookmarks produced only by a failed model are not promoted to trusted coverage.
