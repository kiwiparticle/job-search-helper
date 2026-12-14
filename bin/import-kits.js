#!/usr/bin/env node
// One-off cutover: copies applications/* and asks/*.json from a local checkout into D1, then checks D1 against them.
// Safe to rerun: a kit whose files all match is skipped, a changed one is rewritten; thread appends ignore same by|at.
// Usage: node bin/import-kits.js <owner repo dir>
// Without CLOUDFLARE_API_TOKEN it goes through `wrangler d1 execute --remote`, which caps one command near 120,000
// chars, so every kit row and every file is its own statement rather than saveKit's one batch.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEnv, wranglerDb } from './d1rest.js';
import { META_FIELDS, COLS } from '../lib/kits.js';
import { companyKey } from '../lib/keys.js';
import { appendMessages } from '../lib/askThreads.js';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ls = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);

export async function importKits(db, repo, out = console) {
    const lastCommit = (path) => execFileSync('git', ['-C', repo, 'log', '-1', '--format=%cI', '--', path], { encoding: 'utf8' }).trim()
        || statSync(join(repo, path)).mtime.toISOString();
    const counts = { kits: 0, skipped: 0, threads: 0, messages: 0, mismatches: 0 };
    const kits = [];
    for (const ent of ls(join(repo, 'applications')).filter((e) => e.isDirectory())) {
        const key = ent.name, rel = `applications/${key}`, dir = join(repo, rel);
        if (!existsSync(join(dir, 'meta.json'))) { out.log(`skip ${key}: no meta.json`); continue; }
        const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
        const state = existsSync(join(dir, 'kit.json')) ? JSON.stringify(JSON.parse(readFileSync(join(dir, 'kit.json'), 'utf8'))) : '{}';
        const files = ls(dir).filter((e) => e.isFile() && !['meta.json', 'kit.json'].includes(e.name) && !e.name.startsWith('.'))
            .map((e) => ({ name: e.name, bytes: readFileSync(join(dir, e.name)) }));
        kits.push({ key, files });

        const row = await db.prepare('SELECT state FROM kits WHERE key = ?').bind(key).first();
        if (row?.state === state) {
            const { results } = await db.prepare('SELECT name, body, b64 FROM kit_files WHERE kit_key = ?').bind(key).all();
            const have = new Map(results.map((f) => [f.name, sha(f.b64 !== null ? Buffer.from(f.b64, 'base64') : Buffer.from(f.body, 'utf8'))]));
            if (have.size === files.length && files.every((f) => have.get(f.name) === sha(f.bytes))) { counts.kits++; counts.skipped++; continue; }
        }
        // Upsert keeps version rising, so a finish holding an older export still gets its stale 409.
        await db.prepare(`INSERT INTO kits (key, ${COLS.join(', ')}, company_key, state, updated_at, version) VALUES (?, ${COLS.map(() => '?').join(', ')}, ?, ?, ?, 1)
            ON CONFLICT(key) DO UPDATE SET ${COLS.map((c) => `${c} = excluded.${c}`).join(', ')}, company_key = excluded.company_key, state = excluded.state, updated_at = excluded.updated_at, version = kits.version + 1`)
            .bind(key, ...META_FIELDS.map((f) => meta[f] || null), companyKey(meta.company), state, lastCommit(rel)).run();
        for (const { name, bytes } of files) {
            const docx = name.endsWith('.docx');
            await db.prepare('INSERT OR REPLACE INTO kit_files (kit_key, name, body, b64, at) VALUES (?, ?, ?, ?, ?)')
                .bind(key, name, docx ? null : bytes.toString('utf8'), docx ? bytes.toString('base64') : null, lastCommit(`${rel}/${name}`)).run();
        }
        counts.kits++;
    }

    const threads = [];
    for (const ent of ls(join(repo, 'asks')).filter((e) => e.isFile() && e.name.endsWith('.json'))) {
        // Keyed by the file name, as threadPath named it (companyKey of the display name), not the company row key.
        const thread = ent.name.slice(0, -'.json'.length);
        const { company, messages = [] } = JSON.parse(readFileSync(join(repo, 'asks', ent.name), 'utf8'));
        threads.push({ thread, want: new Set(messages.map((m) => `${m.by}|${m.at}`)).size });
        // Chunks keep each batch under wranglerDb's command cap; n = max+1 keeps the order across chunks.
        let chunk = [], size = 0;
        for (const m of [...messages, null]) {
            const len = m ? JSON.stringify(m).length * 2 + 300 : Infinity;
            if (chunk.length && (size + len > 100_000 || !m)) { await appendMessages(db, company, chunk, { thread }); chunk = []; size = 0; }
            if (m) { chunk.push(m); size += len; }
        }
        if (!messages.length) await appendMessages(db, company, [], { thread });
        counts.threads++;
        counts.messages += messages.length;
    }
    out.log(`${counts.kits} kits (${counts.skipped} already in D1), ${counts.threads} threads, ${counts.messages} messages`);

    const miss = (what) => { counts.mismatches++; out.log(`MISMATCH ${what}`); };
    const { results: keys } = await db.prepare('SELECT key FROM kits').all();
    const inD1 = new Set(keys.map((r) => r.key));
    for (const { key, files } of kits) {
        if (!inD1.has(key)) { miss(`kit ${key} missing`); continue; }
        const { results: rows } = await db.prepare('SELECT name, body, b64 FROM kit_files WHERE kit_key = ?').bind(key).all();
        const have = new Map(rows.map((r) => [r.name, r.b64 !== null ? Buffer.from(r.b64, 'base64') : Buffer.from(r.body, 'utf8')]));
        for (const { name, bytes } of files) {
            if (!have.has(name) || sha(have.get(name)) !== sha(bytes)) miss(`${key}/${name}`);
        }
    }
    for (const { thread, want } of threads) {
        const { n } = await db.prepare('SELECT COUNT(*) AS n FROM ask_messages WHERE thread = ?').bind(thread).first();
        if (n !== want) miss(`thread ${thread}: ${n} messages in D1, ${want} in the file`);
    }
    out.log(counts.mismatches ? `${counts.mismatches} mismatches` : 'verified: every kit file and thread matches');
    return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const repo = process.argv[2];
    if (!repo) { console.error('Usage: node bin/import-kits.js <owner repo dir>'); process.exit(2); }
    const db = process.env.CLOUDFLARE_API_TOKEN ? fromEnv() : wranglerDb('job-search', repo);
    process.exit((await importKits(db, repo)).mismatches ? 1 : 0);
}
