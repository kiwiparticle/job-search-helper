// Classify: puts each company without a current vertical into one from data/verticals.json, or Other, from its stored
// text only (docs/superpowers/specs/2026-12-12-company-vertical-design.md). classify.yml chains batches until none are left.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAll, writeRows, finishedResult } from './store.js';
import { loadModels, resolveRoute } from './models.js';
import { isVertical, OTHER_VERTICAL } from './companies.js';

export const CLASSIFY_BATCH = 300; // ~35k tokens of context
const FACTS = 400;
// Tracked companies first, then dormant, then the rest.
const rank = (c) => (c.stance === 'Watching' || c.stance === 'To review' ? 0 : c.stance === 'Dormant' ? 1 : 2);

export function verticalNames(repoDir) {
    try { return JSON.parse(readFileSync(join(repoDir, 'data/verticals.json'), 'utf8')).map((v) => v?.name).filter((n) => typeof n === 'string'); } catch { return []; }
}

// Pure. Companies with no current vertical that the owner didn't set, CLASSIFY_BATCH of them; `left` is the rest.
export function pickCompanies(companies, names) {
    const todo = companies.filter((c) => c.verticalBy !== 'owner' && !isVertical(c.vertical, names)).sort((a, b) => rank(a) - rank(b));
    return {
        companies: todo.slice(0, CLASSIFY_BATCH).map((c) => ({ key: c.key, name: c.name, domain: c.domain ?? '', facts: String(c.facts ?? '').slice(0, FACTS) })),
        left: Math.max(0, todo.length - CLASSIFY_BATCH),
    };
}

// Writes context.json for the model. Returns { model, count, left }; count 0 skips the model.
export async function prepareClassify(db, dir, repoDir) {
    const names = verticalNames(repoDir);
    const { companies, left } = names.length ? pickCompanies((await loadAll(db, 'companies')).map((r) => r.record), names) : { companies: [], left: 0 };
    const model = resolveRoute(loadModels(repoDir), { workflow: 'classify' }).searchers[0];
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'context.json'), JSON.stringify({ verticals: [...names, OTHER_VERTICAL], companies, left }, null, 2) + '\n');
    return { model, count: companies.length, left };
}

// Model output is untrusted: known keys only, once each, a vertical from the list stored as listed. The model answers with
// the vertical's number (1 = first in `verticals`): names run to 550 characters, and 300 of them made the model balk at
// writing the file. A name, matched case-insensitively, still works.
export function cleanClassify(raw, ctx) {
    const keys = new Set(ctx.companies.map((c) => c.key));
    const byLower = new Map(ctx.verticals.map((n) => [n.toLowerCase(), n]));
    const out = new Map();
    let dropped = 0;
    for (const r of Array.isArray(raw) ? raw : []) {
        const n = r?.vertical;
        const v = Number.isInteger(n) ? ctx.verticals[n - 1] : byLower.get(String(n ?? '').trim().toLowerCase());
        if (!keys.has(r?.key) || out.has(r.key) || !v) { dropped++; continue; }
        out.set(r.key, v);
    }
    return { verticals: out, dropped };
}

// Saves the verticals once per run (`classify:<at>`), only where the company still has none. A concurrent page write retries once.
export async function finishClassify(db, dir, ctxDir, { at, model, ghRun }) {
    const run = `classify:${at}`;
    const done = await finishedResult(db, run);
    if (done) return done;
    let status = '';
    try { status = readFileSync(join(dir, 'status.txt'), 'utf8').trim(); } catch { /* none */ }
    if (status !== 'ok') throw new Error('Model run did not finish ok');
    const ctx = JSON.parse(readFileSync(join(ctxDir, 'context.json'), 'utf8'));
    let raw;
    try { raw = JSON.parse(readFileSync(join(dir, 'classify.json'), 'utf8')); } catch { throw new Error('Model wrote no usable classify.json'); }
    const { verticals, dropped } = cleanClassify(raw, ctx);
    if (ctx.companies.length && !verticals.size) throw new Error('Model wrote no usable classify.json'); // nothing recorded, so a re-run works
    const names = ctx.verticals.filter((n) => n !== OTHER_VERTICAL);
    const attempt = async () => {
        const rows = (await loadAll(db, 'companies')).filter((r) => verticals.has(r.id));
        const companies = rows.filter((r) => r.record.verticalBy !== 'owner' && !isVertical(r.record.vertical, names))
            .map((r) => ({ id: r.id, version: r.version, record: { ...r.record, vertical: verticals.get(r.id) } }));
        const result = { written: companies.length, dropped, left: ctx.left, by: model, ...(ghRun && { ghRun }), summary: `${companies.length} companies · ${ctx.left} left` };
        await writeRows(db, { companies, finishedRun: { run, at, result } });
        return result;
    };
    try { return await attempt(); } catch (e) { if (!e.stale) throw e; return attempt(); }
}
