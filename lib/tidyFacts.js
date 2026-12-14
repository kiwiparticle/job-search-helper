// The tidy run: a model reads the owner's open answers and proposes folding repeats into one master bullet,
// keeping one-kit answers to their kit, or dropping empty ones. Proposals are supplement rows (status `proposed`)
// that no kit sees until the owner accepts one (acceptTidy in lib/supplement.js).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadAll, writeRows, finishedResult } from './store.js';
import { loadModels, resolveRoute } from './models.js';
import { TIDY_KINDS } from './supplement.js';

const MAX = { proposals: 100, from: 30, text: 600, conflict: 400, why: 300 };
const readIfThere = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const sectionsOf = (repoDir) => { try { return JSON.parse(readFileSync(join(repoDir, 'data/master-sections.json'), 'utf8')); } catch { return []; } };

// Open answers no open proposal covers yet. One-kit answers were already sorted, so they stay out.
export function tidyTargets(entries) {
    const covered = new Set(entries.filter((e) => e.status === 'proposed').flatMap((e) => e.from ?? []));
    return entries.filter((e) => e.status === 'open' && !e.kitOnly && !covered.has(e.id));
}

// Writes context.json for the model. Returns the model id and how many answers it gets (0: skip the model).
export async function prepareTidy(db, dir, repoDir) {
    const answers = tidyTargets((await loadAll(db, 'supplement')).map((r) => r.record))
        .sort((a, b) => a.at.localeCompare(b.at))
        .map(({ id, question, text, kit, at }) => ({ id, ...(question && { question }), answer: text, ...(kit && { kit }), at }));
    const model = resolveRoute(loadModels(repoDir), { workflow: 'tidy' }).searchers[0];
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'context.json'), JSON.stringify({ sections: sectionsOf(repoDir), answers }, null, 2) + '\n');
    return { model, count: answers.length };
}

// Model output is untrusted. Keeps proposals naming only answers still open and untaken, each id in one proposal.
export function cleanTidy(raw, { openIds, sections }) {
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.proposals) ? raw.proposals : [];
    const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
    const taken = new Set();
    const kept = [];
    const dropped = [];
    for (const p of list.slice(0, MAX.proposals)) {
        const from = Array.isArray(p?.from) ? [...new Set(p.from)] : [];
        const why = (reason) => dropped.push(`${p?.tidy ?? '?'} (${from.length} answers): ${reason}`);
        if (!TIDY_KINDS.includes(p?.tidy)) { why('unknown kind'); continue; }
        if (!from.length || from.length > MAX.from || !from.every((id) => typeof id === 'string')) { why('bad answer list'); continue; }
        if (from.some((id) => !openIds.has(id))) { why('names an answer that is not open'); continue; }
        if (from.some((id) => taken.has(id))) { why('reuses an answer another proposal took'); continue; }
        let record;
        if (p.tidy === 'master') {
            const text = str(p.text, MAX.text);
            if (!text) { why('no bullet text'); continue; }
            if (!sections.includes(p.section)) { why(`heading "${p.section}" is not in data/master-sections.json`); continue; }
            const conflict = str(p.conflict, MAX.conflict);
            record = { tidy: 'master', from, text, section: p.section, ...(conflict && { conflict }) };
        } else {
            const reason = str(p.why, MAX.why);
            if (!reason) { why('no reason'); continue; }
            record = { tidy: p.tidy, from, text: '', why: reason };
        }
        for (const id of from) taken.add(id);
        kept.push(record);
    }
    return { kept, dropped };
}

// Saves the proposals as `proposed` rows. `at` (fixed when the run was set up) names the run, so a retried finish
// records nothing twice. Rows are read again here: an answer the owner acted on during the run is no longer open.
export async function finishTidy(db, dir, repoDir, at) {
    const run = `tidy:${at}`;
    if (await finishedResult(db, run)) return { saved: 0, dropped: [] };
    if (readIfThere(join(dir, 'status.txt')).trim() !== 'ok') throw new Error('Model run did not finish ok');
    let raw;
    try { raw = JSON.parse(readFileSync(join(dir, 'tidy.json'), 'utf8')); } catch { raw = []; }
    const openIds = new Set(tidyTargets((await loadAll(db, 'supplement')).map((r) => r.record)).map((e) => e.id));
    const { kept, dropped } = cleanTidy(raw, { openIds, sections: sectionsOf(repoDir) });
    const rows = kept.map((p, i) => {
        const id = `${run}:${i + 1}`;
        return { id, version: null, record: { id, ...p, run: at, at, status: 'proposed' } };
    });
    await writeRows(db, { supplement: rows, finishedRun: { run, at, result: { saved: rows.length, dropped } } });
    return { saved: rows.length, dropped };
}
