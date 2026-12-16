// The Sources table: what each feed, board kind and AI run type found in the last N days, and what came of it.
// Pure, so the page computes it from the companies and postings it already holds.
import { appliedTo, jobEntry } from './tags.js';
import { companyKey } from './keys.js';

const RUN_WORD = /-(daily|vertical|culture|directed|job|tracked|reconcile|links)(?:-|$)/;
const DAY = 86_400_000;

// Feed first; a swept role belongs to its board kind; a run's find belongs to the run type, even with a board id.
export function sourceOf(p) {
    if (p.feed) return p.feed;
    if (p.source === 'sweep') return /^([a-z0-9-]+):/.exec(p.id ?? '')?.[1] ?? null;
    if (p.source === 'run') return RUN_WORD.exec(p.firstRun ?? '')?.[1] ?? null;
    return null;
}

const kindOf = (p) => (p.feed ? 'feed' : p.source === 'sweep' ? 'board' : 'run');
const bestFit = (p) => Math.max(p.fit ?? 0, p.triage?.fit ?? 0, p.recovery?.review?.fit ?? 0);
const blank = (source, kind) => ({ source, kind, lastSweep: null, found: 0, kept: 0, fit4: 0, saved: 0, applied: 0 });

// Feeds show their newest sweep status; a board kind shows "N failed of M" across its companies' boards.
function sweepStatus(intake) {
    const feeds = new Map(), boards = new Map();
    for (const s of intake?.sources ?? []) {
        if (s.kind === 'feed') feeds.set(s.name, s.status);
        else if (s.kind === 'board' && s.board) {
            const b = boards.get(s.board) ?? { failed: 0, total: 0 };
            b.total++;
            if (s.status === 'failed') b.failed++;
            boards.set(s.board, b);
        }
    }
    return { feeds, boards: new Map([...boards].map(([k, b]) => [k, b.failed ? `${b.failed} failed of ${b.total}` : 'completed'])) };
}

export function sourceStats({ companies, postings, intake, now, days = 30 }) {
    const since = new Date(Date.parse(now) - days * DAY).toISOString().slice(0, 10);
    // One pass over companies, by key and alias key, the way companyOf matches.
    const byKey = new Map();
    for (const c of companies) for (const k of [c.key, ...(c.aliases ?? []).map(companyKey)]) if (!byKey.has(k)) byKey.set(k, c);
    const rows = new Map();
    const row = (source, kind) => rows.get(source) ?? rows.set(source, blank(source, kind)).get(source);
    for (const p of postings) {
        const source = sourceOf(p);
        if (!source || p.filteredBy || String(p.firstRun ?? '').slice(0, 10) < since) continue;
        const r = row(source, kindOf(p));
        r.found++;
        if (p.triage?.keep) r.kept++;
        if (bestFit(p) >= 4) r.fit4++;
        const company = byKey.get(p.companyKey);
        if (!company) continue;
        if (['saved', 'applying'].includes(jobEntry(company, p)?.state)) r.saved++;
        if (appliedTo(company, p)) r.applied++;
    }
    if (intake) {
        const { feeds, boards } = sweepStatus(intake);
        for (const [name, status] of feeds) row(name, 'feed').lastSweep = status;
        for (const [kind, status] of boards) if (rows.has(kind)) rows.get(kind).lastSweep = status;
    }
    return [...rows.values()].sort((a, b) => b.fit4 - a.fit4 || b.found - a.found);
}
