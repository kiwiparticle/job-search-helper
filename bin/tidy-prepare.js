#!/usr/bin/env node
// tidy-facts.yml prepare: writes <dir>/context.json and prints model=<id> and count=<answers> for $GITHUB_OUTPUT.
import { fileURLToPath } from 'node:url';
import { prepareTidy } from '../lib/tidyFacts.js';
import { fromEnv } from './d1rest.js';

const [dir] = process.argv.slice(2);
if (!dir) { console.error('usage: tidy-prepare.js <dir>'); process.exit(2); }
try {
    const { model, count } = await prepareTidy(fromEnv(), dir, fileURLToPath(new URL('..', import.meta.url)));
    console.log(`model=${model}`);
    console.log(`count=${count}`);
} catch (e) { console.error(e.message); process.exit(1); }
