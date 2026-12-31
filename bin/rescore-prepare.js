#!/usr/bin/env node
// rescore.yml prepare: writes <dir>/context.json and prints model=, count= and left= for $GITHUB_OUTPUT (count 0 skips the model).
// env RESCORE_SCOPE=wide is Re-check all, =list re-checks the ids in data/rescore-list.json, =filled re-scores jobs whose company info a lookup just added, =companies re-scores fingerprints only (lib/rescore.js); RESCORE_SINCE is when its first batch started.
import { fileURLToPath } from 'node:url';
import { prepareRescore } from '../lib/rescore.js';
import { fromEnv } from './d1rest.js';

const [dir] = process.argv.slice(2);
if (!dir) { console.error('usage: rescore-prepare.js <dir>'); process.exit(2); }
try {
    const { model, count, left } = await prepareRescore(fromEnv(), dir, fileURLToPath(new URL('..', import.meta.url)),
        { wide: process.env.RESCORE_SCOPE === 'wide', list: process.env.RESCORE_SCOPE === 'list', filled: process.env.RESCORE_SCOPE === 'filled', companiesOnly: process.env.RESCORE_SCOPE === 'companies', since: process.env.RESCORE_SINCE ?? '' });
    console.log(`model=${model}`);
    console.log(`count=${count}`);
    console.log(`left=${left}`);
} catch (e) { console.error(e.message); process.exit(1); }
