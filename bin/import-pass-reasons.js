#!/usr/bin/env node
// One-off: fills pass_reasons from runs/*/report.json in a local checkout. Newest run wins per posting.
// Usage: node bin/import-pass-reasons.js <owner repo dir>
// Without CLOUDFLARE_API_TOKEN it goes through `wrangler d1 execute --remote` on the owner's wrangler login.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromEnv, wranglerDb } from './d1rest.js';
import { loadAll, writeRows } from '../lib/store.js';
import { passReasonRows } from '../lib/postings.js';

const repo = process.argv[2];
if (!repo) { console.error('Usage: node bin/import-pass-reasons.js <owner repo dir>'); process.exit(1); }
const db = process.env.CLOUDFLARE_API_TOKEN ? fromEnv() : wranglerDb('job-search', repo);

const order = (r) => r.slice(0, 10) + (r.match(/-(\d{4,6})$/)?.[1] ?? ''); // same date-then-HHMM order as lib/postings.js
const runs = readdirSync(join(repo, 'runs')).filter((r) => existsSync(join(repo, 'runs', r, 'report.json'))).sort((a, b) => (order(a) < order(b) ? -1 : 1));
const postings = (await loadAll(db, 'postings')).map((r) => r.record);
const best = new Map(); // postingId -> row; later runs overwrite
for (const run of runs) {
    const report = JSON.parse(readFileSync(join(repo, 'runs', run, 'report.json'), 'utf8'));
    // A posting is matched by any run that judged it, not only its lastRun (a later sweep rewrote that).
    const judged = postings.map((p) => ({ ...p, lastRun: [p.runs, p.lastRun, p.firstRun].flat().includes(run) ? run : null }));
    for (const row of passReasonRows(judged, [...(report.nearMisses ?? []), ...(report.leads ?? [])], run, report.finishedAt ?? new Date().toISOString())) best.set(row.postingId, row);
}
const rows = [...best.values()];
// 200 rows a batch, cut earlier when the SQL nears wranglerDb's 120,000-char limit (a quote doubles; ~200 chars of statement per row).
const size = (r) => r.reason.length * 2 + 200;
for (let i = 0; i < rows.length;) {
    let n = 0, sql = 0;
    while (i + n < rows.length && n < 200 && (n === 0 || sql + size(rows[i + n]) <= 100_000)) sql += size(rows[i + n++]);
    await writeRows(db, { passReasons: rows.slice(i, i + n) });
    i += n;
}
console.log(`${rows.length} pass reasons from ${runs.length} runs`);
