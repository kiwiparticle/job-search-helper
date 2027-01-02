// auto-fill.yml: looks up the company behind each New job at the owner's fit or better, when any of its
// info is still empty. One automatic try per company (`factsTried`); the page's button still retries.
import { autoFillTargets } from './fillTargets.js';
import { lookingUp } from './companies.js';
import { requestFill } from './ownerActions.js';
import { loadAll, writeRows } from './store.js';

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
            if (c.factsTried || lookingUp(c)) return false;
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
