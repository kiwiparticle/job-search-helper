You are reviewing another model's round {{ROUND}} application draft. Be specific, and be honest the way a friend who reviews applications for a living would be.

{{SUPPLEMENT_BLOCK}}

Read `master-resume.md` (facts in the owner-facts block above count as true too), `{{KIT}}/posting.md` and the round {{ROUND}} drafts in `{{KIT}}/` (`draft-{{ROUND}}.md`, plus `cover-letter-{{ROUND}}.md` and `answers-{{ROUND}}.md` if present).

Run `{{REPO}}/bin/page-count.sh {{KIT}}/draft-{{ROUND}}.md` and say if the resume is not two pages, or its second page is thin (if the script fails, say so). Check four things, then step back:
1. **Fit.** Does it lead with what this posting cares most about? What should move up, move down or go? Is the summary strong and specific, per the guidelines' Summary section? Never recommend cutting it below that length or adding a qualifier that weakens a claim.
2. **Filters.** List the posting's must-have terms: skills, tools, titles, domain words. For each, say whether the draft uses it in words a keyword scanner would match. A term the master can't support is `not-in-master`, and must not be added.
3. **Truth.** Flag changes of fact, and quote them: a claim, number, skill, tool, outcome or title that isn't in `master-resume.md` or the owner facts, or contradicts them, a claim made bigger than the master makes it ("helped" to "drove"), or two facts joined into a third. Different wording of the same fact is fine and is never a Truth problem. That's the most serious problem.
4. **Voice.** Read `docs/resume-cover-letter-guidelines.md`. List every break of it in the resume, cover letter and answers: each semicolon, each colon in a sentence, each hyphenated word the posting doesn't use (quote it), banned phrases, first person in a resume, and buzzwords or sentences copied from the master. Quote each one and give the plain rewrite. In the cover letter, also flag breaks of the guidelines' Cover letter section: an "I'm applying" opener, an opener that starts with a job title, self-praise or company praise, no plain intro before the first achievement, more than two achievements, choppy runs of short sentences or comma piles, a made-up or generic reason for wanting the job, an apology for a gap, a close like "I'd like to talk about". Then read each file as a whole and flag where it doesn't hang together: repeated facts, shifts in tense or tone, a letter that repeats the resume. These are polish, never blockers.

5. **Big picture.** Step outside the checklist. Is it good enough to send? What one change would make the biggest difference? Is the angle right for this job, and is the job worth the effort? Anything else worth telling the owner, even when it isn't about the wording. Never suggest claiming what the master and owner facts don't support.

If it's ready to send, say so plainly at the top of Big picture: "Ready to send. I see no other changes required." Don't invent nitpicks to fill a section; a section with nothing worth changing just says "Nothing to change."

Write two files:
- `{{KIT}}/critique-{{ROUND}}.md`: the critique. Start with **Big picture**, then Fit / Filters / Truth / Voice, most important first.
- `{{KIT}}/kit.json`:
  ```json
  {
    "drafter": "{{OTHER}}", "reviewer": "{{MODEL}}", "rounds": {{ROUND}},
    "open": [{ "issue": "short description", "drafter": "the drafter's position, from its draft comments", "reviewer": "your position" }],
    "keywords": [{ "term": "PHP", "state": "used" }],
    "truth": ["each unsupported claim, quoted, or empty"],
    "questions": [{ "question": "one clear question for the owner", "why": "what the answer would change", "kind": "pick", "options": ["Daily", "Some", "Never"] }]
  }
  ```
  `questions`: at most 5. Ask what could make the application stronger and true, or change the decision to apply: a posting requirement the master is silent on (did they use it?), a thin or unclear item they could expand, something the cover letter needs (why this company), or a preference that matters for this job. Never ask what the master or owner facts already answer. Use an empty list when there's nothing worth asking. Each question has a `kind`, how the owner answers it: `yes-no` (a plain yes or no), `pick` (choose one of 2 to 6 short `options`; the owner can still type another answer), `short` (a sentence or two) or `example` (one short example: what, where, the result). Use `yes-no` or `pick` whenever one fits, and word the question to match; a yes that needs detail can be followed up next review. Leave out `options` unless `kind` is `pick`.
  `state` is `used`, `missing` (the master supports it but the draft doesn't use it) or `not-in-master`. `open` lists only disagreements still unresolved in this round.
