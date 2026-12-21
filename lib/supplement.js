// Facts the owner supplied outside master-resume.md (answers to a model's questions, or added by hand).
// They count as true for every kit until the owner merges one into the master or dismisses it. Browser-safe.
export const SUPPLEMENT_CAPS = { text: 1500, question: 400 };

// proposed: a tidy run's proposal (lib/tidyFacts.js) the owner hasn't decided on. folded: an answer an accepted
// proposal replaced (`into` names it). accepted: a kit or drop proposal, once applied to its answers.
export const STATUSES = ['open', 'merging', 'merged', 'dismissed', 'proposed', 'folded', 'accepted'];
export const TIDY_KINDS = ['master', 'kit', 'drop'];

// skip: the owner passed on a kit question. Saved dismissed so the kit page stops showing it; no kit uses it.
export function newEntry({ id, text, question, kit, at, skip }) {
    const clip = (v, n) => String(v ?? '').trim().slice(0, n);
    return { id, text: clip(text, SUPPLEMENT_CAPS.text), ...(question && { question: clip(question, SUPPLEMENT_CAPS.question) }), ...(kit && { kit: clip(kit, 200) }), at, status: skip ? 'dismissed' : 'open' };
}

// Facts a kit run may use: everything not yet in the master and not dismissed. A one-kit answer only for its kit.
export const inUse = (entries, kit) => entries.filter((e) => (e.status === 'open' || e.status === 'merging') && (!e.kitOnly || e.kit === kit));

// One line per fact for the model prompt, oldest first. Every fact goes: a dropped answer gets asked again.
// Then this kit's skipped questions, so no writer or reviewer asks them again.
export const factsBlock = (entries, kit) => [
    ...inUse(entries, kit).sort((a, b) => a.at.localeCompare(b.at)).map((e) => `- ${e.question ? `Asked: "${e.question}" The owner answered: ` : ''}${e.text.replace(/\s+/g, ' ')}`),
    ...entries.filter((e) => kit && e.kit === kit && e.status === 'dismissed' && e.text === 'Skipped.' && e.question)
        .map((e) => `- Skipped by the owner, not a fact, never ask it again: "${e.question.replace(/\s+/g, ' ')}"`),
].join('\n');

// What the owner sees as waiting on the Master page: open proposals, plus open answers no open proposal covers.
export function waiting(entries) {
    const proposals = entries.filter((e) => e.status === 'proposed');
    const covered = new Set(proposals.flatMap((e) => e.from ?? []));
    return { proposals, answers: entries.filter((e) => (e.status === 'open' || e.status === 'merging') && !covered.has(e.id)) };
}

// The owner accepts a tidy proposal. `from` are its answers' records, all of which must still be open.
// master: mode 'master' merges the bullet (the caller dispatches merge-master), mode 'fact' keeps it as one open fact;
// either way the answers fold into it. kit: the answers go only to their own kit. drop: the answers are dismissed.
// Returns the new records, or { error } for the owner.
export function acceptTidy(proposal, from, { mode, section, text } = {}) {
    if (proposal.status !== 'proposed') return { error: 'That proposal is already decided.' };
    if (from.length !== (proposal.from ?? []).length || from.some((e) => e.status !== 'open')) return { error: 'One of its answers changed since the proposal was made. Run Tidy answers again.' };
    const p = structuredClone(proposal);
    let answers;
    if (p.tidy === 'master') {
        if (mode !== 'master' && mode !== 'fact') return { error: 'Pick Add to master or Keep as one fact.' };
        if (text?.trim()) p.text = text.trim();
        if (!p.text) return { error: 'The fact is empty.' };
        if (mode === 'master') {
            if (!section) return { error: 'Pick a heading.' };
            p.section = section;
        }
        p.status = mode === 'master' ? 'merging' : 'open';
        answers = from.map((e) => ({ ...e, status: 'folded', into: p.id }));
    } else if (p.tidy === 'kit') {
        p.status = 'accepted';
        answers = from.map((e) => ({ ...e, kitOnly: true }));
    } else if (p.tidy === 'drop') {
        p.status = 'accepted';
        answers = from.map((e) => ({ ...e, status: 'dismissed' }));
    } else return { error: 'Unknown proposal.' };
    return { proposal: p, answers };
}
