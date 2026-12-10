// Bounded, single-table read of script-written audits. No new database schema or model access.
export async function handleIntake({ db }) {
    try {
        const { results } = await db.prepare('SELECT run, at, result FROM finished_runs WHERE run > ? AND run < ? ORDER BY run DESC LIMIT 6').bind('sweep:', 'sweep;').all();
        const runs = results.slice(0, 5).flatMap((row) => {
            try {
                const { intake } = JSON.parse(row.result);
                return intake && Array.isArray(intake.sources) ? [{ run: row.run, at: row.at, intake }] : [];
            } catch { return []; }
        });
        return Response.json({ runs, more: results.length > 5 });
    } catch {
        return Response.json({ error: "Couldn't load intake records." }, { status: 502 });
    }
}
