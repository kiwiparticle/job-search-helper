import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { findCompany, fingerprintEmpty, isVertical, OTHER_VERTICAL } from './companies.js';
import { sameCompany } from './keys.js';
import { FILL_FIELDS } from './fillTargets.js';
import { loadAll, writeRows, finishedResult } from './store.js';
import { cleanPatch } from './readModelOutput.js';

const KNOWN = ['domain', 'vertical', 'website', 'careersUrl', 'jobsUrl', 'facts'];
const SCORING = ['size', 'founded', 'funding', 'stability', 'culture', 'facts', 'fingerprint']; // what a job's fit is judged on
const MAX_TRIES = 3;
const readIfThere = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

export async function prepareFill(db, dir, company, verticals = []) {
    const record = findCompany((await loadAll(db, 'companies')).map((r) => r.record), company);
    if (!record) throw new Error(`No record for ${company}`);
    mkdirSync(dir, { recursive: true });
    // Same-named companies exist (Acme Software vs Acme Technologies): what the record already says pins down which one.
    const known = Object.fromEntries(KNOWN.filter((f) => record[f]).map((f) => [f, record[f]]));
    writeFileSync(join(dir, 'context.json'), JSON.stringify({
        company: record.name, ...(Object.keys(known).length && { known }),
        ...(verticals.length && { verticals: [...verticals, OTHER_VERTICAL] }),
    }));
}

// Owner-requested, so allowed on protected companies, but only the fact fields in FIELDS and only into empty ones
// (an unscored fingerprint counts as empty).
// `at` (fixed at dispatch) names the run, so a redo after a failed push writes nothing twice.
// Returns true when it wrote something the fit scores depend on, so the company's jobs need a re-check.
export async function finishFill(db, dir, { today, at, now = new Date().toISOString() }) {
    if (readIfThere(join(dir, 'status.txt')).trim() !== 'ok') throw new Error('Model run did not finish ok');
    const { company, verticals = [] } = JSON.parse(readFileSync(join(dir, 'context.json'), 'utf8'));
    const raw = JSON.parse(readFileSync(join(dir, 'facts.json'), 'utf8'));
    if (typeof raw?.company === 'string' && !sameCompany(raw.company, company)) throw new Error(`facts.json is for ${raw.company}, not ${company}`);
    // An old status word must not sink the facts: only the facts are used here.
    const { status, stance, vertical, ...facts } = raw ?? {};
    const [clean] = cleanPatch([{ ...facts, company }]);
    if (!clean) throw new Error('facts.json unusable');
    for (let attempt = 1; ; attempt++) {
        const row = findRow(await loadAll(db, 'companies'), company);
        if (!row) throw new Error(`No record for ${company}`);
        const run = `fill:${row.id}:${at}`;
        if (await finishedResult(db, run)) return false;
        const record = { ...row.record };
        delete record.fillRequested;
        const fill = FILL_FIELDS.filter((f) => clean[f] && (f === 'fingerprint' ? fingerprintEmpty(record[f]) : !record[f]));
        for (const f of fill) record[f] = clean[f];
        // A label, only from the list prepare sent, and never over the owner's pick.
        if (verticals.includes(raw.vertical) && record.verticalBy !== 'owner' && !isVertical(record.vertical, verticals)) {
            record.vertical = raw.vertical;
            fill.push('vertical');
        }
        if (fill.length) Object.assign(record, { factsUpdated: today, factsSource: 'fill' });
        const rescore = fill.some((f) => SCORING.includes(f));
        if (rescore) record.filledAt = now; // lib/rescore.js `filled` picks its jobs by this
        try {
            await writeRows(db, { companies: [{ id: row.id, version: row.version, record }], finishedRun: { run, at, result: {} } });
            return rescore;
        } catch (e) {
            if (!e.stale || attempt >= MAX_TRIES) throw e;
        }
    }
}

const findRow = (rows, company) => {
    const rec = findCompany(rows.map((r) => r.record), company);
    return rows.find((r) => r.record === rec);
};
