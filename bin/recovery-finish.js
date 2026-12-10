#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { finishRecovery, pauseRecovery } from '../lib/recovery.js';
import { fromEnv } from './d1rest.js';
import { recoveryInputs } from './recovery-input.js';

export async function runRecoveryFinish(args, env = process.env, { db, finish = finishRecovery, pause = pauseRecovery } = {}) {
    const inputs = recoveryInputs(env);
    if (args[0] === '--pause-chain') {
        if (!args[1] || !inputs.at || !inputs.ghRun) throw new Error('Missing recovery chain context');
        const result = await pause(db ?? fromEnv(env), args[1], { ...inputs, message: 'Could not launch the next batch. Continue recovery to resume.' });
        return { ...result, next: false, error: 'Recovery chain launch failed' };
    }
    const [out, ctx] = args;
    if (!out || !ctx || !inputs.at || !inputs.ghRun || !inputs.model) throw new Error('usage: RECOVERY_AT=<iso> MODEL=<id> GITHUB_RUN_ID=<id> recovery-finish.js <out> <context>');
    // A failed job cannot turn a partially written success artifact into checked postings.
    if (env.MODEL_RESULT && !['success', 'skipped'].includes(env.MODEL_RESULT)) {
        await mkdir(out, { recursive: true });
        await writeFile(`${out}/status.txt`, 'failed\n');
    }
    const result = await finish(db ?? fromEnv(env), out, ctx, { ...inputs, remainingBatches: inputs.batches });
    const { session } = recoveryInputs({ RECOVERY_SESSION: result.session });
    return { ...result, session, next: Boolean(result.next && !result.error && inputs.batches > 0) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const result = await runRecoveryFinish(process.argv.slice(2));
        console.log(`next=${result.next ? 1 : 0}\nsession=${result.session}`);
        console.error(JSON.stringify(result.progress));
        if (result.error) { console.error(result.error); process.exitCode = 1; }
    } catch (error) { console.error(error.message); process.exitCode = 1; }
}
