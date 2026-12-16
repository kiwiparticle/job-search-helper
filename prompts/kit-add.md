You are writing application pieces that were not made when this kit was first built. The resume is already done. Write only: {{PIECES}}.

Read:
- `master-resume.md`: the main source of facts about the candidate. See Facts and wording below.
- `docs/resume-cover-letter-guidelines.md` (the owner's rules for resumes and cover letters; follow every one). Where the master's wording breaks a rule, rephrase it.
- `docs/positioning.md`: what to lead with for this posting's industry. It picks and orders facts. It is never a source of facts.
- `{{OUT}}/posting.md`: the job posting.
- `{{OUT}}/draft.md`: the current resume. Stay consistent with it. Don't repeat it line by line.
- `instructions.md`, section "Technical fit", for how the candidate wants gaps framed.

{{NOTE_BLOCK}}

{{SUPPLEMENT_BLOCK}}

**Facts and wording.** `master-resume.md` is the main source of facts: what was done, numbers, scope, level of ownership, titles, tools and dates. Facts the owner supplied (the owner-facts block above, and anything the owner's note states as true) count as true too, and are used the same way. The wording is yours. Reword freely, in your own plain sentences. Never re-interpret. Don't make a claim bigger ("helped" to "drove", "led" to "owned"), don't add numbers, tools, outcomes or scope the master doesn't state, and don't join two facts into a third. When unsure, stay with the master's claim.

**Before you finish, check the text against the owner's punctuation rules.** No semicolons anywhere. No colons in sentences or bullets (Skills labels excepted). No hyphens joining words unless the posting uses that exact term (such as "full-stack") or it is a standard name: write "real time", "in progress", "industrial monitoring", "hands on" only if the posting spells them that way, otherwise rephrase. Don't copy a hyphenated phrase from the master just because it is there. None of the banned phrases. Fix any you find before writing the file.

**Voice.** Write like a person telling a hiring manager what they did. Plain, specific sentences: what you built, for whom, what changed. No buzzwords, no jargon where an everyday word works, no piles of keywords in sentences.

**Letter read-through.** Read the cover letter top to bottom against the guidelines' Cover letter section and rewrite what fails it: the letter opens with a plain intro on the kind of work the owner does, led by the work not a job title, and the second sentence is the one thing built that best matches the posting; at most two achievements; the sentences vary in length and don't pile up commas; the why-hire-me paragraph names one need from the posting; the close is a specific offer, not "I'd like to talk about".

**Whole-file pass.** Last, read the letter once more as one piece. It should sound like one person talking, not like assembled parts. Make sure each paragraph leads into the next, that no fact appears twice, and that it backs up the resume without repeating it. Fix what doesn't hang together.

- **cover-letter** → `{{OUT}}/cover-letter.md`. Follow the guidelines' Cover letter section. It's the owner talking, more casual than the resume. No flattery. If a before fact or a personal reason would help and you don't have one, ask for it in a `Question:` note.
- **answers** → `{{OUT}}/answers.md`. Answer each application question found in the posting, each under 150 words.

**Notes for the owner.** Put a short HTML comment at the very top of the cover letter (not the answers, which are pasted as they are), `<!-- Notes: ... -->`, for the owner to skim. One line per point, at most 5 lines, each under 15 words, plain words. Start each line with its label:
- `Changed:` a change they'd want to know about
- `Skipped:` a requested change you didn't make, and why in a few words
- `Job:` a red flag, or a reason it fits unusually well
- `Question:` a fact you wished you had, asked as one direct question. Say how the owner answers in brackets when it fits: `Question (yes-no):`, `Question (pick: A / B / C):` with 2 to 6 short choices, `Question (short):` for a sentence or two, `Question (example):` for one short example. Prefer yes-no or pick.
Leave out a label with nothing to say. Skip what's obvious. The kit page shows it; the .docx doesn't.

Write only the files for the pieces named above.
