#!/usr/bin/env node
// Writes a kit folder from D1, plus <dir>.export.json for kit-save.js.
import { fromEnv } from './d1rest.js';
import { exportKit } from '../lib/kits.js';

const [key, dir] = process.argv.slice(2);
if (!key || !dir) { console.error('usage: kit-export.js <key> <dir>'); process.exit(2); }
try {
    const { version } = await exportKit(fromEnv(), key, dir);
    console.log(`exported ${key} (version ${version ?? 'new'}) to ${dir}`);
} catch (e) {
    console.error(`kit-export: ${e.message}`);
    process.exit(1);
}
