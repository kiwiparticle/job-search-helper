// Re-check: re-scores saved, applying and flagged jobs (fit) and their companies' fingerprints against today's rules, from stored
// notes only (docs/superpowers/plans/2026-11-23-rescore.md). The model never searches; it reads context.json.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAll, loadSome, writeRows, finishedResult } from './store.js';
import { loadModels, resolveRoute } from './models.js';
import { appliedTo, companyOf, inRescoreScope, inWideRescoreScope, isProtected, jobEntry } from './tags.js';
import { fingerprintEmpty, fingerprintScore } from './companies.js';
import { notesOf } from './notes.js';
import { CAPS } from './caps.js';
import { markPosted, passOnWorkplace, pool, readPosting } from './postingCheck.js';
import { knownBoard } from './boardSweep.js';

const WHY = 400;
export const WIDE_BATCH = 100; // ~60k tokens of context; the finish step starts the next batch (rescore.yml)
export const WIDE_BATCHES = 10;
// Saved, applying and flagged first, then leads, then near misses best first.
const rank = (c, p) => (inRescoreScope(c, p) ? 0 : p.modelSays === 'lead' ? 1 : 5 - (p.fit ?? 0));
const batches = (ids) => Array.from({ length: Math.ceil(ids.length / 90) }, (_, i) => ids.slice(i * 90, i * 90 + 90)); // D1 allows 100 variables a query
const loadMany = async (db, table, ids) => {
    const out = new Map();
    for (const b of batches(ids)) for (const [k, v] of await loadSome(db, table, b)) out.set(k, v);
    return out;
};

const companyContext = (c, notes) => ({ key: c.key, name: c.name, fingerprint: c.fingerprint ?? '', culture: c.culture ?? '', domain: c.domain ?? '',
    size: c.size ?? '', founded: c.founded ?? '', funding: c.funding ?? '', stability: c.stability ?? '', verdict: c.verdict ?? '', facts: String(c.facts ?? '').slice(0, 400), notes });

// Saved and flagged jobs that have a posting row, at companies not Ruled out and without an application for the posting.
// `wide` (Re-check all): also open leads and near misses, WIDE_BATCH at a time, skipping any this round re-scored (rescore.at >= since).
// `ids` (a list re-check, data/rescore-list.json): exactly those postings the owner hasn't decided on, batched like `wide`.
// `filled`: the wide set, but only jobs last re-scored before a lookup added company info (company.filledAt, lib/fill.js).
// `left` is what the round still has after this batch.
export function pickJobs(companies, postings, { wide = false, since = '', ids = null, filled = false } = {}) {
    const listed = (c, p) => ids.has(p.id) && c.stance !== 'Ruled out' && p.posted !== 'no' && !p.goneAt && !appliedTo(c, p) && !jobEntry(c, p);
    const stale = (c, p) => inWideRescoreScope(c, p) && Boolean(c.filledAt) && c.filledAt > String(p.rescore?.at ?? '');
    const inScope = ids ? listed : filled ? stale : wide ? inWideRescoreScope : inRescoreScope;
    wide = wide || filled || Boolean(ids);
    const jobs = [];
    const byCompany = new Map();
    const byKey = new Map(companies.map((c) => [c.key, c]));
    let todo = postings.flatMap((p) => {
        const c = companyOf(companies, p);
        if (!c || !inScope(c, p)) return [];
        if (wide && since && String(p.rescore?.at ?? '') >= since) return [];
        return [{ c, p }];
    });
    let left = 0;
    if (wide) {
        todo = todo.sort((a, b) => rank(a.c, a.p) - rank(b.c, b.p));
        left = Math.max(0, todo.length - WIDE_BATCH);
        todo = todo.slice(0, WIDE_BATCH);
    }
    for (const { c, p } of todo) {
        jobs.push({ postingId: p.id, companyKey: c.key, role: p.role, fit: p.fit ?? null,
            posting: { role: p.role, pay: p.pay ?? p.payEstimate ?? '', location: p.location ?? '', ...(p.overview && { overview: p.overview }), ...(p.travel && { travel: p.travel }), modelSays: p.modelSays ?? '' } });
        if (!byCompany.has(c.key)) byCompany.set(c.key, []);
        byCompany.get(c.key).push(p);
    }
    const out = [...byCompany].map(([key, ps]) => {
        const c = byKey.get(key);
        const notes = [...notesOf(c).map((n) => n.text), ...ps.flatMap((p) => notesOf(c, p.id).map((n) => `${p.role}: ${n.text}`))];
        return companyContext(c, notes);
    });
    return { jobs, companies: out, left };
}

