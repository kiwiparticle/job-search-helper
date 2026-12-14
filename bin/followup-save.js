#!/usr/bin/env node
// Saves a follow-up draft to D1 as the next followup-N for the application.
import { readFileSync } from 'node:fs';
import { fromEnv } from './d1rest.js';
import { saveFollowUp } from '../lib/followups.js';

const [id, file] = process.argv.slice(2);
if (!id || !file) { console.error('usage: followup-save.js <id> <file>'); process.exit(2); }
try {
    // 20,000 bytes as the workflow's old `head -c`; a cut mid-character becomes U+FFFD, same as before.
    const body = readFileSync(file).subarray(0, 20000).toString('utf8');
    console.log(`saved followup-${await saveFollowUp(fromEnv(), id, body, new Date().toISOString())}`);
} catch (e) {
    console.error(`followup-save: ${e.message}`);
    process.exit(1);
}
