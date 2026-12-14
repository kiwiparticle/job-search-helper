import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sqliteD1, applySchema } from './sqliteD1.js';
import { saveKit } from '../lib/kits.js';
import { appendMessages } from '../lib/askThreads.js';
import { onRequestGet as kits } from '../functions/api/kits.js';
import { onRequestGet as kit } from '../functions/api/kit.js';
import { onRequestGet as kitFile } from '../functions/api/kit-file.js';
import { onRequestGet as thread } from '../functions/api/thread.js';

const KEY = 'acme-staff';
const docx = Uint8Array.from({ length: 50 }, (_, i) => i * 5);
async function seeded() {
    const db = sqliteD1();
    await applySchema(db);
    const dir = join(mkdtempSync(join(tmpdir(), 'kapi-')), 'kit');
    mkdirSync(dir);
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ company: 'Acme', role: 'Staff', postingId: 'p1' }));
    writeFileSync(join(dir, 'draft-1.md'), '# Draft');
    writeFileSync(join(dir, 'kit.json'), '{"rounds":1}');
    writeFileSync(join(dir, 'resume.docx'), docx);
    await saveKit(db, KEY, dir);
    return db;
}
const get = (fn, db, path) => fn({ request: new Request(`https://x.example${path}`), env: { DB: db } });

test('kits lists, optionally by company', async () => {
    const db = await seeded();
    assert.equal((await (await get(kits, db, '/api/kits')).json()).length, 1);
    assert.equal((await (await get(kits, db, '/api/kits?company=acme')).json()).length, 1);
    assert.equal((await (await get(kits, db, '/api/kits?company=other')).json()).length, 0);
});

test('kit returns the kit and files; missing is 404 "No such kit."; bad key is 400', async () => {
    const db = await seeded();
    const body = await (await get(kit, db, `/api/kit?key=${KEY}`)).json();
    assert.equal(body.kit.key, KEY);
    assert.deepEqual(body.files.map((f) => f.name), ['draft-1.md', 'resume.docx']);
    const miss = await get(kit, db, '/api/kit?key=nope');
    assert.equal(miss.status, 404);
    assert.deepEqual(await miss.json(), { error: 'No such kit.' });
    assert.equal((await get(kit, db, '/api/kit?key=../x')).status, 400);
    assert.equal((await get(kit, db, '/api/kit')).status, 400);
});

test('kit-file serves text, json and docx bytes; 404 and 400', async () => {
    const db = await seeded();
    const md = await get(kitFile, db, `/api/kit-file?key=${KEY}&name=draft-1.md`);
    assert.equal(md.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(await md.text(), '# Draft');
    const js = await get(kitFile, db, `/api/kit-file?key=${KEY}&name=kit.json`);
    assert.equal(js.status, 404); // kit.json is state, not a file row
    const d = await get(kitFile, db, `/api/kit-file?key=${KEY}&name=resume.docx`);
    assert.equal(d.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.match(d.headers.get('content-disposition'), /^attachment/);
    assert.deepEqual(new Uint8Array(await d.arrayBuffer()), docx);
    for (const r of [md, d]) {
        assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(r.headers.get('content-security-policy'), "sandbox; default-src 'none'");
        assert.equal(r.headers.get('cache-control'), 'no-store');
    }
    assert.equal((await get(kitFile, db, `/api/kit-file?key=${KEY}&name=nope.md`)).status, 404);
    assert.equal((await get(kitFile, db, `/api/kit-file?key=${KEY}&name=..%2Fx`)).status, 400);
});

test('thread reads D1; empty when none; no company is 400', async () => {
    const db = await seeded();
    await appendMessages(db, 'Acme', [{ by: 'owner', text: 'hi', at: 'T' }]);
    assert.equal((await (await get(thread, db, '/api/thread?company=Acme')).json()).messages.length, 1);
    assert.deepEqual(await (await get(thread, db, '/api/thread?company=Zed')).json(), { company: 'Zed', messages: [] });
    assert.equal((await get(thread, db, '/api/thread')).status, 400);
});
