// Kits in D1: a `kits` row per kit (meta.json as columns, kit.json as `state`) and a `kit_files` row per file.
// Runner scripts move a kit between D1 and a folder (exportKit, saveKit); the page reads rows (listKits, getKit, getKitFile).
// node: modules load inside the folder functions only, so Pages Functions can import the readers.
import { GUARD } from './store.js';
import { companyKey } from './keys.js';

export const META_FIELDS = ['company', 'role', 'url', 'pieces', 'drafter', 'postingId', 'startedAt'];
export const COLS = ['company', 'role', 'url', 'pieces', 'drafter', 'posting_id', 'started_at'];
const TEXT_CAP = 1_900_000;
const DOCX_CAP = 1_400_000; // base64 grows 4/3; a D1 row holds 2,000,000 bytes

const node = async () => {
    const [fs, path, crypto] = await Promise.all([import('node:fs'), import('node:path'), import('node:crypto')]);
    return { ...fs, join: path.join, sha: (bytes) => crypto.createHash('sha256').update(bytes).digest('hex') };
};

const rowOf = (r) => ({
    key: r.key,
    ...Object.fromEntries(META_FIELDS.map((f, i) => [f, r[COLS[i]]])),
    updatedAt: r.updated_at,
});

export async function exportKit(db, key, dir) {
    const { mkdirSync, writeFileSync, join, sha } = await node();
    mkdirSync(dir, { recursive: true });
    const kit = await db.prepare('SELECT * FROM kits WHERE key = ?').bind(key).first();
    const marker = { version: kit?.version ?? null, files: {} };
    if (kit) {
        const meta = Object.fromEntries(META_FIELDS.map((f, i) => [f, kit[COLS[i]]]).filter(([, v]) => v !== null && v !== ''));
        writeFileSync(join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
        const state = JSON.parse(kit.state);
        if (Object.keys(state).length) writeFileSync(join(dir, 'kit.json'), `${JSON.stringify(state, null, 2)}\n`);
        const { results } = await db.prepare('SELECT name, body, b64 FROM kit_files WHERE kit_key = ?').bind(key).all();
        for (const f of results) {
            const bytes = f.b64 !== null ? Buffer.from(f.b64, 'base64') : Buffer.from(f.body, 'utf8');
            writeFileSync(join(dir, f.name), bytes);
            marker.files[f.name] = sha(bytes);
        }
    }
    // Beside the folder, not in it: finish steps that rm -rf the folder keep it.
    writeFileSync(`${dir}.export.json`, JSON.stringify(marker));
    return { version: marker.version };
}

export async function saveKit(db, key, dir, { replace = false, now = new Date().toISOString() } = {}) {
    const { readFileSync, readdirSync, existsSync, join, sha } = await node();
    const marker = existsSync(`${dir}.export.json`) ? JSON.parse(readFileSync(`${dir}.export.json`, 'utf8')) : { version: null, files: {} };
    const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
    const state = existsSync(join(dir, 'kit.json')) ? JSON.stringify(JSON.parse(readFileSync(join(dir, 'kit.json'), 'utf8'))) : '{}';

    const files = [];
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const name = ent.name;
        if (!ent.isFile() || name === 'meta.json' || name === 'kit.json' || name.startsWith('.')) continue;
        const bytes = readFileSync(join(dir, name));
        const docx = name.endsWith('.docx');
        if (bytes.length > (docx ? DOCX_CAP : TEXT_CAP)) throw Object.assign(new Error(`${name} is over the size cap (${bytes.length} bytes)`), { status: 413 });
        if (!replace && marker.files[name] === sha(bytes)) continue;
        files.push(docx ? [name, null, bytes.toString('base64')] : [name, bytes.toString('utf8'), null]);
    }

    const vals = [...META_FIELDS.map((f) => meta[f] || null), companyKey(meta.company)];
    const stmts = marker.version === null
        ? [db.prepare(`INSERT INTO kits (key, ${COLS.join(', ')}, company_key, state, updated_at, version) VALUES (?, ${COLS.map(() => '?').join(', ')}, ?, ?, ?, 1)`).bind(key, ...vals, state, now)]
        : [
            db.prepare(`UPDATE kits SET ${COLS.map((c) => `${c} = ?`).join(', ')}, company_key = ?, state = ?, updated_at = ?, version = version + 1 WHERE key = ? AND version = ?`)
                .bind(...vals, state, now, key, marker.version),
            db.prepare(GUARD),
        ];
    if (replace) stmts.push(db.prepare('DELETE FROM kit_files WHERE kit_key = ?').bind(key));
    for (const [name, body, b64] of files) {
        stmts.push(db.prepare('INSERT OR REPLACE INTO kit_files (kit_key, name, body, b64, at) VALUES (?, ?, ?, ?, ?)').bind(key, name, body, b64, now));
    }
    try {
        await db.batch(stmts);
    } catch (e) {
        // The guard's CHECK (version moved) or a taken key on a new kit: export again and redo.
        if (/CHECK constraint failed: ok\b|UNIQUE constraint failed: kits\.key\b/.test(String(e?.message))) {
            throw Object.assign(new Error('stale write'), { status: 409, stale: true });
        }
        throw e;
    }
}

export async function listKits(db, { companyKey: ck } = {}) {
    const sql = `SELECT key, ${COLS.join(', ')}, updated_at FROM kits${ck === undefined ? '' : ' WHERE company_key = ?'} ORDER BY updated_at DESC`;
    const { results } = await (ck === undefined ? db.prepare(sql) : db.prepare(sql).bind(ck)).all();
    return results.map(rowOf);
}

export async function getKit(db, key) {
    const r = await db.prepare('SELECT * FROM kits WHERE key = ?').bind(key).first();
    if (!r) return null;
    const { results } = await db.prepare('SELECT name, at FROM kit_files WHERE kit_key = ? ORDER BY name').bind(key).all();
    return { kit: { ...rowOf(r), state: JSON.parse(r.state) }, files: results.map((f) => ({ name: f.name, at: f.at })) };
}

export async function getKitFile(db, key, name) {
    const r = await db.prepare('SELECT body, b64 FROM kit_files WHERE kit_key = ? AND name = ?').bind(key, name).first();
    if (!r) return null;
    return r.b64 !== null ? { bytes: Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0)) } : { body: r.body };
}

export async function findKitByPosting(db, postingId) {
    return (await db.prepare('SELECT key FROM kits WHERE posting_id = ? ORDER BY updated_at DESC LIMIT 1').bind(postingId).first())?.key ?? null;
}
