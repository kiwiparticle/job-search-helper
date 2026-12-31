#!/usr/bin/env node
// followup.yml prepare: adds about.json, and the live posting when the kit has none, to an exported kit folder.
import { lookup } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { prepareFollowUp } from '../lib/followupRun.js';
import { fromEnv } from './d1rest.js';

const [dir] = process.argv.slice(2);
const { COMPANY: company, APP_ID: applicationId } = process.env;
if (!dir || !company) { console.error('usage: COMPANY=… APP_ID=… followup-prepare.js <dir>'); process.exit(2); }
try {
    const { posting, writeUp } = await prepareFollowUp(fromEnv(), fileURLToPath(new URL('..', import.meta.url)), dir, { company, applicationId }, { fetchImpl: fetch, lookup });
    console.log(`posting: ${posting}, write-up: ${writeUp ? 'yes' : 'no'}`);
} catch (e) { console.error(`followup-prepare: ${e.message}`); process.exit(1); }
