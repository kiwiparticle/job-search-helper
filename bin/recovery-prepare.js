#!/usr/bin/env node
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lookup } from 'node:dns/promises';
import { prepareRecovery } from '../lib/recovery.js';
import { fromEnv } from './d1rest.js';
import { recoveryInputs } from './recovery-input.js';

export async function runRecoveryPrepare(args, env = process.env, { db, prepare = prepareRecovery, deps = { fetchImpl: fetch, lookup } } = {}) {
    const [dir] = args;
    const inputs = recoveryInputs(env);
    if (!dir || !inputs.at || !inputs.ghRun) throw new Error('usage: RECOVERY_AT=<iso> GITHUB_RUN_ID=<id> recovery-prepare.js <dir>');
    const result = await prepare(db ?? fromEnv(env), dir, fileURLToPath(new URL('..', import.meta.url)), { ...inputs, deps });
    const safe = recoveryInputs({ RECOVERY_SESSION: result.session, MODEL: result.model });
    if (!Number.isInteger(result.count) || result.count < 0 || result.count > 10) throw new Error('Invalid recovery batch size');
    return { ...result, model: safe.model, session: safe.session, batches: inputs.batches };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const result = await runRecoveryPrepare(process.argv.slice(2));
        console.log(`model=${result.model}\ncount=${result.count}\nsession=${result.session}\nbatches=${result.batches}`);
        console.error(JSON.stringify(result.progress));
    } catch (error) { console.error(error.message); process.exitCode = 1; }
}
