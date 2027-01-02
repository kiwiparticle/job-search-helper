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

// Kits, their files and follow-ups are keyed `<companyKey>-…`, threads by companyKey: they move with the company.
// Names the first target key already taken, or ''. Checked for every company before any write.
export async function rekeyClash(db, from, to) {
    const p = from.length + 1;
    const hit = async (sql, ...v) => (await db.prepare(sql).bind(...v).first())?.k;
    const kit = await hit('SELECT b.key AS k FROM kits a JOIN kits b ON b.key = ? || substr(a.key, ?) WHERE a.company_key = ? LIMIT 1', to, p, from);
    if (kit) return `kit ${kit} is taken`;
    const fu = await hit('SELECT b.id AS k FROM followups a JOIN followups b ON b.id = ? || substr(a.id, ?) WHERE substr(a.id, 1, ?) = ? LIMIT 1', to, p, p, `${from}-`);
    if (fu) return `follow-up ${fu} is taken`;
    if (await hit('SELECT b.thread AS k FROM ask_threads a JOIN ask_threads b ON b.thread = ? WHERE a.thread = ?', to, from)) return `thread ${to} is taken`;
    return '';
}

// Merge: the source's kits, follow-ups and thread join the target, named for it. A kit whose new key is taken stays
// where it is (the page still finds it by alias). kit_files first: its subquery reads kits' old keys.
export const mergeStatements = (db, from, to, name) => {
    const p = from.length + 1;
    const free = 'NOT EXISTS (SELECT 1 FROM kits b WHERE b.key = ? || substr(kits.key, ?))';
    return [
        db.prepare(`UPDATE kit_files SET kit_key = ? || substr(kit_key, ?) WHERE kit_key IN (SELECT key FROM kits WHERE company_key = ? AND ${free})`).bind(to, p, from, to, p),
        db.prepare(`UPDATE kits SET key = ? || substr(key, ?), company_key = ?, company = ? WHERE company_key = ? AND ${free}`).bind(to, p, to, name, from, to, p),
        db.prepare('UPDATE OR IGNORE followups SET id = ? || substr(id, ?) WHERE substr(id, 1, ?) = ?').bind(to, p, p, `${from}-`),
        db.prepare('UPDATE OR IGNORE ask_messages SET thread = ?, n = n + (SELECT COALESCE(MAX(n), 0) FROM ask_messages WHERE thread = ?) WHERE thread = ?').bind(to, to, from),
        db.prepare('INSERT OR IGNORE INTO ask_threads (thread, company) SELECT ?, ? FROM ask_threads WHERE thread = ?').bind(to, name, from),
        db.prepare('DELETE FROM ask_threads WHERE thread = ? AND NOT EXISTS (SELECT 1 FROM ask_messages WHERE thread = ?)').bind(from, from),
    ];
};

// kit_files first: its subquery reads kits' old keys.
export const rekeyStatements = (db, from, to) => {
    const p = from.length + 1;
    return [
        db.prepare('UPDATE kit_files SET kit_key = ? || substr(kit_key, ?) WHERE kit_key IN (SELECT key FROM kits WHERE company_key = ?)').bind(to, p, from),
        db.prepare('UPDATE kits SET key = ? || substr(key, ?), company_key = ? WHERE company_key = ?').bind(to, p, to, from),
        db.prepare('UPDATE followups SET id = ? || substr(id, ?) WHERE substr(id, 1, ?) = ?').bind(to, p, p, `${from}-`),
        db.prepare('UPDATE ask_threads SET thread = ? WHERE thread = ?').bind(to, from),
        db.prepare('UPDATE ask_messages SET thread = ? WHERE thread = ?').bind(to, from),
    ];
};
