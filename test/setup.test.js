// Runs bin/setup.js in a throwaway copy. PATH holds only stubs, so it can't reach GitHub, Cloudflare or this machine's crontab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { missingOwnerFiles } from '../lib/setupSteps.js';

const src = new URL('..', import.meta.url).pathname;
const D1 = '11111111-2222-3333-4444-555555555555';

// The options are what GitHub and Cloudflare hold; every call is logged, and the create commands add to them.
function setup(t, { isPrivate = true, d1 = [], secrets = [], ghSecrets = [] } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'setup-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, 'repo'), bin = join(root, 'stubs'), log = join(root, 'log'), cron = join(root, 'crontab');
    for (const d of [join(repo, 'bin'), join(repo, 'node_modules'), bin]) mkdirSync(d, { recursive: true });
    for (const d of ['lib', 'examples', 'db']) cpSync(join(src, d), join(repo, d), { recursive: true });
    cpSync(join(src, 'bin/setup.js'), join(repo, 'bin/setup.js'));
    writeFileSync(join(repo, 'package.json'), '{"type":"module"}');
    for (const [f, v] of Object.entries({ d1, pages: [] })) writeFileSync(join(root, f), JSON.stringify(v));
    writeFileSync(cron, '');
    const answers = `#!/bin/sh
all="\${0##*/} $*"; echo "$all" >>"${log}"
case "$all" in
"git remote get-url origin") echo https://github.com/me/jobs.git;;
"git rev-list"*) echo 0;;
"crontab -l") /bin/cat "${cron}";;
"crontab -") /bin/cat >"${cron}";;
"gh repo view"*) echo ${isPrivate};;
"gh api "*/actions/runners) echo '{"runners":[{"name":"r1","status":"online"},{"name":"r2","status":"online"}]}';;
"gh api "*/actions/variables) echo '{"variables":[]}';;
"gh api "*/actions/secrets) echo '${JSON.stringify({ secrets: ghSecrets.map((name) => ({ name })) })}';;
"gh api "*search.yml/runs*) echo 1;;
"npx wrangler whoami") echo Account 0123456789abcdef0123456789abcdef;;
"npx wrangler d1 list"*) /bin/cat "${root}/d1";;
"npx wrangler d1 create"*) echo '[{"name":"job-search","uuid":"${D1}"}]' >"${root}/d1";;
"npx wrangler pages project list"*) /bin/cat "${root}/pages";;
"npx wrangler pages project create"*) echo '[{"Project Name":"job-search","Project Domains":"job-search.pages.dev"}]' >"${root}/pages";;
"npx wrangler pages secret list"*) echo '${secrets.map((n) => `  - ${n}: Value Encrypted`).join('\n')}';;
esac
`;
    for (const cmd of ['git', 'gh', 'npx', 'pnpm', 'claude', 'codex', 'which', 'crontab', 'tar']) {
        writeFileSync(join(bin, cmd), answers);
        chmodSync(join(bin, cmd), 0o755);
    }
    const run = (...args) => {
        rmSync(log, { force: true });
        const r = spawnSync(process.execPath, [join(repo, 'bin/setup.js'), ...args], { encoding: 'utf8', env: { PATH: bin, HOME: join(root, 'home') } });
        return { status: r.status, out: r.stdout + r.stderr, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] };
    };
    return { repo, run, crontab: () => readFileSync(cron, 'utf8') };
}
// The calls that change something outside the repo folder.
const changes = (calls) => calls.filter((c) => /^(npx|gh) .*\b(create|execute|put|POST|PATCH)\b|^pnpm run deploy|^crontab -$|^git (config remote|remote (rename|add))/.test(c));
const toml = (repo) => readFileSync(join(repo, 'wrangler.toml'), 'utf8');

test('setup refuses a repo that is not private, and changes nothing', (t) => {
    const { repo, run } = setup(t, { isPrivate: false });
    const r = run();
    assert.equal(r.status, 1);
    assert.match(r.out, /Refusing: origin \(me\/jobs\) is not a private GitHub repo/);
    assert.deepEqual(changes(r.calls), []);
    assert.ok(!existsSync(join(repo, 'wrangler.toml')));
});

test('setup --check on a fresh copy says what it would do and writes nothing', (t) => {
    const { repo, run } = setup(t);
    const r = run('--check');
    assert.equal(r.status, 0);
    assert.match(r.out, /would copy from examples/);
    assert.deepEqual(changes(r.calls), []);
    assert.ok(!existsSync(join(repo, 'wrangler.toml')));
});

test('setup on a fresh copy makes the files, database, project, variables and schedule; a second run makes none of them again', (t) => {
    const { repo, run, crontab } = setup(t);
    const first = run();
    assert.equal(first.status, 0, first.out);
    assert.deepEqual(missingOwnerFiles(repo), []);
    assert.match(toml(repo), new RegExp(`database_id = "${D1}"`));
    assert.ok(first.calls.some((c) => c.includes('d1 execute') && c.includes('db/schema.sql')));
    assert.ok(first.calls.some((c) => c.includes('name=JOB_SEARCH_ENABLED')));
    assert.match(crontab(), /gh workflow run schedule\.yml -R me\/jobs/);

    writeFileSync(join(repo, 'instructions.md'), 'my own rules');
    const second = run();
    assert.equal(readFileSync(join(repo, 'instructions.md'), 'utf8'), 'my own rules');
    assert.ok(!second.calls.some((c) => /d1 create|project create|^crontab -$/.test(c)), second.calls.join('\n'));
});

test('setup never takes over a database another install made with the same name', (t) => {
    const { repo, run } = setup(t, { d1: [{ name: 'job-search', uuid: 'theirs' }] });
    const r = run();
    assert.match(r.out, /a D1 database named job-search already exists/);
    assert.match(toml(repo), /REPLACE_WITH_D1_ID/);
    assert.ok(!r.calls.some((c) => /d1 (create|execute)|project create|JOB_SEARCH_ENABLED/.test(c)));
});

test('setup names a missing secret and the command to set it', (t) => {
    const { run } = setup(t, { secrets: ['GITHUB_REPO', 'OWNER_EMAIL', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'GITHUB_TOKEN'], ghSecrets: ['CLOUDFLARE_API_TOKEN'] });
    const r = run();
    assert.match(r.out, /gh secret set R2_SECRET_ACCESS_KEY -R me\/jobs/);
    assert.doesNotMatch(r.out, /gh secret set CLOUDFLARE_API_TOKEN/);
});
