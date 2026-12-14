import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { getKit, getKitFile } from '../lib/kits.js';
import { loadThread } from '../lib/askThreads.js';
import { importKits } from '../bin/import-kits.js';

const docx = Buffer.from(Uint8Array.from({ length: 300 }, (_, i) => (i * 37) % 256));
const AT = '2026-11-02T03:04:05-05:00';

function fixture() {
    const repo = mkdtempSync(join(tmpdir(), 'import-'));
    const put = (path, body) => { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), body); };
    const meta = (company, role) => JSON.stringify({ company, role, url: '', pieces: 'resume', drafter: 'claude', postingId: 'p1', startedAt: '2026-11-01T00:00:00Z' });
    put('applications/acmehealth-swe/meta.json', meta('Acme Health', 'SWE'));
    put('applications/acmehealth-swe/kit.json', JSON.stringify({ asked: ['Rust?'] }));
    put('applications/acmehealth-swe/posting.md', '# Acme Health — SWE\n');
    put('applications/acmehealth-swe/draft-1.md', 'draft one');
    put('applications/acmehealth-swe/resume.docx', docx);
    put('applications/globex-staff/meta.json', meta('Globex', 'Staff'));
    put('applications/globex-staff/draft-1.md', "it's a draft");
    // The thread file is keyed companyKey(name) = acmehealth; the company row may be keyed acme.
    put('asks/acmehealth.json', JSON.stringify({ company: 'Acme Health', messages: [{ by: 'owner', at: '1', text: 'q' }, { by: 'claude', at: '2', text: 'a', about: 'SWE' }] }));
    put('asks/acme.json', JSON.stringify({ company: 'Acme', messages: [{ by: 'owner', at: '1', text: 'older' }] }));
    put('asks/_general.json', JSON.stringify({ company: '*', messages: [{ by: 'owner', at: '1', text: 'g' }] }));
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { env: { ...process.env, GIT_COMMITTER_DATE: AT } });
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'fixture');
    return { repo, put };
}

test('import writes kits and threads, verifies, and a rerun changes nothing', async () => {
    const db = sqliteD1();
    await applySchema(db);
    const { repo, put } = fixture();
    const quiet = { log: () => {} };
    const first = await importKits(db, repo, quiet);
    assert.deepEqual([first.kits, first.skipped, first.threads, first.mismatches], [2, 0, 3, 0]);

    const k = await getKit(db, 'acmehealth-swe');
    assert.equal(k.kit.company, 'Acme Health');
    assert.deepEqual(k.kit.state, { asked: ['Rust?'] });
    assert.deepEqual(k.files.map((f) => f.name), ['draft-1.md', 'posting.md', 'resume.docx']);
    assert.ok(k.files.every((f) => new Date(f.at).getTime() === new Date(AT).getTime()));
    assert.deepEqual(Buffer.from((await getKitFile(db, 'acmehealth-swe', 'resume.docx')).bytes), docx);
    assert.equal((await getKitFile(db, 'globex-staff', 'draft-1.md')).body, "it's a draft");
    assert.equal((await db.prepare("SELECT company_key FROM kits WHERE key = 'acmehealth-swe'").first()).company_key, 'acmehealth');

    // Keyed by file name: an ask about "Acme Health" reads acmehealth.json's thread, not acme.json's.
    assert.deepEqual((await loadThread(db, 'Acme Health')).messages.map((m) => m.text), ['q', 'a']);
    assert.equal((await loadThread(db, 'Acme Health')).messages[1].about, 'SWE');
    assert.deepEqual((await loadThread(db, 'Acme')).messages.map((m) => m.text), ['older']);
    assert.deepEqual((await loadThread(db, '*')).messages.map((m) => m.text), ['g']);

    const again = await importKits(db, repo, quiet);
    assert.deepEqual([again.kits, again.skipped, again.mismatches], [2, 2, 0]);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM ask_messages').first()).n, 4);

    // A changed file rewrites only that kit.
    put('applications/globex-staff/draft-1.md', 'new draft');
    const third = await importKits(db, repo, quiet);
    assert.deepEqual([third.skipped, third.mismatches], [1, 0]);
    assert.equal((await getKitFile(db, 'globex-staff', 'draft-1.md')).body, 'new draft');
    assert.equal((await db.prepare("SELECT version FROM kits WHERE key = 'globex-staff'").first()).version, 2);
});
