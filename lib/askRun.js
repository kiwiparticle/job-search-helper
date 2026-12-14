import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { findCompany } from './companies.js';
import { sameCompany } from './keys.js';
import { loadAll, writeRows, finishedResult } from './store.js';
import { CAPS, MODEL_FIELDS, capText } from './caps.js';
import { cleanPatch, readPatchFile } from './readModelOutput.js';
import { fnv1a } from './postingId.js';
import { threadPath, appendAskMany, contextMessages, GENERAL } from './ask.js';

const MAX_TRIES = 3;
const readJson = (p, fallback) => {
    try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; }
};
const read = (p) => {
    try { return readFileSync(p, 'utf8'); } catch { return ''; }
};

const loadThread = (repoDir, company) => readJson(join(repoDir, threadPath(company)), { company, messages: [] });

// The newest run that screened this company, lead or near miss. With a leadKey, only that job's write-up.
export function findLead(repoDir, company, leadKey) {
    for (const { run } of readJson(join(repoDir, 'runs', 'index.json'), [])) {
        const r = readJson(join(repoDir, 'runs', run, 'report.json'), null);
        const hit = [...(r?.leads ?? []), ...(r?.nearMisses ?? [])].find((l) => sameCompany(l.company, company) && (!leadKey || l.key === leadKey));
        if (hit) return { ...hit, run };
    }
    return null;
}

const slim = ({ id, role, url, firstSeen, firstRun, lastRun, posted, wasLead, pay }) => ({ id, role, url, firstSeen, firstRun, lastRun, posted, wasLead, pay });

// What the owner is working on now: every company with an application or a saved/applying job, slimmed.
export const pipeline = (companies) => companies
    .map((c) => ({
        company: c.name, stance: c.stance, fingerprint: c.fingerprint,
        jobs: Object.values(c.jobs ?? {}).filter((j) => j.state === 'saved' || j.state === 'applying').map(({ role, state }) => ({ role, state })),
        applications: (c.applications ?? []).map(({ role, appliedOn, outcome, outcomeOn }) => ({ role, appliedOn, outcome, outcomeOn })),
    }))
    .filter((c) => c.jobs.length || c.applications.length);

const KIT_NAME = /^[a-z0-9][a-z0-9-]{0,150}$/;
const newest = (files, piece) => files.filter((f) => new RegExp(`^${piece}-\\d\\.md$`).test(f)).sort().pop();

// The kit for this ask: named outright, else the one made from this posting. Null when there is none.
export function findKit(repoDir, { kit, postingId }) {
    const root = join(repoDir, 'applications');
    if (kit) return KIT_NAME.test(kit) && existsSync(join(root, kit)) ? kit : null;
    if (!postingId) return null;
    let dirs = [];
    try { dirs = readdirSync(root); } catch { return null; }
    return dirs.find((d) => KIT_NAME.test(d) && readJson(join(root, d, 'meta.json'), {}).postingId === postingId) ?? null;
}

// Copies the kit's newest pieces, posting and reviews into <askDir>/kit/. Returns what it copied.
function copyKit(repoDir, name, askDir) {
    const src = join(repoDir, 'applications', name);
    const files = readdirSync(src);
    const pick = {
        'posting.md': files.includes('posting.md') && 'posting.md',
        'resume.md': newest(files, 'draft'),
        'cover-letter.md': newest(files, 'cover-letter'),
        'answers.md': newest(files, 'answers'),
        'review-claude.md': files.includes('review-claude.md') && 'review-claude.md',
        'review-codex.md': files.includes('review-codex.md') && 'review-codex.md',
        'critique.md': newest(files, 'critique'),
    };
    const out = join(askDir, 'kit');
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    const copied = Object.entries(pick).filter(([, from]) => from).map(([to, from]) => { copyFileSync(join(src, from), join(out, to)); return to; });
    const meta = readJson(join(src, 'meta.json'), {});
    return { name, role: meta.role, files: copied };
}

