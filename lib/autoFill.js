// After a search or triage: looks up the company behind each New job at the owner's fit or better, when any of its
// info is still empty. One automatic try per company (`factsTried`); the page's button still retries.
import { fingerprintEmpty, isVertical } from './companies.js';
import { FILL_FIELDS } from './fill.js';
import { newQueue } from './newQueue.js';
import { requestFill } from './ownerActions.js';
import { loadAll, writeRows } from './store.js';

const missing = (c, verticals) => FILL_FIELDS.some((f) => (f === 'fingerprint' ? fingerprintEmpty(c[f]) : !c[f]))
    || (c.verticalBy !== 'owner' && !isVertical(c.vertical, verticals));

// Pure: names of the companies due a lookup.
export function autoFillTargets(companies, postings, { minFit, verticals }) {
    const byId = new Map(postings.map((p) => [p.id, p]));
    const names = new Set(newQueue(companies, postings)
        .filter((i) => i.postingId && i.kind !== 'gone')
        .filter((i) => { const p = byId.get(i.postingId); return (p?.fit ?? p?.triage?.fit) >= minFit; })
        .map((i) => i.company));
    return companies.filter((c) => names.has(c.name) && !c.factsTried && !c.fillRequested && missing(c, verticals)).map((c) => c.name);
}

const change = async (db, name, edit) => {
    for (let attempt = 1; ; attempt++) {
        const row = (await loadAll(db, 'companies')).find((r) => r.record.name === name);
        if (!row || !edit(row.record)) return false;
        try {
            await writeRows(db, { companies: [{ id: row.id, version: row.version, record: row.record }] });
            return true;
        } catch (e) {
            if (!e.stale || attempt >= 3) throw e;
        }
    }
};

// Marks before dispatching, so a parallel finish can't start the same lookup. A failed dispatch takes the mark back.
export async function autoFill(db, { minFit, verticals, at, dispatch }) {
    const [companies, postings] = [await loadAll(db, 'companies'), await loadAll(db, 'postings')]
        .map((rows) => rows.map((r) => r.record));
    let started = 0;
    for (const name of autoFillTargets(companies, postings, { minFit, verticals })) {
        const marked = await change(db, name, (c) => {
            if (c.factsTried || c.fillRequested) return false;
            requestFill(c, { at, today: at.slice(0, 10) });
            c.factsTried = at;
            return true;
        });
        if (!marked) continue;
        try {
            await dispatch(name, at);
            started++;
        } catch (e) {
            await change(db, name, (c) => { delete c.fillRequested; delete c.factsTried; return true; });
            throw e;
        }
    }
    return started;
}
