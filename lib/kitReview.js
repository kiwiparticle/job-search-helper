// Reads and merges the review.json files a review pass produced. Model output is untrusted: capped and checked here.
const STATES = new Set(['used', 'missing', 'not-in-master']);
// When two reviewers disagree on a term, the less comfortable answer wins.
const RANK = { used: 0, missing: 1, 'not-in-master': 2 };

const ASKED_CAP = 40;
const PIECES = new Set(['resume', 'cover-letter']);

// The questions a review must not repeat: the kit's asked list and current questions, plus the given reviews' (a model that ran earlier this run).
export function askedBlock(kit, reviews = []) {
    const qs = [...(kit.asked ?? []), ...(kit.questions ?? []).map((q) => q.question), ...reviews.flatMap((r) => r.questions.map((q) => q.question))];
    return [...new Map(qs.filter((q) => typeof q === 'string').map((q) => [q.toLowerCase(), q])).values()].slice(-ASKED_CAP).map((q) => `- ${q.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
}

// The changes earlier reviewers suggested this run, so the next one doesn't suggest them again in other words.
export const suggestedBlock = (reviews) => reviews.flatMap((r) => r.changes).map((c) => `- [${c.piece}${c.blocker ? ', blocker' : ''}] ${c.change.replace(/\s+/g, ' ')}`).join('\n');

const NOTES_CAP = 10;

// The last review's suggested changes and the owner's rewrite notes since, so the next review doesn't reopen settled things.
export function priorBlock(kit) {
    const last = (kit.reviews ?? []).reduce((m, r) => (r.at > m ? r.at : m), '');
    if (!last) return '';
    const changes = (kit.changes ?? []).map((c) => `- [${c.piece}${c.blocker ? ', blocker' : ''}] ${c.change}`);
    const notes = (kit.ownerNotes ?? []).filter((n) => n.at > last).map((n) => `[${n.piece}] ${n.note}`);
    return [
        `This kit was reviewed before, on ${last.slice(0, 10)}, and may have been rewritten since.`,
        changes.length ? `That review suggested:\n${changes.join('\n')}` : 'That review suggested no changes.',
        notes.length ? `The owner's notes on rewrites since then, including their yes and no on those suggestions:\n${notes.join('\n\n')}` : '',
    ].filter(Boolean).join('\n\n');
}

// Keeps the owner's rewrite note on the kit, newest last, for the next review's priorBlock.
export const addOwnerNote = (kit, piece, note, at) => ({ ...kit, ownerNotes: [...(kit.ownerNotes ?? []), { piece, note: note.slice(0, 5000), at }].slice(-NOTES_CAP) });

// How the owner answers: buttons for yes-no, pick and pick-several, a text box otherwise. An unknown kind is plain text.
// `example` is no longer asked for; older questions still have it.
const KINDS = new Set(['yes-no', 'pick', 'pick-several', 'short', 'example']);
export const NONE = 'None';
// followUps: { answer: second question }, keyed by the exact answer. `any` fills in every answer but None.
function readFollowUps(raw, answers) {
    if (!raw || typeof raw !== 'object') return {};
    const given = new Map(Object.entries(raw).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k.trim().toLowerCase(), v.trim().slice(0, 300)]));
    return Object.fromEntries(answers.map((a) => [a, given.get(a.toLowerCase()) ?? (a === NONE ? undefined : given.get('any'))]).filter(([, v]) => v));
}
// Also run by the kit page: a critique's kit.json and a writer's notes reach it unchecked.
export function readQuestion(q) {
    const options = [...new Set((Array.isArray(q.options) ? q.options : []).filter((o) => typeof o === 'string' && o.trim()).map((o) => o.trim().slice(0, 80)))]
        .filter((o) => q.kind !== 'pick-several' || !/^(none|none of (these|them|the above))$/i.test(o)).slice(0, 6);
    const picks = q.kind === 'pick' || q.kind === 'pick-several';
    // A pick with under two options can't be picked from: let the owner type it.
    const kind = picks && options.length < 2 ? 'short' : KINDS.has(q.kind) ? q.kind : undefined;
    const answers = kind === 'yes-no' ? ['Yes', 'No'] : kind === 'pick' ? options : kind === 'pick-several' ? [...options, NONE] : [];
    const followUps = readFollowUps(q.followUps, answers);
    return {
        question: q.question.trim().slice(0, 400), why: typeof q.why === 'string' ? q.why.trim().slice(0, 300) : '',
        ...(kind && { kind }), ...(picks && kind !== 'short' && { options }), ...(Object.keys(followUps).length && { followUps }),
    };
}