// The company-only re-check (scope companies): every company with a score or culture text, WIDE_BATCH at a time,
// skipping protected ones and any this round handled (fingerprintCheckedAt >= since). No jobs, so no fit changes.
export function pickCompanies(companies, since = '') {
    const todo = companies.filter((c) => !isProtected(c) && (c.culture || !fingerprintEmpty(c.fingerprint))
        && !(since && String(c.fingerprintCheckedAt ?? '') >= since));
    return { jobs: [], left: Math.max(0, todo.length - WIDE_BATCH), companies: todo.slice(0, WIDE_BATCH).map((c) => ({
        ...companyContext(c, notesOf(c).map((n) => n.text)), awards: c.awards ?? '' })) };
}

async function addPassReasons(db, jobs) {
    const byId = new Map(jobs.map((j) => [j.postingId, j.posting]));
    for (const b of batches([...byId.keys()])) {
        const { results } = await db.prepare(`SELECT posting_id, reason FROM pass_reasons WHERE posting_id IN (${b.map(() => '?').join(',')})`).bind(...b).all();
        for (const r of results) byId.get(r.posting_id).passReason = r.reason;
    }
}

// Writes context.json for the model. Returns { model, count }; count 0 skips the model.
// `wide`/`since`/`list`: see pickJobs (`list` reads the ids from data/rescore-list.json). Returns { model, count, left }.
export async function prepareRescore(db, dir, repoDir, { wide = false, since = '', list = false, companiesOnly = false, filled = false } = {}) {
    const ids = list ? new Set(JSON.parse(readFileSync(join(repoDir, 'data/rescore-list.json'), 'utf8'))) : null;
    wide = wide || list || filled;
    const companies = (await loadAll(db, 'companies')).map((r) => r.record);
    const { left, ...ctx } = companiesOnly ? pickCompanies(companies, since)
        : pickJobs(companies, (await loadAll(db, 'postings')).map((r) => r.record), { wide, since, ids, filled });
    await addPassReasons(db, ctx.jobs);
    const model = resolveRoute(loadModels(repoDir), { workflow: 'rescore' }).searchers[0];
    mkdirSync(dir, { recursive: true });
    const rubric = { instructions: 'The run instructions file (pace gate and fingerprint scoring)', fit: 'The current profile rubric and pay tie-break, filled into the rescore prompt' };
    writeFileSync(join(dir, 'context.json'), JSON.stringify({ ...ctx, rubric, ...(wide && { wide, left }), ...(companiesOnly && { companiesOnly, left }) }, null, 2) + '\n');
    return { model, count: companiesOnly ? ctx.companies.length : ctx.jobs.length, left };
}

// Model output is untrusted: known ids only, fit 1-5, fingerprint 1-5 or null, text that agrees with its score and says how sure it is.
export function cleanRescore(raw, ctx) {
    const jobIds = new Set(ctx.jobs.map((j) => j.postingId));
    const keys = new Set(ctx.companies.map((c) => c.key));
    const jobs = new Map();
    const companies = new Map();
    let dropped = 0;
    for (const j of Array.isArray(raw?.jobs) ? raw.jobs : []) {
        if (!j || !jobIds.has(j.postingId) || jobs.has(j.postingId) || !Number.isInteger(j.fit) || j.fit < 1 || j.fit > 5) { dropped++; continue; }
        jobs.set(j.postingId, { fit: j.fit, why: typeof j.why === 'string' ? j.why.trim().slice(0, WHY) : '' });
    }
    for (const c of Array.isArray(raw?.companies) ? raw.companies : []) {
        const fp = c?.fingerprint;
        if (!c || !keys.has(c.key) || companies.has(c.key) || !(fp === null || (Number.isInteger(fp) && fp >= 1 && fp <= 5))) { dropped++; continue; }
        const text = typeof c.fingerprintText === 'string' ? c.fingerprintText.trim().slice(0, CAPS.fingerprint) : '';
        const agrees = fp === null ? /^(unscored\b|pace fail\b)/i.test(text) : new RegExp(`^${fp}\\s*/\\s*5\\s+(solid|some)\\b`, 'i').test(text);
        companies.set(c.key, { fingerprint: fp, text: agrees ? text : null });
    }
    return { jobs, companies, dropped };
}

