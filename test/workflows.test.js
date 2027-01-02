import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../.github/workflows/', import.meta.url);

// Job-level `if` text: the line after `    if:` plus any more-indented continuation lines.
function jobIfs(text) {
    const lines = text.split('\n');
    const start = lines.findIndex(l => l === 'jobs:');
    const jobs = [];
    for (const l of lines.slice(start + 1)) {
        if (/^ {2}[\w-]+:\s*$/.test(l)) jobs.push({ name: l.trim(), ifText: '' });
        else if (jobs.length && /^ {4}if:/.test(l)) { jobs.at(-1).ifText = l; jobs.at(-1).done = false; }
        else if (jobs.length && jobs.at(-1).ifText && /^ {5,}\S/.test(l) && !jobs.at(-1).done) jobs.at(-1).ifText += ' ' + l.trim();
        else if (jobs.length && /^ {4}\S/.test(l)) jobs.at(-1).done = true;
    }
    return jobs;
}

for (const f of readdirSync(dir).filter(f => f.endsWith('.yml'))) {
    test(`${f}: every job is gated, no pull_request`, () => {
        const text = readFileSync(new URL(f, dir), 'utf8');
        assert.ok(!text.includes('pull_request'));
        const jobs = jobIfs(text);
        assert.ok(jobs.length > 0);
        for (const j of jobs) assert.ok(j.ifText.includes("vars.JOB_SEARCH_ENABLED == 'true'"), `${f} ${j.name}`);
        // A column-0 line under jobs: (say, inside a multi-line shell string) ends the YAML block and GitHub rejects the file.
        const body = text.slice(text.indexOf('\njobs:') + 6).split('\n');
        assert.deepEqual(body.filter((l) => /^[^ #]/.test(l)), [], `${f}: unindented line under jobs:`);
    });
}

// Each job's text, from its `  name:` line to the next job.
function jobBlocks(text) {
    const body = text.slice(text.indexOf('\njobs:') + 6);
    return Object.fromEntries(body.split(/\n(?= {2}[\w-]+:\s*$)/m).filter((b) => b.trim()).map((b) => [b.trim().split(':')[0], b]));
}

const d1Runs = ['kit.yml', 'kit-review.yml', 'kit-revise.yml', 'kit-add.yml', 'followup.yml', 'ask.yml'];
for (const f of d1Runs) {
    test(`${f}: writes D1, never pushes`, () => {
        const text = readFileSync(new URL(f, dir), 'utf8');
        assert.ok(!/git (push|commit)/.test(text), f);
        assert.ok(!text.includes('contents: write'), f);
        const jobs = jobBlocks(text);
        if (f !== 'kit.yml' && f !== 'ask.yml') {
            assert.match(jobs.prepare, /CLOUDFLARE_API_TOKEN/);
            assert.match(jobs.model, /needs: prepare/);
        }
        assert.match(jobs.finish, /CLOUDFLARE_API_TOKEN/);
        // Actions runs bash -e: a bare `node bin/kit-save.js` returning 75 would end the step before the retry.
        for (const l of text.split('\n').filter((l) => l.includes('bin/kit-save.js'))) assert.match(l, /\bif node bin\/kit-save\.js /, `${f}: ${l.trim()}`);
    });
}

for (const f of readdirSync(dir).filter(f => f.endsWith('.yml'))) {
    test(`${f}: no job that runs a model is given a secret or token`, () => {
        const text = readFileSync(new URL(f, dir), 'utf8');
        const models = Object.entries(jobBlocks(text)).filter(([, block]) => /run-model\.sh/.test(block));
        const given = /secrets[.[]|secrets: inherit|github\.token|CLOUDFLARE|D1_DATABASE_ID|R2_/;
        for (const [id, block] of models) assert.doesNotMatch(block, given, `${f} ${id}`);
        // An env above `jobs:` reaches every job.
        if (models.length) assert.doesNotMatch(text.slice(0, text.indexOf('\njobs:')), given, `${f}: workflow level`);
    });
}

// pandoc reads model-written markdown; the token must not be in its env.
for (const f of ['kit.yml', 'kit-revise.yml', 'kit-add.yml']) {
    test(`${f}: render-kit.sh runs without the Cloudflare token`, () => {
        const calls = readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => l.includes('bin/render-kit.sh'));
        assert.ok(calls.length);
        for (const l of calls) assert.match(l, /env -u CLOUDFLARE_API_TOKEN bin\/render-kit\.sh/, `${f}: ${l.trim()}`);
    });
}

for (const f of readdirSync(dir).filter(f => f.endsWith('.yml'))) {
    test(`${f}: no GitHub artifacts (the storage quota is too small)`, () => {
        assert.ok(!/(upload|download)-artifact@/.test(readFileSync(new URL(f, dir), 'utf8')));
    });
}
