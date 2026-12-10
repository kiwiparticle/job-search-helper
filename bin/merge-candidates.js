#!/usr/bin/env node
// usage: merge-candidates.js <outDir>
// Builds <outDir>/candidates.json from the one-per-file candidates in <outDir>/candidates/ (written as each company is
// screened, so a context compaction loses none), plus any candidates.json the model also wrote. Strongest fit first;
// a company+role seen twice keeps the first. An unreadable file is skipped and named on stderr.
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const dir = join(out, 'candidates');
const parse = (path) => {
    try { const j = JSON.parse(readFileSync(path, 'utf8')); return Array.isArray(j) ? j : [j]; }
    catch { console.error(`merge-candidates: skipped ${path} (not valid JSON)`); return []; }
};
const all = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().flatMap((f) => parse(join(dir, f)));
if (existsSync(join(out, 'candidates.json'))) all.push(...parse(join(out, 'candidates.json')));
const seen = new Set();
const merged = all
    .filter((c) => c && typeof c === 'object')
    .filter((c) => { const k = `${c.company}|${c.role ?? ''}`.toLowerCase(); return !seen.has(k) && seen.add(k); })
    .sort((a, b) => (Number(b.fit) || 0) - (Number(a.fit) || 0));
writeFileSync(join(out, 'candidates.json'), JSON.stringify(merged, null, 2) + '\n');
