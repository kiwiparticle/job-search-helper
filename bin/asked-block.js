#!/usr/bin/env node
// usage: asked-block.js [--changes] <kit.json> [review.json ...]: prints the questions already asked for this kit, one per line,
// or with --changes the changes those reviews suggest.
import fs from 'node:fs';
import { readReview, askedBlock, suggestedBlock } from '../lib/kitReview.js';

const args = process.argv.slice(2);
const changes = args[0] === '--changes' && args.shift();
const [kitFile, ...reviewFiles] = args;
const kit = fs.existsSync(kitFile) ? JSON.parse(fs.readFileSync(kitFile, 'utf8')) : {};
const reviews = reviewFiles.filter((f) => fs.existsSync(f)).map((f) => readReview(fs.readFileSync(f, 'utf8'))).filter(Boolean);
process.stdout.write(changes ? suggestedBlock(reviews) : askedBlock(kit, reviews));
