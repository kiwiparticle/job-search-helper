import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linkFor, pack, presign, unpack } from '../bin/run-files.js';

const env = { CLOUDFLARE_ACCOUNT_ID: 'acct', R2_BUCKET: 'b', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'hush', GITHUB_RUN_ID: '7' };

test('presign matches the worked example in the AWS docs', () => {
    const url = presign({
        method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1', expires: 86400,
        keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', now: new Date('2013-05-24T00:00:00Z'),
    });
    assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

test('a link is for one file of this run and never holds the secret', () => {
    const url = linkFor('PUT', 'triage-out', env);
    assert.ok(url.startsWith('https://acct.r2.cloudflarestorage.com/b/7/triage-out.tgz?'));
    assert.ok(!url.includes('hush'));
    assert.throws(() => linkFor('PUT', '../8/x', env), /bad name/);
    assert.throws(() => linkFor('DELETE', 'x', env), /bad method/);
    assert.throws(() => linkFor('GET', 'x', { ...env, R2_BUCKET: '' }), /R2_BUCKET/);
});

test('pack and unpack keep hidden files, and refuse empty folders and links', () => {
    const d = mkdtempSync(join(tmpdir(), 'rf-'));
    try {
        mkdirSync(join(d, 'in/.review'), { recursive: true });
        mkdirSync(join(d, 'empty'));
        writeFileSync(join(d, 'in/.review/a b.txt'), 'hi');
        pack(join(d, 'in'), join(d, 'f.tgz'));
        unpack(join(d, 'f.tgz'), join(d, 'out'));
        assert.equal(readFileSync(join(d, 'out/.review/a b.txt'), 'utf8'), 'hi');
        assert.throws(() => pack(join(d, 'empty'), join(d, 'e.tgz')), /nothing to upload/);
        symlinkSync('/etc/passwd', join(d, 'in/link'));
        execFileSync('tar', ['-czf', join(d, 'bad.tgz'), '-C', join(d, 'in'), '.']);
        assert.throws(() => unpack(join(d, 'bad.tgz'), join(d, 'out2')), /refused/);
    } finally { rmSync(d, { recursive: true, force: true }); }
});
