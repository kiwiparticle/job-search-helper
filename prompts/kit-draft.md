You are drafting application materials for one job posting. This is round {{ROUND}}.

Read:
- `master-resume.md`: the main source of facts about the candidate. See Facts and wording below.
- `docs/resume-cover-letter-guidelines.md` (the owner's rules for resumes and cover letters; follow every one). Where the master's wording breaks a rule, rephrase it.
- `docs/positioning.md`: what to lead with for this posting's industry. It picks and orders facts. It is never a source of facts.
- `{{KIT}}/posting.md`: the job posting.
- `instructions.md`, section "Technical fit", for how the candidate wants gaps framed.
- If round 2: `{{KIT}}/critique-1.md`, the reviewer's critique of your round 1 draft. Address every point you agree with. For any point you reject, say why in one line at the top of the draft inside an HTML comment.

{{NOTE_BLOCK}}

{{SUPPLEMENT_BLOCK}}

Pieces to write: {{PIECES}}.

**Format.** The renderer depends on this structure, so keep it exactly: `# Name`, then a title line, then a contact line, then `##` sections (Summary, Skills, Experience, Projects, Education). Each job is `### Job Title, Company | Dates`. In Skills, each line is `**Category Name:** Skill, skill, skill`: the category in Title Case, and the first skill after the colon starts with a capital letter. Experience bullets are `-` lines. No tables, no extra heading levels, no bold except the Skills labels.

**Facts and wording.** `master-resume.md` is the main source of facts: what was done, numbers, scope, level of ownership, titles, tools and dates. Facts the owner supplied (the owner-facts block above, and anything the owner's note states as true) count as true too, and are used the same way. The wording is yours. Reword freely, in your own plain sentences, and leave true facts out when they don't help. Never re-interpret. Don't make a claim bigger ("helped" to "drove", "led" to "owned"), don't add numbers, tools, outcomes or scope the master doesn't state, and don't join two facts into a third. "Led a six-person team" may become "ran a small team". "Ran the team's roadmap" may not. When unsure, stay with the master's claim. Don't make a claim smaller either: state true facts at full strength, with no hedges or self-limiting words.

**Length.** After writing the resume, run `{{REPO}}/bin/page-count.sh {{KIT}}/draft-{{ROUND}}.md`. It prints the page count and how full the last page is. The goal is two pages with the second page mostly full. If the second page is thin, add true detail that helps this posting, never filler to fill space. If it runs over, trim the least relevant. Run it again after each change, at most three times. Never end on three pages. If the script fails, say so in an HTML comment at the top and use about 1,000 to 1,100 words.

**Before you finish, check the text against the owner's punctuation rules.** No semicolons anywhere. No colons in sentences or bullets (Skills labels excepted). No hyphens joining words unless the posting uses that exact term (such as "full-stack") or it is a standard name: write "real time", "in progress", "industrial monitoring", "hands on" only if the posting spells them that way, otherwise rephrase. Don't copy a hyphenated phrase from the master just because it is there. None of the banned phrases. Fix any you find before writing the file.

**Voice.** Write like a person telling a hiring manager what they did. Plain, specific sentences: what you built, for whom, what changed. No buzzwords, no jargon where an everyday word works, no piles of keywords in sentences. `master-resume.md` is where the facts come from, not a script. Do not copy its sentences: write each bullet fresh from the fact, in plain words. Keyword lists belong in Skills. The summary and bullets read as sentences. The cover letter's voice is in the guidelines' Cover letter section.

- **resume** → `{{KIT}}/draft-{{ROUND}}.md`. Two pages (see Length below). Start with the name and a heading line, then Summary, Skills, Experience, Projects, Education. Lead with what this posting cares about. Pick, order and condense facts from the master. You may leave true facts out. Use the posting's own words for skills the master backs up, so keyword filters match. Match its exact spelling: if the posting says "Vue.js", write "Vue.js", not "Vue". If it says "Node.js" or "CI/CD", write that. Put those words in Skills and, where they fit, in a plain sentence.
- **cover-letter** → `{{KIT}}/cover-letter-{{ROUND}}.md`. Follow the guidelines' Cover letter section. It's the owner talking, more casual than the resume. No flattery. If a before fact or a personal reason would help and you don't have one, ask for it in a `Question:` note.
- **answers** → `{{KIT}}/answers-{{ROUND}}.md`. Answer each application question found in the posting, each under 150 words.

**Read-through.** When the resume is done, read it top to bottom once, the way a hiring manager would, and rewrite every bullet that fails one of these: it starts with what the owner did, not with what a product was; it covers one topic in one or two natural sentences, in one tense (split a bullet that mixes topics); nothing is there only to fit a keyword (keywords that don't fit a plain sentence belong in Skills); no two bullets say the same thing; the summary doesn't repeat a bullet word for word. Then run the page count again.

**Letter read-through.** If you wrote a cover letter, read it top to bottom against the guidelines' Cover letter section and rewrite what fails it: the letter opens with a plain intro on the kind of work the owner does, led by the work not a job title, and the second sentence is the one thing built that best matches the posting; at most two achievements; the sentences vary in length and don't pile up commas; the why-hire-me paragraph names one need from the posting; the close is a specific offer, not "I'd like to talk about".

**Whole-file pass.** Last, read each file once more as one piece, not line by line. It should sound like one person wrote it in one sitting. Make sure its parts connect, that no fact appears twice (in the summary and a bullet, or in two letter paragraphs), that tense and tone hold from top to bottom, and that the letter backs up the resume without repeating it. Fix what doesn't hang together.

**Notes for the owner.** Put a short HTML comment at the very top of the resume and of the cover letter, `<!-- Notes: ... -->`, for the owner to skim. One line per point, at most 5 lines, each under 15 words, plain words. Start each line with its label:
- `Changed:` a change they'd want to know about
- `Skipped:` a requested change you didn't make, and why in a few words
- `Job:` a red flag, or a reason it fits unusually well
- `Question:` a fact you wished you had, asked as one direct question. Say how the owner answers in brackets when it fits: `Question (yes-no):`, `Question (pick: A / B / C):` with 2 to 6 short choices, `Question (short):` for a sentence or two, `Question (example):` for one short example. Prefer yes-no or pick.
Leave out a label with nothing to say. Skip what's obvious. The kit page shows it; the .docx doesn't.

Write only those files.
