#!/usr/bin/env node
// usage: review-promoted.js <jobs.json>   (rescore.yml; GH_TOKEN needs actions: write)
// Starts a normal job review for each near miss a Re-check made a lead that no run ever wrote up in full.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

let failed = 0;
for (const { company, role, url } of JSON.parse(readFileSync(process.argv[2], 'utf8'))) {
    const inputs = { workflow: 'job', job_company: company, job_role: role, job_url: url };
    try { execFileSync('gh', ['workflow', 'run', 'search.yml', ...Object.entries(inputs).flatMap(([k, v]) => ['-f', `${k}=${v}`])], { stdio: 'inherit' }); }
    catch { failed++; console.error(`could not start the review of ${role} at ${company}`); }
}
process.exit(failed ? 1 : 0);
