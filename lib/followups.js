// Follow-up drafts: one row per (application folder name, n), numbered by the insert itself so concurrent saves can't collide.
export async function saveFollowUp(db, id, body, at) {
    const row = await db.prepare(
        'INSERT INTO followups (id, n, body, at) SELECT ?, m + 1, ?, ? FROM (SELECT COALESCE(MAX(n), 0) AS m FROM followups WHERE id = ?) WHERE m < 99 RETURNING n',
    ).bind(id, body, at, id).first();
    if (!row) throw Object.assign(new Error('Limit reached (followup-99).'), { status: 409 });
    return row.n;
}

export async function latestFollowUp(db, id) {
    const row = await db.prepare('SELECT body FROM followups WHERE id = ? ORDER BY n DESC LIMIT 1').bind(id).first();
    return row ? row.body : null;
}
