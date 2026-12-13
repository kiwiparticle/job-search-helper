# Company vertical: set it everywhere, backfill, filter on it

Status: built 2026-12-12. Sonnet (the search default) sorts; daily schedule plus Run now.

**Changed while building:** no search-prompt or fill change. The daily classify run catches every new company whatever added it, so one path sets verticals instead of three. Vertical runs still fill an empty company's vertical with the run's assigned vertical, as before.

## Problem

`company.vertical` is set on 2% of companies (57 of 2,812). Only vertical runs set it, and only with the vertical the run was assigned (`mergeCandidates` drops any other). It means "which vertical search found this", not "what this company does". Daily, culture, tracked, fill, the sweep and feeds never set it. So a Vertical filter on Companies and Jobs would show almost nothing.

## Decisions

1. **One field, new meaning.** `vertical` stays the field name. It now means what the company does: one `name` from `data/verticals.json`, or `Other`. No second field, no migration: the 57 existing values are already vertical names and stay.
2. **A value that isn't a current name counts as empty.** Renaming or removing a vertical in `data/verticals.json` makes those companies empty again, and the next classify run sorts them. No rename step. `isVertical(value, verticals)` in `lib/companies.js` is the one test, used by the page, prepare and finish.
3. **One vertical per company.** The best match. Mixed companies pick their main business.
4. **It's a label, not a judgement.** Classify may write it on protected companies (Ruled out, active application), unlike other company fields. It never changes stance or anything else.
5. **The owner can override.** The company page's Vertical line becomes a `Choice` (`setVertical` action, owner-set). An owner-set vertical sets `verticalBy: 'owner'`, and no run changes it again.

## Going forward: every model that writes a company picks one

- **Search runs (all workflows):** context gets `verticals` (the names). `prompts/search.md`: every candidate carries `vertical`, a name from that list or `Other`. `mergeCandidates` validates against the full list, not just the run's assigned ones. `lib/postings.js` already fills an empty company `vertical` from a lead.
- **Vertical runs' "which vertical found it"** is lost as a company field. It stays on the lead and in the run's coverage, which is where the search memory reads it.
- **Fill:** `prompts/fill.md` adds `vertical` with the same list. `vertical` joins `FACT_FIELDS` (fill only writes empty fields).
- **Sweep, feeds, Add company:** no model, so they leave it empty. The next classify run picks them up.

## Backfill and catch-up: `classify.yml`

Shaped like Re-check all (`rescore.yml` scope `wide`):

- **prepare** (token, `bin/classify-prepare.js`, `lib/classify.js`): companies whose `vertical` is not a current name and not owner-set. Each sent as `{ key, name, domain, facts }`, `facts` cut to 400 chars. 300 a batch (~35k tokens). None left: the model never runs.
- **model** (no token, `NO_WEB=1`): `prompts/classify.md` writes `classify.json`: `[{ key, vertical }]`. Stored text only. Thin text → `Other`.
- **finish** (token, `bin/classify-finish.js`): writes `vertical` on each company still empty, versioned, once per run (`classify:<at>` in `finished_runs`), re-read at finish with one retry on 409. An unknown vertical name or key is dropped. No company event (it's noise at 2,800 rows).
- **Chain:** finish prints `next=1` when companies are left and the batch wrote any; the workflow dispatches itself, 15 batches at most (covers ~4,500).
- **Model:** `defaults.searches.classify`, else the search default. Sonnet is plenty; this is a lookup, not judgement.
- **Schedule:** daily in `data/schedule.json` (owner file; the owner adds the line). On a normal day it sees the handful of companies the sweep added and finishes in a minute.
- **Searches page:** one card, Run now.

## Page

- The filter row (`CompanyFilters.tsx`) gets **Vertical**: Any, each vertical by its short label (the text before ` (`), Other, Unknown. Grouped Core, Top, Preferred in that order.
- Company page: the Vertical line becomes the `Choice` from decision 5.
- Job rows' company line: no change (too long).

## Cost

- Spec: done. Build: ~4 hours (classify workflow and libs ~2 h, prompt edits ~30 min, page ~1 h, tests throughout).
- Backfill: ~10 batches of 300 on Sonnet, ~10 minutes each, run once.

## Not doing

- A stability rating. Only 14% have stability text; the rest needs a web lookup per company.
- Several verticals per company.
- Re-classifying companies that already have a valid vertical when their text changes.

## Open for the owner

1. Is Sonnet the right default for classify, or the search default?
2. Daily schedule for catch-up, or only after sweeps (like triage)?
