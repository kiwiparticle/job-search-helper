#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEnv } from './d1rest.js';
import { loadAll, loadHistory } from '../lib/store.js';
import { renderCompanies } from '../lib/companies.js';
import { renderPostings } from '../lib/postingsFile.js';

// The daily backup: D1 rows to data/*.jsonl, one record per line.
export async function exportData(db, repoDir) {
    const dir = join(repoDir, 'data');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'companies.jsonl'), renderCompanies((await loadAll(db, 'companies')).map((r) => r.record)));
    writeFileSync(join(dir, 'postings.jsonl'), renderPostings((await loadAll(db, 'postings')).map((r) => r.record)));
    writeFileSync(join(dir, 'supplement.jsonl'), (await loadAll(db, 'supplement')).map((r) => `${JSON.stringify(r.record)}\n`).join(''));
    writeFileSync(join(dir, 'history.jsonl'), (await loadHistory(db)).map((h) => `${JSON.stringify(h)}\n`).join(''));
    const dump = async (file, sql, row = (r) => r) => {
        const { results } = await db.prepare(sql).all();
        writeFileSync(join(dir, file), results.map((r) => `${JSON.stringify(row(r))}\n`).join(''));
    };
    const parsed = (field) => (r) => ({ ...r, [field]: JSON.parse(r[field]) });
    await dump('tune.jsonl', 'SELECT id, data FROM tune ORDER BY id', parsed('data'));
    await dump('finished-runs.jsonl', 'SELECT * FROM finished_runs ORDER BY run', parsed('result'));
    await dump('seen.jsonl', 'SELECT * FROM seen ORDER BY kind, id');
    await dump('kits.jsonl', 'SELECT * FROM kits ORDER BY key', parsed('state'));
    // Text only: a .docx rebuilds from its markdown with render-kit.sh.
    await dump('kit-files.jsonl', 'SELECT kit_key, name, body, at FROM kit_files WHERE b64 IS NULL ORDER BY kit_key, name');
    await dump('ask-threads.jsonl', 'SELECT * FROM ask_threads ORDER BY thread');
    await dump('ask-messages.jsonl', 'SELECT * FROM ask_messages ORDER BY thread, n');
    await dump('followups.jsonl', 'SELECT * FROM followups ORDER BY id, n');
    await dump('pass-reasons.jsonl', 'SELECT * FROM pass_reasons ORDER BY posting_id');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    if (!process.argv[2]) { console.error('usage: export-data.js <repoDir>'); process.exit(2); }
    await exportData(fromEnv(), process.argv[2]);
}
