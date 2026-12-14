// Moves companies whose stored key no longer equals companyKey(name) to the new key, with their postings.
// Needed once after a change to keys.js (2026-12-14: Software, Technologies and Health stopped being dropped).
import { companyKey } from './keys.js';
import { fnv1a } from './postingId.js';

const walk = (v, f) => Array.isArray(v) ? v.map((x) => walk(x, f))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [f(k), walk(x, f)]))
        : typeof v === 'string' ? f(v) : v;

const leadKeysIn = (v, out = []) => {
    if (Array.isArray(v)) v.forEach((x) => leadKeysIn(x, out));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'leadKey' && typeof x === 'string') out.push(x); leadKeysIn(x, out); }
    return out;
};

// One group per moved company: the writeRows rows that move it, or `clash` when the new key or a posting id is taken.
export function rekeyPlan(companyRows, postingRows) {
    const taken = new Set(companyRows.map((r) => r.id));
    const postingIds = new Set(postingRows.map((r) => r.id));
    const groups = [];
    for (const row of companyRows) {
        const from = row.id, to = companyKey(row.record.name);
        if (!to || to === from) continue;
        const mine = postingRows.filter((p) => p.record.companyKey === from);
        const lead = (s) => (s.startsWith(`${from}::`) ? to + s.slice(from.length) : s);
        const ids = new Map();
        for (const lk of [...leadKeysIn(row.record), ...mine.map((p) => p.record.leadKey ?? '')]) {
            if (lk.startsWith(`${from}::`)) ids.set(`key:${fnv1a(lk)}`, `key:${fnv1a(lead(lk))}`);
        }
        const f = (s) => ids.get(s) ?? lead(s);
        const g = { from, to, ids, companies: [], postings: [], clash: '' };
        if (taken.has(to)) g.clash = `company key ${to} is taken`;
        for (const p of mine) {
            const record = { ...walk(p.record, f), companyKey: to };
            const id = f(p.id);
            if (id === p.id) g.postings.push({ id, version: p.version, record });
            else if (postingIds.has(id)) g.clash ||= `posting id ${id} is taken`;
            else g.postings.push({ id: p.id, version: p.version, record: null }, { id, version: null, record: { ...record, id } });
        }
        g.companies.push({ id: from, version: row.version, record: null }, { id: to, version: null, record: { ...walk(row.record, f), key: to } });
        if (!g.clash) taken.add(to);
        groups.push(g);
    }
    return groups;
}
