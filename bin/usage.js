// usage.js: what is left on each enabled model plan, saved to D1 `usage` for the page's strip (usage.yml, every 15 min).
// No model runs: `claude -p "/usage"` and `agy usage` are local commands, Codex's numbers come from its newest
// session log, GLM's from Z.ai's quota endpoint with the key opencode saved. A plan that can't be read keeps its last row.
import { execFile } from 'node:child_process';
import { readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fromEnv } from './d1rest.js';
import { loadModels } from '../lib/models.js';
import { plansOf, parseClaude, parseCodex, parseAgy, parseZai } from '../lib/usage.js';
import { cleanRow, usageLog } from '../lib/modelUsage.js';

const run = promisify(execFile);
const repo = new URL('..', import.meta.url).pathname;
const opts = { cwd: repo, timeout: 60000, maxBuffer: 1 << 20 };

// Newest Codex session logs first: sessions/YYYY/MM/DD/rollout-*.jsonl, at most `max` files.
async function codexLogs(max = 10) {
    const root = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions');
    const down = async (dir) => (await readdir(dir).catch(() => [])).sort().reverse().map((n) => join(dir, n));
    const out = [];
    for (const y of await down(root)) for (const m of await down(y)) for (const d of await down(m)) {
        const files = (await down(d)).filter((f) => f.endsWith('.jsonl'));
        const timed = await Promise.all(files.map(async (f) => ({ f, t: (await stat(f)).mtimeMs })));
        out.push(...timed.sort((a, b) => b.t - a.t).map((x) => x.f));
        if (out.length >= max) return out.slice(0, max);
    }
    return out;
}

// No numbers: say what the command printed instead (first lines only).
const fail = (out) => { throw new Error(`no numbers in: ${out.trim().split('\n').slice(0, 3).join(' | ').slice(0, 200)}`); };

const CHECKS = {
    claude: async (now) => {
        // A long-lived CLAUDE_CODE_OAUTH_TOKEN (runner .env) makes /usage print only this session's cost,
        // so this call uses the owner's own login instead.
        const { CLAUDE_CODE_OAUTH_TOKEN: _token, ...env } = { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
        const out = (await run('claude', ['-p', '--setting-sources', 'project', '--strict-mcp-config', '/usage'], { ...opts, env })).stdout;
        return parseClaude(out, now) ?? fail(out);
    },
    codex: async (now) => {
        for (const f of await codexLogs()) {
            const ws = parseCodex(await readFile(f, 'utf8'), now);
            if (ws) return ws;
        }
        return null;
    },
    gemini: async (now) => { const out = (await run('agy', ['usage'], opts)).stdout; return parseAgy(out, now) ?? fail(out); },
    glm: async (now) => {
        const auth = JSON.parse(await readFile(join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'), 'opencode/auth.json'), 'utf8'));
        const key = auth['zai-coding-plan']?.key;
        if (!key) throw new Error('no zai-coding-plan key in opencode auth.json');
        const res = await fetch('https://api.z.ai/api/monitor/usage/quota/limit', { headers: { authorization: key }, signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`Z.ai ${res.status}`);
        return parseZai(await res.json(), now);
    },
};

const now = Date.now();
const at = new Date(now).toISOString();
const plans = plansOf(loadModels(repo));
let failed = 0;
const rows = (await Promise.all(plans.map(async (p) => {
    try {
        const windows = await CHECKS[p.plan](now);
        if (!windows) throw new Error('no numbers in its output');
        console.log(`${p.label}: ${windows.map((w) => `${w.left}% left (${w.name})`).join(', ')}`);
        return { ...p, at, windows };
    } catch (e) {
        failed++;
        console.error(`${p.label}: could not read usage: ${String(e.message).slice(0, 300)}`);
        return null;
    }
}))).filter(Boolean);

const db = fromEnv();

// Model runs logged on this machine since the last tick (bin/log-usage.js) go to D1 `model_runs`. The log is renamed
// first so runs finishing meanwhile start a new one; a failed write keeps the renamed file for the next tick.
try {
    const log = usageLog(process.env, homedir());
    const sending = `${log}.sending`;
    await stat(sending).catch(() => rename(log, sending)).catch(() => {}); // a waiting file goes first; the log waits for the tick after
    const rows = (await readFile(sending, 'utf8').catch(() => '')).split('\n').slice(0, 5000).map(cleanRow).filter(Boolean);
    const cutoff = new Date(now - 90 * 864e5).toISOString();
    await db.batch([
        ...rows.map((r) => db.prepare('INSERT OR IGNORE INTO model_runs (id, at, data) VALUES (?, ?, ?)').bind(r.id, r.at, JSON.stringify(r.data))),
        db.prepare('DELETE FROM model_runs WHERE at < ?').bind(cutoff),
    ]);
    await rm(sending, { force: true });
    console.log(`model runs: ${rows.length} saved`);
} catch (e) {
    failed++;
    console.error(`model runs: could not save: ${String(e.message).slice(0, 300)}`);
}
const keep = plans.map((p) => p.plan);
await db.batch([
    ...rows.map((r) => db.prepare('INSERT OR REPLACE INTO usage (plan, data) VALUES (?, ?)').bind(r.plan, JSON.stringify(r))),
    db.prepare(`DELETE FROM usage WHERE plan NOT IN (${keep.map(() => '?').join(', ') || "''"})`).bind(...keep),
]);
process.exit(failed ? 1 : 0);
