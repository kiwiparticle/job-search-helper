#!/usr/bin/env node
// usage: facts-export.js <file>: writes every owner fact a kit run may use (lib/supplement.js) from D1, one per line.
// Read here rather than sent as a dispatch input, which capped them and dropped answers the reviewers then asked again.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fromEnv } from './d1rest.js';
import { loadAll } from '../lib/store.js';
import { factsBlock } from '../lib/supplement.js';

// ponytail: the facts ride in an env var and codex's prompt argument, ~128k chars each (about 500 facts); past that,
// have the prompts read this file instead.
export const ownerFacts = async (db) => factsBlock((await loadAll(db, 'supplement')).map((r) => r.record));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [file] = process.argv.slice(2);
    if (!file) { console.error('usage: facts-export.js <file>'); process.exit(2); }
    try {
        const text = await ownerFacts(fromEnv());
        writeFileSync(file, text);
        console.log(`facts-export: ${text ? text.split('\n').length : 0} facts, ${text.length} chars`);
    } catch (e) {
        console.error(`facts-export: ${e.message}`);
        process.exit(1);
    }
}