const day = (at) => String(at).slice(0, 10);
const arrow = (a, b) => `${a ?? '–'}→${b ?? '–'}`;

// Pure. The posting with its new fit and `rescore`, and a company event when fit or the fingerprint score moved.
export function applyRescore(posting, company, job, co, { by, at }) {
    const fitFrom = posting.fit ?? null;
    const fingerprintFrom = fingerprintScore(company.fingerprint);
    const fingerprintTo = co ? co.fingerprint : fingerprintFrom;
    const rescore = { at, by, fitFrom, fitTo: job.fit, fingerprintFrom, fingerprintTo, why: job.why };
    // A near miss that now scores 4+ is a lead again: New lists it with the other leads.
    if (posting.modelSays === 'pass' && job.fit >= 4) {
        return { posting: { ...posting, fit: job.fit, rescore, modelSays: 'lead', wasLead: true }, promoted: true, event: `Re-check: ${posting.role}: fit ${arrow(fitFrom, job.fit)}, now a lead` };
    }
    return { posting: { ...posting, fit: job.fit, rescore }, event: fitFrom !== job.fit ? `Re-check: ${posting.role}: fit ${arrow(fitFrom, job.fit)}` : null };
}

// Pure. The company with the model's new fingerprint text, or null when there is nothing safe to write.
export function applyFingerprint(company, co, sentText, { at }) {
    if (!co?.text || co.text === company.fingerprint || isProtected(company) || (company.fingerprint ?? '') !== sentText) return null;
    const event = `Re-check: fingerprint ${arrow(fingerprintScore(company.fingerprint), co.fingerprint)} (was: ${company.fingerprint || 'none'})`;
    return { company: { ...company, fingerprint: co.text, events: [...(company.events ?? []), { date: day(at), at, by: 'run', text: event }] }, event };
}

