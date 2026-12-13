#!/usr/bin/env node
// usage: asked-block.js <kit.json> [review.json ...]: prints the questions already asked for this kit, one per line.
import fs from 'node:fs';
import { readReview, askedBlock } from '../lib/kitReview.js';

const [kitFile, ...reviewFiles] = process.argv.slice(2);
const kit = fs.existsSync(kitFile) ? JSON.parse(fs.readFileSync(kitFile, 'utf8')) : {};
const reviews = reviewFiles.filter((f) => fs.existsSync(f)).map((f) => readReview(fs.readFileSync(f, 'utf8'))).filter(Boolean);
process.stdout.write(askedBlock(kit, reviews));
