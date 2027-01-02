// What every model run's finish step shares: read the model's one JSON file, and redo a write someone else got ahead of.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Throws on a failed run or unreadable JSON, before anything is recorded, so the run can be started again.
export function readModelJson(dir, file) {
    let status = '';
    try { status = readFileSync(join(dir, 'status.txt'), 'utf8').trim(); } catch { /* none */ }
    if (status !== 'ok') throw new Error('Model run did not finish ok');
    try { return JSON.parse(readFileSync(join(dir, file), 'utf8')); } catch { throw new Error(`Model wrote no usable ${file}`); }
}

// `attempt` must read its rows itself, so a redo starts from what is stored now.
export async function retryStale(attempt, tries = 2) {
    for (let n = 1; ; n++) {
        try { return await attempt(); } catch (e) { if (!e.stale || n >= tries) throw e; }
    }
}
