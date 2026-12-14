import { byTask } from '../../lib/modelUsage.js';

// Per plan, what each task used over the last 30 days (table model_runs, bin/usage.js). Reads ~1 row per model run.
export const onRequestGet = async ({ env }) => {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const { results } = await env.DB.prepare('SELECT at, data FROM model_runs WHERE at >= ?').bind(since).all();
    const rows = results.map((r) => JSON.parse(r.data));
    return Response.json({ since: results.reduce((a, r) => (r.at < a ? r.at : a), new Date().toISOString()), runs: rows.length, plans: byTask(rows) });
};
