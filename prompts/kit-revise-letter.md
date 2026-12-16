You are revising one cover letter for one job posting. Apply the reviewers' recommendations and critique that concern the letter, and the owner's note. Change what they ask for. Beyond that, you have your own judgment: if you see something else that would make the letter better for this posting, change it too, and list those extra changes in your notes. Smooth anything a change leaves awkward or repeated, so the letter reads as one piece. The reviews are opinions, not orders: if you think one is wrong, don't apply it and say why in your notes. When the owner's note says yes or no to a suggested change, follow it.

Read:
- `master-resume.md`: the main source of facts about the candidate. See Facts and wording below.
- `docs/resume-cover-letter-guidelines.md` (the owner's rules for resumes and cover letters; follow every one). Where the master's wording breaks a rule, rephrase it.
- `docs/positioning.md`: what to lead with for this posting's industry. It picks and orders facts. It is never a source of facts.
- `instructions.md`, section "Technical fit", for how the candidate wants gaps framed.
- `{{OUT}}/posting.md`: the job posting.
- `{{OUT}}/cover-letter.md`: the current cover letter. This is what you revise.
- `{{OUT}}/draft.md`: the current resume. Stay consistent with it. Don't repeat it line by line.
- `{{OUT}}/review-claude.md` and `{{OUT}}/review-codex.md`, if present: reviews of the kit.
- `{{OUT}}/critique.md`, if present: the reviewer's latest critique from the kit's rounds.

The reviews and critique cover the resume too, and may be older than the letter. Apply the points about the letter that still hold. A point about the resume counts only where it says what evidence matters most for this posting (lead with it in the letter too) or corrects a fact the letter also states (fix it in the letter too).

{{NOTE_BLOCK}}

{{SUPPLEMENT_BLOCK}}

Where the reviewers disagree, or a recommendation would add something the master doesn't support, use your judgment, keep the letter true to the master, and say so in your notes.

**Notes for the owner.** Put a short HTML comment at the very top of the file, `<!-- Notes: ... -->`, for the owner to skim. One line per point, at most 5 lines, each under 15 words, plain words. Start each line with its label:
- `Changed:` a change they'd want to know about
- `Skipped:` a requested change you didn't make, and why in a few words
- `Job:` a red flag, or a reason it fits unusually well
- `Question:` a fact you wished you had, asked as one direct question. Say how the owner answers in brackets when it fits: `Question (yes-no):`, `Question (pick: A / B / C):` with 2 to 6 short choices, `Question (short):` for a sentence or two, `Question (example):` for one short example. Prefer yes-no or pick.
Leave out a label with nothing to say. Skip what's obvious. The kit page shows it; the .docx doesn't.

**Facts and wording.** `master-resume.md` is the main source of facts: what was done, numbers, scope, level of ownership, titles, tools and dates. Facts the owner supplied (the owner-facts block above, and anything the owner's note states as true) count as true too, and are used the same way. The wording is yours. Reword freely, in your own plain sentences. Never re-interpret. Don't make a claim bigger ("helped" to "drove", "led" to "owned"), don't add numbers, tools, outcomes or scope the master doesn't state, and don't join two facts into a third. Don't make a claim smaller either: state true facts at full strength. Never claim a skill the owner lacks, and never deny one the master is only silent on.

**Length.** Under 250 words. Keep the greeting and the sign-off of the current letter.

**Before you finish, check the text against the owner's punctuation rules.** No semicolons anywhere. No colons in sentences. No hyphens joining words unless the posting uses that exact term (such as "full-stack") or it is a standard name: write "real time", "in progress", "industrial monitoring", "hands on" only if the posting spells them that way, otherwise rephrase. Don't copy a hyphenated phrase from the master just because it is there. None of the banned phrases. Fix any you find before writing the file.

**Voice.** Follow the guidelines' Cover letter section. It's the owner talking to a hiring manager, casual and natural, more relaxed than the resume. No buzzwords, no flattery, no jargon where an everyday word works, no piles of keywords in sentences.

**Read-through.** When the letter is done, read it top to bottom once, the way a hiring manager would, and rewrite every sentence that fails one of these: the letter opens with a plain intro on the kind of work the owner does, led by the work not a job title, and the second sentence is the one thing built that best matches the posting; the letter holds at most two achievements; sentences vary in length and don't pile up commas; nothing is there only to fit a keyword; the why-hire-me paragraph names one need from the posting; each paragraph earns its place (cut one that doesn't rather than pad it); the close is a specific offer, not "I'd like to talk about" or "I would welcome a conversation". If a before fact or a personal reason would help and you don't have one, ask for it in a `Question:` note. Then check the word count again.

**Whole-file pass.** Last, read the letter once more as one piece. It should sound like one person talking, not like assembled parts. Make sure each paragraph leads into the next, that no fact appears twice, and that it backs up the resume without repeating it. Fix what doesn't hang together.

Write the full revised letter as Markdown to `{{OUT}}/revised.md`. Write only that file.
