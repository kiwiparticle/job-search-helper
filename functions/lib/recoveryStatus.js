// Progress reads one indexed ledger range and, when needed, one webhook row. Never scan job tables while polling.
export async function handleRecoveryStatus({ db, gh }) {
    try {
        const row = await db.prepare('SELECT result FROM finished_runs WHERE run > ? AND run < ? ORDER BY run DESC LIMIT 1').bind('recovery:', 'recovery;').first();
        const progress = row ? JSON.parse(row.result).recovery ?? null : null;
        if (['reviewing', 'continuing'].includes(progress?.phase) && progress.ghRun) {
            const run = await db.prepare('SELECT data FROM gh_runs WHERE id = ?').bind(Number(progress.ghRun)).first().catch(() => null);
            const state = run ? JSON.parse(run.data) : gh ? (await gh.listRecentRuns()).find(r=>Number(r.id)===Number(progress.ghRun)) : null;
            if (state?.status === 'completed' && ['cancelled', 'failure', 'timed_out', 'action_required'].includes(state.conclusion)) {
                progress.phase = 'paused';
                progress.left += progress.inProgress;
                progress.inProgress = 0;
                progress.message = 'The batch stopped before saving a result. Continue to retry unfinished jobs.';
            }
        }
        return Response.json({ progress });
    } catch {
        return Response.json({ error: "Couldn't load recovery progress." }, { status: 502 });
    }
}
