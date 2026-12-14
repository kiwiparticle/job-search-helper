#!/usr/bin/env node
// tidy-facts.yml finish: saves the model's proposals (lib/tidyFacts.js finishTidy). env TIDY_AT names the run.
import { fileURLToPath } from 'node:url';
import { finishTidy } from '../lib/tidyFacts.js';
import { fromEnv } from './d1rest.js';

const [dir] = process.argv.slice(2);
const at = process.env.TIDY_AT;
if (!dir || !at) { console.error('usage: TIDY_AT=<iso> tidy-finish.js <dir>'); process.exit(2); }
try {
    const { saved, dropped } = await finishTidy(fromEnv(), dir, fileURLToPath(new URL('..', import.meta.url)), at);
    console.log(`saved ${saved} proposals${dropped.length ? `; dropped: ${dropped.join('; ')}` : ''}`);
} catch (e) { console.error(e.message); process.exit(1); }