// Saves the model's scores once per run (`rescore:<at>`). Reads rows fresh; a concurrent page write retries once.
// `deps` ({ fetchImpl, lookup }) reads a near miss's posting before it becomes a lead: the model saw only stored notes,
// which may not say the job is hybrid or closed. `writtenUp(posting)` says whether some run wrote the job up in full;
// new leads without one come back as `toReview`.
export async function finishRescore(db, dir, ctxDir, { at, model, ghRun, deps = null, filter = null, writtenUp = null }) {
    const run = `rescore:${at}`;
    const done = await finishedResult(db, run);
    if (done) return done;
    let status = '';
    try { status = readFileSync(join(dir, 'status.txt'), 'utf8').trim(); } catch { /* none */ }
    if (status !== 'ok') throw new Error('Model run did not finish ok');
    const ctx = JSON.parse(readFileSync(join(ctxDir, 'context.json'), 'utf8'));
    let raw;
    try { raw = JSON.parse(readFileSync(join(dir, 'rescore.json'), 'utf8')); } catch { throw new Error('Model wrote no usable rescore.json'); }
    const { jobs, companies, dropped } = cleanRescore(raw, ctx);
    if (ctx.companiesOnly) return finishCompanies(db, ctx, companies, { run, at, dropped, ghRun });
    if (ctx.jobs.length && !jobs.size) throw new Error('Model wrote no usable rescore.json'); // nothing recorded, so a re-run works
    const keyOf = new Map(ctx.jobs.map((j) => [j.postingId, j.companyKey]));
    const sent = new Map(ctx.companies.map((c) => [c.key, c.fingerprint]));
    const live = new Map(); // posting id -> readPosting's answer, kept across a retry
    const attempt = async () => {
        const postingRows = await loadMany(db, 'postings', [...jobs.keys()]);
        const companyRows = await loadMany(db, 'companies', [...new Set([...jobs.keys()].map((id) => keyOf.get(id)))]);
        const next = new Map([...companyRows].map(([k, r]) => [k, { ...r.record }]));
        const touched = new Set();
        const postings = [], toReview = [];
        let changed = 0, rewritten = 0, skipped = 0, promoted = 0;
        // Fingerprint text first: a posting records the new fingerprint score only when the text was written with it.
        const written = new Set();
        for (const key of new Set([...jobs.keys()].filter((id) => postingRows.has(id)).map((id) => keyOf.get(id)))) {
            const co = companies.get(key);
            if (!next.has(key)) continue;
            const fp = co && applyFingerprint(next.get(key), co, sent.get(key) ?? '', { at });
            if (fp) { next.set(key, fp.company); rewritten++; touched.add(key); written.add(key); }
            else if (co?.text && co.text !== next.get(key).fingerprint) skipped++;
        }
        if (deps) await pool([...jobs].filter(([id, job]) => job.fit >= 4 && postingRows.get(id)?.record.modelSays === 'pass' && !live.has(id)), 4, async ([id]) => {
            const c = companyRows.get(keyOf.get(id))?.record;
            live.set(id, await readPosting(postingRows.get(id).record, deps, { board: knownBoard(c ?? {}, []) }));
        });
        for (const [id, job] of jobs) {
            const row = postingRows.get(id);
            const key = keyOf.get(id);
            const c = next.get(key);
            if (!row || !c) continue;
            const r = applyRescore(row.record, companyRows.get(key).record, job, written.has(key) ? companies.get(key) : null, { by: model, at });
            if (r.promoted && live.has(id)) {
                markPosted(r.posting, live.get(id), day(at));
                const why = passOnWorkplace(c, r.posting, live.get(id), filter) ? r.posting.filterReason : r.posting.posted === 'no' ? 'posting is down' : '';
                if (why) {
                    Object.assign(r.posting, { modelSays: 'pass', wasLead: Boolean(row.record.wasLead) });
                    r.promoted = false;
                    r.event = r.event.replace(/now a lead$/, `not a lead: ${why}`);
                }
            }
            postings.push({ id, version: row.version, record: r.posting });
            if (r.promoted) {
                promoted++;
                if (writtenUp && r.posting.url && !(await writtenUp(r.posting))) toReview.push({ company: c.name, role: r.posting.role, url: r.posting.url });
            }
            if (r.event) { changed++; c.events = [...(c.events ?? []), { date: day(at), at, by: 'run', text: r.event }]; touched.add(key); }
        }
        const summary = `${postings.length} jobs${ctx.wide ? ` · ${ctx.left} left` : ''} · ${changed} changed${promoted ? ` · ${promoted} now leads` : ''}${toReview.length ? ` · ${toReview.length} to review` : ''}`;
        const result = { changed, unchanged: postings.length - changed, rewritten, skipped, dropped, promoted, ...(toReview.length && { toReview }), ...(ctx.wide && { left: ctx.left }), ...(ghRun && { ghRun }), summary };
        await writeRows(db, {
            postings,
            companies: [...touched].map((key) => ({ id: key, version: companyRows.get(key).version, record: next.get(key) })),
            finishedRun: { run, at, result },
        });
        return result;
    };
    try { return await attempt(); } catch (e) { if (!e.stale) throw e; return attempt(); }
}

// Saves a company-only batch: fingerprints and fingerprintCheckedAt, which keeps the next batch from picking the company again.
async function finishCompanies(db, ctx, scores, { run, at, dropped, ghRun }) {
    const usable = ctx.companies.filter((c) => scores.get(c.key)?.text);
    if (!usable.length) throw new Error('Model wrote no usable rescore.json');
    const attempt = async () => {
        const rows = await loadMany(db, 'companies', usable.map((c) => c.key));
        const companies = [];
        let rewritten = 0, skipped = 0;
        for (const { key, fingerprint: sentText } of usable) {
            const row = rows.get(key);
            if (!row) continue;
            const co = scores.get(key);
            const fp = applyFingerprint(row.record, co, sentText, { at });
            if (fp) rewritten++;
            else if (co.text !== row.record.fingerprint) skipped++;
            companies.push({ id: key, version: row.version, record: { ...(fp?.company ?? row.record), fingerprintCheckedAt: at } });
        }
        const summary = `${companies.length} companies · ${ctx.left} left · ${rewritten} rewritten`;
        const result = { changed: rewritten, unchanged: companies.length - rewritten, rewritten, skipped, dropped, left: ctx.left, ...(ghRun && { ghRun }), summary };
        await writeRows(db, { companies, finishedRun: { run, at, result } });
        return result;
    };
    try { return await attempt(); } catch (e) { if (!e.stale) throw e; return attempt(); }
}
