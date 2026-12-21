#!/usr/bin/env node
// usage: thin-reviews.js <outDir>            prints the prompt that sends thin write-ups back; nothing when none are thin
//        thin-reviews.js <outDir> <backup>   after the rewrite: puts back every file it broke, shrank or had no business touching
// Sonnet's write-ups shrink to "Thin identity." in a long run. run-model.sh resumes the same session once, while it
// still has the postings it read.
import { existsSync, readdirSync, readFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanAssessment } from '../lib/assessment.js';

// Characters across for, against and unknown. A 1-3 role run has a median near 660, a 20+ role run near 70.
const THIN = 300;

const [out, backup] = process.argv.slice(2);
const dir = join(out, 'candidates');
const read = (path) => {
    try { const c = JSON.parse(readFileSync(path, 'utf8')); return c && typeof c === 'object' && !Array.isArray(c) ? c : null; } catch { return null; }
};
const size = (c) => Object.values(cleanAssessment(c.assessment) ?? {}).flat().join('').length;
const isThin = (c) => Boolean(c) && c.verdict !== 'Skip' && size(c) < THIN;
const files = (d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.json')).sort() : []);

if (backup) {
    for (const f of files(backup)) {
        const was = read(join(backup, f));
        const now = read(join(dir, f));
        const better = isThin(was) && now && now.company === was.company && now.role === was.role && now.url === was.url && size(now) > size(was);
        if (!better) copyFileSync(join(backup, f), join(dir, f));
    }
} else {
    const thin = files(dir).filter((f) => isThin(read(join(dir, f))));
    if (thin.length) console.log(`These write-ups are too thin for the owner to decide from:

${thin.map((f) => `- ${join(dir, f)}`).join('\n')}

Rewrite the \`assessment\` in each file, in place: 2-5 items under each of \`for\`, \`against\` and \`unknown\`, each one or two full sentences with its evidence, as the brief asked. "Thin identity." is not an item. "It is a small brand run by a parent company, and the site names no founders or team" is.
Use what you already read. If you never read a posting's stack, duties or level, open that posting once now and fill the checks that say "not verified". Don't pad and don't guess: what you can't find goes under \`unknown\` as something to ask.
Keep \`company\`, \`role\` and \`url\` exactly as they are. Change the verdict, fit or pay only if something you read now changes them. Don't touch any other file, and don't start new searches.`);
}
