// What the owner has seen, across devices (table `seen`). Unversioned: marks only add, so two devices can't clash.
const KINDS = ['new', 'run'];
const KEEP_DAYS = 90;
const MAX_IDS = 3000;

export async function readSeen(db) {
    const { results } = await db.prepare('SELECT kind, id, at FROM seen').all();
    const of = (k) => results.filter((r) => r.kind === k).map((r) => r.id);
    return { new: of('new'), runs: of('run'), statusAt: results.find((r) => r.kind === 'status')?.at ?? null };
}

// { kind: 'new' | 'run', ids } adds marks; { kind: 'status' } records that Status was opened now.
// Returns an error string for bad input, else null.
export async function markSeen(db, { kind, ids }, now = new Date()) {
    const at = now.toISOString();
    if (kind === 'status') {
        await db.prepare("INSERT OR REPLACE INTO seen (kind, id, at) VALUES ('status', 'status', ?)").bind(at).run();
        return null;
    }
    if (!KINDS.includes(kind)) return 'bad kind';
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_IDS || !ids.every((i) => typeof i === 'string' && i && i.length <= 300)) return 'bad ids';
    const old = new Date(now - KEEP_DAYS * 86400000).toISOString();
    await db.batch([
        db.prepare('INSERT OR IGNORE INTO seen (kind, id, at) SELECT ?, value, ? FROM json_each(?)').bind(kind, at, JSON.stringify(ids)),
        db.prepare("DELETE FROM seen WHERE kind != 'status' AND at < ?").bind(old),
    ]);
    return null;
}
