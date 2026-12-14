// usage: log-usage.js <runner> <model> <task> <log> <status> <startMs>
// Appends what one model run used to the machine's usage log (lib/modelUsage.js). run-model.sh calls it and ignores failures.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { parseLog, usageLog } from '../lib/modelUsage.js';

const [runner, model, task, logFile, status, startMs] = process.argv.slice(2);
let log = '';
try { log = readFileSync(logFile, 'utf8'); } catch { /* no log: still count the run */ }
const row = {
    id: randomUUID(),
    at: new Date().toISOString(),
    runner, model, task, status,
    durationMs: Date.now() - Number(startMs),
    ...(process.env.GITHUB_RUN_ID && { ghRun: process.env.GITHUB_RUN_ID }),
    tokens: null,
    ...parseLog(runner, log),
};
const file = usageLog(process.env, homedir());
mkdirSync(dirname(file), { recursive: true });
appendFileSync(file, `${JSON.stringify(row)}\n`);
