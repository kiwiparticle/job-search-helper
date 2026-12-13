#!/usr/bin/env node
// classify.yml finish: saves the model's verticals (lib/classify.js finishClassify). env CLASSIFY_AT names the run, MODEL is who sorted.
// Prints next=1 for $GITHUB_OUTPUT when the batch wrote verticals and companies are left for another batch.
import { finishClassify } from '../lib/classify.js';
import { fromEnv } from './d1rest.js';

const [dir, ctxDir] = process.argv.slice(2);
const { CLASSIFY_AT: at, MODEL: model, GITHUB_RUN_ID: ghRun } = process.env;
if (!dir || !ctxDir || !at || !model) { console.error('usage: CLASSIFY_AT=<iso> MODEL=<id> classify-finish.js <out dir> <context dir>'); process.exit(2); }
try {
    const r = await finishClassify(fromEnv(), dir, ctxDir, { at, model, ghRun });
    console.error(`${r.written} written, ${r.dropped} dropped, ${r.left} left`);
    console.log(`next=${r.left > 0 && r.written > 0 ? 1 : 0}`);
} catch (e) { console.error(e.message); process.exit(1); }