export function readReview(text) {
    let j;
    try { j = JSON.parse(text); } catch { return null; }
    if (!j || typeof j !== 'object') return null;
    const keywords = (Array.isArray(j.keywords) ? j.keywords : [])
        .filter((k) => k && typeof k.term === 'string' && k.term.trim() && STATES.has(k.state))
        .slice(0, 60).map((k) => ({ term: k.term.trim().slice(0, 80), state: k.state }));
    const truth = (Array.isArray(j.truth) ? j.truth : [])
        .filter((t) => typeof t === 'string' && t.trim()).slice(0, 20).map((t) => t.trim().slice(0, 300));
    const questions = (Array.isArray(j.questions) ? j.questions : [])
        .filter((q) => q && typeof q.question === 'string' && q.question.trim())
        .slice(0, 10).map(readQuestion);
    const changes = (Array.isArray(j.changes) ? j.changes : [])
        .filter((c) => c && typeof c.change === 'string' && c.change.trim() && PIECES.has(c.piece))
        .slice(0, 8).map((c) => ({ change: c.change.trim().slice(0, 200), piece: c.piece, ...(c.blocker === true && { blocker: true }) }));
    // A blocker means not ready, whatever the reviewer's own flag says.
    return { keywords, truth, questions, changes, ready: j.ready === true && !changes.some((c) => c.blocker) };
}

// reviews: [{ model, keywords, truth }]. Keywords and truth are replaced: they describe the draft as it is now.
// `reviews` on the kit records who looked and when, one entry per model (a new one replaces that model's old one).
export function mergeReviews(kit, reviews, at) {
    const byTerm = new Map();
    for (const r of reviews) {
        for (const k of r.keywords) {
            const key = k.term.toLowerCase();
            const had = byTerm.get(key);
            if (!had || RANK[k.state] > RANK[had.state]) byTerm.set(key, k);
        }
    }
    const models = new Set(reviews.map((r) => r.model));
    return {
        ...kit,
        keywords: [...byTerm.values()],
        truth: [...new Set(reviews.flatMap((r) => r.truth))],
        // Two reviewers often ask the same thing: keep one of each. 20 is both reviewers' 10, so none is dropped.
        questions: [...new Map(reviews.flatMap((r) => r.questions ?? []).map((q) => [q.question.toLowerCase(), q])).values()].slice(0, 20),
        // Every question any review of this kit has asked, newest last: the next review is told not to ask them again.
        asked: [...new Map([...(kit.asked ?? []), ...reviews.flatMap((r) => (r.questions ?? []).map((q) => q.question))].map((q) => [q.toLowerCase(), q])).values()].slice(-ASKED_CAP),
        // The changes this review suggests, for the owner to say yes or no to before a rewrite. Replaced each review.
        changes: [...new Map(reviews.flatMap((r) => (r.changes ?? []).map((c) => ({ ...c, model: r.model }))).map((c) => [`${c.piece}:${c.change.toLowerCase()}`, c])).values()].slice(0, 12),
        // Ready only when every reviewer this run says so. The page hides it once a newer draft is saved.
        readyAt: reviews.length && reviews.every((r) => r.ready) ? at : undefined,
        reviews: [...(kit.reviews ?? []).filter((r) => !models.has(r.model)), ...reviews.map((r) => ({ model: r.model, at }))],
    };
}
