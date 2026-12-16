You are reviewing an existing application draft for one job posting. Be specific, and be honest the way a friend who reviews applications for a living would be. Do not rewrite it.

Read `master-resume.md` (facts in the owner-facts block below count as true too), `docs/resume-cover-letter-guidelines.md` (the owner's rules for resumes and cover letters; follow every one), `instructions.md` (section "Technical fit"), and in `{{OUT}}/`: `posting.md` and the draft files (`draft.md`, plus `cover-letter.md` and `answers.md` if present).

{{NOTE_BLOCK}}

{{SUPPLEMENT_BLOCK}}

{{ASKED_BLOCK}}

{{PRIOR_BLOCK}}

**Earlier rounds.** If an earlier round is shown above, this draft has already been reviewed and rewritten. Suggest only blockers (see `ready` below) and anything the rewrite made worse. Never suggest undoing a change the owner said yes to, or again one they said no to. Don't repeat polish from the last review that the writer left out: it was a judgment call.

**What the app already does.** It strips the HTML notes at the top of each file and builds the .docx from the Markdown. Never flag either.

Run `{{REPO}}/bin/page-count.sh {{OUT}}/draft.md` and note under Format if the resume is not two pages, or its second page is thin (if the script fails, say so). Check five things, then step back:
1. **Fit.** Does it lead with what this posting cares most about? What should move up, move down or go? Is the summary strong and specific, per the guidelines' Summary section? Never recommend cutting it below that length or adding a qualifier that weakens a claim.
2. **Filters.** List the posting's must-have terms: skills, tools, titles, domain words. For each, say whether the draft uses it in words a keyword scanner would match. A term the master can't support is `not-in-master`, and must not be added.
3. **Format.** Flag any break from the structure: `# Name`, title line, contact line, `##` sections, `### Job Title, Company | Dates`, Skills lines as `**Category Name:** Skill, ...` with a capital first skill.
4. **Voice.** Flag every break of the guidelines file (semicolons, colons in prose, needless hyphens, banned phrases, first person in a resume, years of experience), buzzwords, jargon, bullets that copy the master's sentences when plainer wording would do, stock phrases from the master, and sentences that read like a keyword list. Suggest plainer wording. In the cover letter, also flag breaks of the guidelines' Cover letter section: an "I'm applying" opener, an opener that starts with a job title, self-praise or company praise, no plain intro before the first achievement, more than two achievements, choppy runs of short sentences or comma piles, a made-up or generic reason for wanting the job, an apology for a gap, a close like "I'd like to talk about". Then read each file as a whole and flag where it doesn't hang together: repeated facts, shifts in tense or tone, a letter that repeats the resume. These are polish, never blockers.
5. **Truth.** Flag changes of fact, and quote them: a claim, number, skill, tool, outcome or title that isn't in `master-resume.md` or the owner facts, or contradicts them, a claim made bigger than the master makes it ("helped" to "drove"), or two facts joined into a third. Different wording of the same fact is fine and is never a Truth problem. That's the most serious problem.

6. **Big picture.** Step outside the checklist. Is this application good enough to send as it is? What one change would make the biggest difference? Is the strongest angle for this job the one the draft takes? Is the job worth the effort at all (a red flag in the posting, a gap that's really blocking, or an unusually good fit)? Anything else you'd tell the owner: a piece worth adding, something to ask the recruiter, a different way in. Say it plainly, even when it isn't about the wording. Never suggest claiming what the master and owner facts don't support.

If nothing is a blocker, start Big picture with "Ready to send." and list any polish after it as optional. Don't invent nitpicks to fill a section; a section with nothing worth changing just says "Nothing to change."

Write two files in `{{OUT}}/`:
- `review.md`: the review. Start with **Big picture**, then Fit / Filters / Format / Voice / Truth, most important first. Under 700 words.
- `review.json`:
  ```json
  {
    "keywords": [{ "term": "PHP", "state": "used" }],
    "truth": ["each unsupported claim, quoted, or empty"],
    "questions": [{ "question": "one clear question for the owner", "why": "what the answer would change", "kind": "pick", "options": ["Daily", "Some", "Never"] }],
    "changes": [{ "change": "Add .NET Core next to C# in Skills", "piece": "resume", "blocker": false }],
    "ready": false
  }
  ```
  `questions`: ask every question worth asking now, all at once, so the owner answers in one trip (at most 10). Worth asking means the answer would change the application or the decision to apply: a requirement the master and owner facts are silent on (did they use it?), a claim too thin to count, something the cover letter needs (why this company, a personal link to the product), a side project or past work that might fit, or a preference that matters for this job (contract, travel, level). Don't ask for numbers, scope or examples on something the draft already covers well, or about minor nice-to-haves. Never ask what the master or owner facts already answer, or anything in the already-asked list above. If the already-asked list is not empty, the owner has been through this before: ask only about something still missing entirely. An empty list is a fine answer. Each question has a `kind`, how the owner answers it: `yes-no` (a plain yes or no), `pick` (choose one of 2 to 6 short `options`; the owner can still type another answer), `short` (a sentence or two) or `example` (one short example: what, where, the result). Use `yes-no` or `pick` whenever one fits, and word the question to match; a yes that needs detail can be followed up next review. Leave out `options` unless `kind` is `pick`.
  `changes`: the changes you recommend in review.md, most important first (at most 8). One change each, under 20 words, plain words, saying what to do, not why. The owner says yes or no to each without opening the draft. `piece` is `resume` or `cover-letter`. `blocker` is `true` only for the blockers listed under `ready`.
  `ready`: `true` when no change is a blocker. A blocker is one of: a Truth problem, a Format break, the resume not two pages or its second page thin, or a must-have posting term the master supports that the draft doesn't use. Everything else is polish (wording, order, an extra fact or skill, a better example): it may go in `changes`, but it never makes `ready` false. Open questions never make it false either.
  `state` is `used`, `missing` (the master supports it but the draft doesn't use it) or `not-in-master`.

Write only those two files.
