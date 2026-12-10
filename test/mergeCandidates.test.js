import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const bin = new URL('../bin/merge-candidates.js', import.meta.url).pathname;

test('per-file candidates merge into candidates.json, best fit first, deduped, bad file skipped', (t) => {
    const out = mkdtempSync(join(tmpdir(), 'merge-'));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    mkdirSync(join(out, 'candidates'));
    writeFileSync(join(out, 'candidates/a.json'), JSON.stringify({ company: 'A', role: 'Staff', fit: 2 }));
    writeFileSync(join(out, 'candidates/b.json'), JSON.stringify({ company: 'B', fit: 5 }));
    writeFileSync(join(out, 'candidates/c.json'), '{ broken');
    writeFileSync(join(out, 'candidates.json'), JSON.stringify([{ company: 'a', role: 'staff', fit: 4 }, { company: 'C', fit: 3 }]));
    const r = spawnSync(process.execPath, [bin, out], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.match(r.stderr, /skipped .*c\.json/);
    const got = JSON.parse(readFileSync(join(out, 'candidates.json'), 'utf8'));
    assert.deepEqual(got.map((c) => `${c.company}:${c.fit}`), ['B:5', 'C:3', 'A:2']);
});
