#!/usr/bin/env node
// Saves a kit folder to D1. Exit 75 when the kit moved since export: finish redoes export, apply, save.
import { fromEnv } from './d1rest.js';
import { saveKit } from '../lib/kits.js';

const args = process.argv.slice(2);
const replace = args.includes('--replace');
const [key, dir] = args.filter((a) => a !== '--replace');
if (!key || !dir) { console.error('usage: kit-save.js <key> <dir> [--replace]'); process.exit(2); }
try {
    await saveKit(fromEnv(), key, dir, { replace });
    console.log(`saved ${key}`);
} catch (e) {
    console.error(`kit-save: ${e.message}`);
    process.exit(e.stale ? 75 : 1);
}
