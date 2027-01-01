#!/usr/bin/env node
// rescore.yml finish: saves the model's re-scores (lib/rescore.js finishRescore). env RESCORE_AT names the run, MODEL is who scored.
// Prints next=1 for $GITHUB_OUTPUT when a Re-check all batch saved scores and jobs are left for another batch; the summary goes to stderr.
// With REVIEWS_FILE set, writes the new leads that still need a write-up there and prints reviews=1 (bin/review-promoted.js).
import { lookup } from 'node:dns/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { finishRescore } from '../lib/rescore.js';
import { loadFilter } from '../lib/sweepFilter.js';
import { findWriteUp, isFullWriteUp } from '../lib/writeUp.js';
import { fromEnv } from './d1rest.js';

const [dir, ctxDir] = process.argv.slice(2);
const { RESCORE_AT: at, MODEL: model, GITHUB_RUN_ID: ghRun, REVIEWS_FILE: reviews } = process.env;
const load = (run) => { try { return JSON.parse(readFileSync(`runs/${run}/report.json`, 'utf8')); } catch { return null; } };
const writtenUp = async (posting) => isFullWriteUp((await findWriteUp(posting, load)).lead);
if (!dir || !ctxDir || !at || !model) { console.error('usage: RESCORE_AT=<iso> MODEL=<id> rescore-finish.js <out dir> <context dir>'); process.exit(2); }
try {
    const r = await finishRescore(fromEnv(), dir, ctxDir, { at, model, ghRun, deps: { fetchImpl: fetch, lookup }, filter: loadFilter(process.cwd()), writtenUp });
    console.error(`${r.changed} changed, ${r.unchanged} unchanged, ${r.rewritten} fingerprints rewritten, ${r.skipped} skipped, ${r.dropped} dropped`);
    console.log(`next=${r.left > 0 && r.changed + r.unchanged > 0 ? 1 : 0}`);
    if (reviews && r.toReview) { writeFileSync(reviews, JSON.stringify(r.toReview)); console.log('reviews=1'); }
} catch (e) { console.error(e.message); process.exit(1); }
