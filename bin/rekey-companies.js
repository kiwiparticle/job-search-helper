#!/usr/bin/env node
// One-off: moves companies whose key no longer equals companyKey(name) (after a keys.js change), with their
// postings, history rows, seen marks, asks/<key>.json and applications/<key>-* folders. One batch per company.
// Usage: node bin/rekey-companies.js [--apply] [--repo <owner repo dir>]
// Without CLOUDFLARE_API_TOKEN it goes through `wrangler d1 execute --remote` on the owner's wrangler login.
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fromEnv, wranglerDb } from './d1rest.js';
import { loadAll, writeRows } from '../lib/store.js';
import { rekeyPlan } from '../lib/rekey.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const repo = args.includes('--repo') ? args[args.indexOf('--repo') + 1] : '.';
const db = process.env.CLOUDFLARE_API_TOKEN ? fromEnv() : wranglerDb('job-search', repo);

const groups = rekeyPlan(await loadAll(db, 'companies'), await loadAll(db, 'postings'));
const moves = (g) => [
    ...[`asks/${g.from}.json`].filter((f) => existsSync(join(repo, f))).map((f) => [f, `asks/${g.to}.json`]),
    ...(existsSync(join(repo, 'applications')) ? readdirSync(join(repo, 'applications')) : [])
        .filter((d) => d.startsWith(`${g.from}-`)).map((d) => [`applications/${d}`, `applications/${g.to}${d.slice(g.from.length)}`]),
];
let failed = 0;
for (const g of groups) {
    const files = moves(g);
    const posts = g.postings.filter((p) => p.record).length;
    console.log(`${g.clash ? 'CLASH ' : ''}${g.from} -> ${g.to}: ${posts} postings, ${g.ids.size} lead keys${files.length ? `, ${files.map((f) => f.join(' -> ')).join(', ')}` : ''}${g.clash ? ` (${g.clash})` : ''}`);
    if (!apply || g.clash) { failed += g.clash ? 1 : 0; continue; }
    try {
        // A company with many postings won't fit one wrangler command: postings go first in chunks of 40 rows,
        // the company last. A failure between leaves postings moved; a rerun finishes the company.
        // A delete and the insert after it (a moved key: id) stay in one chunk.
        const chunks = [[]];
        for (const p of g.postings) {
            if (chunks.at(-1).length >= 40 && p.version !== null) chunks.push([]);
            chunks.at(-1).push(p);
        }
        if (chunks.length > 1 && !process.env.CLOUDFLARE_API_TOKEN) {
            for (const postings of chunks) await writeRows(db, { postings });
            await writeRows(db, { companies: g.companies });
        } else await writeRows(db, { companies: g.companies, postings: g.postings });
    } catch (e) {
        failed++;
        console.log(`  failed: ${e.message}`);
        continue;
    }
    // Unversioned tables: history is read-only since the v1 migration, seen marks only hide New rows.
    await db.batch([
        db.prepare('UPDATE history SET company_key = ? WHERE company_key = ?').bind(g.to, g.from),
        ...[...g.ids].map(([from, to]) => db.prepare("UPDATE OR IGNORE seen SET id = ? WHERE kind = 'new' AND id = ?").bind(to, from)),
    ]);
    for (const [from, to] of files) renameSync(join(repo, from), join(repo, to));
}
console.log(`${groups.length} companies to move${apply ? '' : ' (dry run: --apply writes)'}; ${failed} not moved`);
process.exit(failed ? 1 : 0);
