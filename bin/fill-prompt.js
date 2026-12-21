#!/usr/bin/env node
// usage: REPO=<dir> fill-prompt.js <promptFile>: prints the prompt with {{NAME}} filled from the environment, else the profile.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadProfile, profileSlots, fillSlots } from '../lib/profile.js';

let slots;
try {
    slots = profileSlots(loadProfile(process.env.REPO || '.'));
} catch (e) {
    console.error(e.message);
    process.exit(1);
}
const text = readFileSync(process.argv[2], 'utf8');
// One guide for every prompt that asks the owner questions, from the same prompts folder.
if (text.includes('{{QUESTION_FORMATS}}')) slots.QUESTION_FORMATS = readFileSync(join(dirname(process.argv[2]), 'question-formats.md'), 'utf8').trim();
process.stdout.write(fillSlots(text, slots));
