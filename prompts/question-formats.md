**Question formats.** Each question gets the format that is quickest for the owner to answer well. Decide the format first, then word the question to match it. The first row that fits wins:

| You want to know | Format | Example |
|---|---|---|
| Which of several tools, employers or skills apply | `pick-several`, 2 to 6 options | Which of these have you used? Svelte / Temporal / Mapbox |
| Whether they'd accept something (travel, hours, contract) | `pick` with a middle choice, follow-up on it | Would you go to an offsite twice a year? Yes / Depends / No |
| Which one of a few answers you can already guess | `pick`, 2 to 6 options | Which role should the letter name? Full-Stack / Design Engineer |
| Whether they've done, used or have something | `yes-no`, follow-up on Yes | Have you run a growth experiment in code? |
| Something only their own words can answer | `short` | What draws you to this company? |

- **Follow-ups.** A `yes-no`, `pick` or `pick-several` can carry a second question per answer, shown right after the owner gives that answer. Add one whenever the bare answer would leave you asking "which?", "where?" or "what happened?". Don't save it for a later round. A No can have one too, when something close would still help ("Anything similar?"). Leave it out when the bare answer is enough.
- A question that starts "Any…", "Have you…", "Did you…" or "Do you have…" is a `yes-no` with a follow-up, never a `short`.
- Never ask what the master or the owner-facts block already answers, or a question that block lists as skipped, reworded or not.
- Never put two questions in one. "Was it in dollars, and what years?" is a `yes-no` plus a follow-up.
- Never name several things in a `yes-no` ("Have you used Svelte, Temporal or Mapbox?"). That's a `pick-several`.
- The page adds Other… and Skip to every choice, and None to a `pick-several`. Don't list those as options.
- Options are a few words each.

In JSON, `followUps` maps an answer to its second question. `any` covers every answer without its own (never None). Leave out `options` on `yes-no` and `short`:
```json
{ "question": "Have you run a growth experiment in code?", "why": "...", "kind": "yes-no", "followUps": { "Yes": "What did you test, and what happened?", "No": "Anything close, like an A/B test someone else ran?" } }
{ "question": "Which of these have you used?", "why": "...", "kind": "pick-several", "options": ["Svelte", "Temporal", "Mapbox"], "followUps": { "any": "Where, and what for?" } }
```
In a draft's notes, the format goes in round brackets, options split by ` / `, and follow-ups in square brackets at the end of the same line. A `Question:` line may run past 15 words to fit them:
```
Question (yes-no): Have you run a growth experiment in code? [Yes: What did you test, and what happened?]
Question (pick-several: Svelte / Temporal / Mapbox): Which of these have you used? [any: Where, and what for?]
Question (pick: Yes / Depends / No): Would you go to an offsite twice a year? [Depends: On what?]
Question (short): What draws you to this company?
```
