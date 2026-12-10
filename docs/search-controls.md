# Search controls and coverage

Settings → Searches edits `data/search.json`. The defaults are 20 queries and 20 screened candidates per searcher, three source ecosystems per culture run, and one industry per vertical run. Missing settings use those defaults. The scheduled board sweep and monitoring cadence are unchanged.

Preparation assigns specific discovery work and divides the query budget across it. Searchers report progress in `coverage.json`; reports display completed, partial and unfinished assignments plus a continuation. Interrupted or incomplete assignments remain due. Completion and usage are model-reported, not a physical tool-call limit. A source visit is not a claim to have searched the whole internet.

Profile settings supply base salary, location, exclusions, fit and pay tie-breaks to a shared decision-rules section in search, triage, review and re-scoring. Owner instructions retain the nuanced culture and work preferences. Company-only discoveries stay in company records and run reports, outside New. An owner decision always wins.

Passed → Worth another look highlights borderline passes without changing any verdict or owner decision. Passed → Intake records shows the latest five scripted sweeps, with source failures and partial checks separated from empty successful checks. A bounded sample (up to 200 rejected listings per sweep) explains pre-storage rejection decisions. Counts cover the full sweep; older sweeps and records beyond the sample are outside that view. Records start with the first updated sweep and do not reconstruct past drops.

Companies → Needs board check shows missing board links and checks still due under the existing monitoring rules. Verified and model-reported evidence stay distinct; Dormant companies keep monthly sweeps.

No new database table is required. Intake records live in `finished_runs.result.intake`; discovery assignments and coverage live in run context/report JSON. `/api/intake` is protected by the same middleware as the other APIs and reads a bounded single-table range.
