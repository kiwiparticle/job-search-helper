#!/usr/bin/env node
// usage: kit-note.js <kit.json> <piece>, note in $NOTE: records the owner's rewrite note on the kit (lib/kitReview.js addOwnerNote).
import fs from 'node:fs';
import { addOwnerNote } from '../lib/kitReview.js';

const [kitFile, piece] = process.argv.slice(2);
const note = process.env.NOTE ?? '';
if (!note.trim()) process.exit(0);
const kit = fs.existsSync(kitFile) ? JSON.parse(fs.readFileSync(kitFile, 'utf8')) : {};
fs.writeFileSync(kitFile, JSON.stringify(addOwnerNote(kit, piece, note, new Date().toISOString()), null, 2) + '\n');