// Writes everything the model needs for one ask, and clears the previous ask's outputs.
// postingId and kit narrow it to one job: its posting and write-up, plus the kit made for it.
export async function prepareAsk(db, repoDir, askDir, { company, question, postingId, kit }) {
    mkdirSync(askDir, { recursive: true });
    for (const f of ['answer.md', 'ledger-patch.json', 'status.txt']) rmSync(join(askDir, f), { force: true });
    rmSync(join(askDir, 'kit'), { recursive: true, force: true });
    const companies = (await loadAll(db, 'companies')).map((r) => r.record);
    if (company === GENERAL) {
        const context = { company, question, thread: contextMessages(loadThread(repoDir, company)), pipeline: pipeline(companies) };
        writeFileSync(join(askDir, 'context.json'), JSON.stringify(context, null, 2) + '\n');
        return;
    }
    const rec = findCompany(companies, company);
    const { events, ...row } = rec ?? {};
    const all = rec ? (await loadAll(db, 'postings')).map((r) => r.record).filter((p) => p.companyKey === rec.key) : [];
    const job = postingId ? all.find((p) => p.id === postingId) ?? null : null;
    const kitName = findKit(repoDir, { kit, postingId });
    const context = {
        company,
        question,
        thread: contextMessages(loadThread(repoDir, company)),
        row: rec ? row : null,
        postings: all.map(slim),
        lead: findLead(repoDir, company),
        ...(job && { job, jobLead: findLead(repoDir, company, job.leadKey) }),
        ...(kitName && { kit: copyKit(repoDir, kitName, askDir) }),
    };
    writeFileSync(join(askDir, 'context.json'), JSON.stringify(context, null, 2) + '\n');
}

// A reply's patch for this company, cleaned to MODEL_FIELDS. Null when nothing is left.
function makeProposal(rec, { model, answer, patch }, at) {
    const [clean] = cleanPatch((patch ?? []).filter((p) => p.company && sameCompany(p.company, rec.name)));
    if (!clean) return null;
    const { company: _name, ...changes } = clean;
    const fields = Object.keys(changes).filter((f) => MODEL_FIELDS.includes(f));
    if (!fields.length) return null;
    const kept = Object.fromEntries(fields.map((f) => [f, changes[f]]));
    const base = Object.fromEntries(fields.map((f) => [f, rec[f] ?? (f === 'rolesSkipped' ? [] : '')]));
    const text = capText((answer ?? '').trim().split('\n')[0], CAPS.verdict) ?? '';
    return { id: fnv1a(model + at + JSON.stringify(kept)), by: model, at, text, base, changes: kept };
}

// Pushes one reply's proposal onto the company, with its finished-run marker in the same batch.
// A stale write reloads and redoes; an already-finished id writes nothing.
async function saveProposal(db, company, reply, at) {
    const run = `ask:${company.key}:${at}:${reply.model}`;
    for (let attempt = 1; ; attempt++) {
        if (await finishedResult(db, run)) return;
        const row = (await loadAll(db, 'companies')).find((r) => r.id === company.key);
        const proposal = row && makeProposal(row.record, reply, at);
        if (!proposal) return;
        const record = { ...row.record, proposals: [...(row.record.proposals ?? []).filter((p) => p.id !== proposal.id), proposal] };
        try {
            await writeRows(db, { companies: [{ id: row.id, version: row.version, record }], finishedRun: { run, at, result: {} } });
            return;
        } catch (e) {
            if (!e.stale || attempt >= MAX_TRIES) throw e;
        }
    }
}

// targets: [{ askDir, model }], one per model asked. They share one question, so it's saved once.
// `at` is fixed at dispatch (never now), so a redo after a failed push matches the first try.
export async function finishAskMany(db, repoDir, targets, { at }) {
    if (!at) throw new Error('missing at');
    const ctx = readJson(join(targets[0].askDir, 'context.json'), null);
    if (!ctx) throw new Error('no ask context');
    const rec = findCompany((await loadAll(db, 'companies')).map((r) => r.record), ctx.company);
    const replies = targets.map(({ askDir, model }) => {
        const status = read(join(askDir, 'status.txt')).trim() || 'failed';
        return { model, status, answer: status === 'ok' ? read(join(askDir, 'answer.md')) : '', patch: readPatchFile(join(askDir, 'ledger-patch.json')).patch };
    });
    if (rec) for (const r of replies) if (r.status === 'ok') await saveProposal(db, rec, r, at);
    const about = ctx.job?.role ?? ctx.kit?.role;
    const thread = appendAskMany(loadThread(repoDir, ctx.company), { question: ctx.question, replies, at, ...(about && { about }) });
    const out = join(repoDir, threadPath(ctx.company));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(thread, null, 2) + '\n');
    return thread;
}

export const finishAsk = (db, repoDir, askDir, { model, at }) => finishAskMany(db, repoDir, [{ askDir, model }], { at });
