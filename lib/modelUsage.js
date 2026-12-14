// What one model run used, read from its CLI log (bin/log-usage.js), and the per-task totals the usage page shows.
// No node: imports: /api/model-runs (a Pages Function) loads this file too.

// One line per model run on this machine; bin/usage.js moves the lines to D1 `model_runs` every 15 minutes.
export const usageLog = (env, home) => env.JOB_SEARCH_USAGE_LOG || `${env.HOME || home}/.cache/job-search-usage.jsonl`;

// `claude -p --output-format json` ends with one result object; modelUsage covers the subagents' models too.
// costUSD is the API list price of those tokens: cache reads cost a tenth, so it tracks plan usage better than a raw count.
export function parseClaude(log) {
    const line = log.trim().split('\n').reverse().find((l) => l.startsWith('{') && l.includes('"type":"result"'));
    if (!line) return null;
    try {
        const r = JSON.parse(line);
        const models = Object.values(r.modelUsage ?? {});
        const tokens = models.reduce((n, m) => n + (m.inputTokens ?? 0) + (m.outputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0), 0);
        return { tokens, costUSD: r.total_cost_usd ?? null, turns: r.num_turns ?? null };
    } catch {
        return null;
    }
}

// `codex exec` prints "tokens used" then the session total ("12,345") at the end.
// ponytail: total tokens only, cached input counted in full; switch to `codex exec --json` usage if the split matters.
export function parseCodex(log) {
    const all = [...log.matchAll(/tokens used:?\s*([\d,]+)/gi)];
    if (!all.length) return null;
    return { tokens: Number(all.at(-1)[1].replaceAll(',', '')) };
}

export const parseLog = (runner, log) => (runner === 'claude' ? parseClaude(log) : runner === 'codex' ? parseCodex(log) : null);

// A log line as a D1 row, or null. The log sits where a model could write, so every field is checked and capped.
const word = (v, max) => (typeof v === 'string' && /^[\w./:-]{1,80}$/.test(v) ? v.slice(0, max) : null);
const count = (v) => (Number.isFinite(v) && v >= 0 && v < 1e12 ? v : null);
export function cleanRow(line) {
    let r;
    try { r = JSON.parse(line); } catch { return null; }
    if (!r || typeof r !== 'object' || !word(r.id, 40) || !word(r.runner, 20) || !word(r.task, 60) || Number.isNaN(Date.parse(r.at))) return null;
    const data = { runner: r.runner, model: word(r.model, 30) ?? '?', task: r.task, status: word(r.status, 10) ?? '?', durationMs: count(r.durationMs), tokens: count(r.tokens), costUSD: count(r.costUSD) };
    return { id: r.id, at: new Date(r.at).toISOString(), data };
}

// Rows from D1 -> per plan, each task's runs, average per run and share of the plan's total.
// The share uses cost when every run in the plan has it (Claude), else tokens.
export function byTask(rows) {
    const plans = new Map();
    for (const r of rows) {
        const plan = plans.get(r.runner) ?? plans.set(r.runner, new Map()).get(r.runner);
        const t = plan.get(r.task) ?? plan.set(r.task, { task: r.task, runs: 0, measured: 0, tokens: 0, costUSD: 0, durationMs: 0 }).get(r.task);
        t.runs++;
        t.durationMs += r.durationMs ?? 0;
        if (r.tokens != null) { t.measured++; t.tokens += r.tokens; t.costUSD += r.costUSD ?? 0; }
    }
    return [...plans].map(([runner, tasks]) => {
        const list = [...tasks.values()];
        const byCost = list.every((t) => t.measured === 0 || t.costUSD > 0);
        const metric = (t) => (byCost ? t.costUSD : t.tokens);
        const total = list.reduce((n, t) => n + metric(t), 0);
        return {
            runner,
            metric: byCost ? 'cost' : 'tokens',
            tasks: list
                .map((t) => ({ task: t.task, runs: t.runs, avgTokens: t.measured ? Math.round(t.tokens / t.measured) : null, avgMinutes: t.durationMs / t.runs / 60000, share: total ? metric(t) / total : null }))
                .sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || b.runs - a.runs),
        };
    });
}
