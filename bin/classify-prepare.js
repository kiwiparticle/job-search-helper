#!/usr/bin/env node
// classify.yml prepare: writes <dir>/context.json and prints model=, count= and left= for $GITHUB_OUTPUT (count 0 skips the model).
import { fileURLToPath } from 'node:url';
import { prepareClassify } from '../lib/classify.js';
import { fromEnv } from './d1rest.js';

const [dir] = process.argv.slice(2);
if (!dir) { console.error('usage: classify-prepare.js <dir>'); process.exit(2); }
try {
    const { model, count, left } = await prepareClassify(fromEnv(), dir, fileURLToPath(new URL('..', import.meta.url)));
    console.log(`model=${model}`);
    console.log(`count=${count}`);
    console.log(`left=${left}`);
} catch (e) { console.error(e.message); process.exit(1); }
