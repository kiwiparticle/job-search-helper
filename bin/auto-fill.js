#!/usr/bin/env node
// usage: auto-fill.js   (trusted finish job; GH_TOKEN needs actions: write). Off unless data/search.json sets autoFillFit.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { autoFill } from '../lib/autoFill.js';
import { verticalNames } from '../lib/classify.js';
import { fromEnv } from './d1rest.js';

let minFit;
try { minFit = JSON.parse(readFileSync('data/search.json', 'utf8')).autoFillFit; } catch { /* no file: off */ }
if (![3, 4, 5].includes(minFit)) { console.log('auto-fill is off'); process.exit(0); }
const dispatch = (company, at) => execFileSync('gh', ['workflow', 'run', 'fill.yml', '-f', `company=${company}`, '-f', `at=${at}`], { stdio: 'inherit' });
const started = await autoFill(fromEnv(), { minFit, verticals: verticalNames('.'), at: new Date().toISOString(), dispatch });
console.log(`started ${started} company lookups`);
