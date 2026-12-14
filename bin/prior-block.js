#!/usr/bin/env node
// usage: prior-block.js <kit.json>: prints what the last review suggested and the owner's notes since (lib/kitReview.js priorBlock).
import fs from 'node:fs';
import { priorBlock } from '../lib/kitReview.js';

const [kitFile] = process.argv.slice(2);
process.stdout.write(fs.existsSync(kitFile) ? priorBlock(JSON.parse(fs.readFileSync(kitFile, 'utf8'))) : '');
