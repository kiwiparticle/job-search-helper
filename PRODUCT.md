# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One owner: a software or QA engineer looking for a job, running their own private copy. They use it daily to go through what the searches found, decide, and apply.

Other people can run the engine for themselves. They take it as it comes: when daily triage and first-time setup pull apart, daily triage wins.

Desktop and phone matter equally. Every triage step has to work as well on a phone as on a big screen.

## Product Purpose

An AI does the searching, following rules the owner writes. A private page is where the owner goes through the results, tracks applications, asks questions about companies, and builds resumes and cover letters.

Success is more applications per week. Finding jobs is solved; triage is the work.

## Positioning

It runs on the owner's own computer, on AI subscriptions they already pay for, against rules they wrote. No API keys, no extra monthly bill, no shared account.

## Operating Context

- Searches run on a schedule or from the page. They finish while the owner is away, so the page is often opened to a batch of new results.
- Main loop: New (read, then Skip, Save or Rule out) → Jobs → Kits (resume, cover letter, form answers) → Applications (stages, follow-ups).
- Around it: Companies, Passed, Directed and Ask for research; Searches, Runs, Status, Activity, Master resume, Settings and Models for setup.
- Long work (searches, kits, asks) runs in the background and shows its progress on the page.

## Capabilities and Constraints

- Existing stack: React, TypeScript, Vite, TanStack Query, React Router, Base UI. Shared wrappers are in `web/src/components/ui.tsx`.
- Base UI for every widget. No native `<dialog>`, `<details>`, `<select>`, `window.confirm` or `title=` tooltips.
- One user behind Cloudflare Access. No accounts, teams or sharing.
- Cloudflare's free plan: page writes are small, versioned row writes, and one can be refused when the data moved.
- A re-render must not lose scroll or typed text.
- Every row tied to a position shows its posting link, in the row or in its pane.
- Model text is untrusted and renders as text.
- Terms to keep: New, Skip, Save, Rule out, Passed, Kit, Directed, Master resume, stance, lead.
- `CLAUDE.md` ("The page") holds the detailed page rules.

## Brand Commitments

- Dark only. No light theme.
- Plain, short wording that says what happens.

## Evidence on Hand

- Neutral sample owner files: `examples/`.
- Test data: `web/src/test-fixtures.ts`.
- This repo is public. Never put a real owner's companies, resume, pay or other details in it, screenshots included.
- No testimonials, user counts or outcome numbers exist. Don't invent any.

## Product Principles

1. **Triage speed wins.** Fewer steps to a decision beats more information on screen.
2. **The owner decides.** Models suggest. They never change a stance the owner set or rule out a company on their own.
3. **Easy to scan.** Short text, one main action per item, nothing to remember between screens.
4. **Same job on phone and desktop.** Layout changes, what you can do doesn't.
5. **Say what happened.** Failed, empty and still-running look different from each other and from done.

## Accessibility & Inclusion

Low memory load is a requirement: keep state visible, keep text short, make the next action obvious. No formal standard (such as a WCAG level) has been chosen.
