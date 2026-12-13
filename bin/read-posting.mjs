#!/usr/bin/env node
// kit.yml: reads the posting by script before any model tries. env URL, COMPANY, ROLE. Writes <out> (posting.md) on success.
//   read-posting.mjs <out>           the board's own API, or the page's HTML (lib/postingCheck.js readPosting)
//   read-posting.mjs <out> --render  headless Chromium, for pages drawn by JavaScript (needs `pnpm install` first)
// Exits 0 either way; no file means unread, and the kit falls back to a model fetch. Untrusted text: the model job holds no token.
import { writeFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { readPosting } from '../lib/postingCheck.js';
import { squash } from '../lib/tags.js';

const MAX = 60000;
const MIN = 400; // less is a login wall, a cookie banner or a list page, not a posting
const [out, mode] = process.argv.slice(2);
const { URL: url = '', COMPANY: company = '', ROLE: role = '' } = process.env;
if (!out || !/^https?:\/\//i.test(url)) process.exit(0);

// The page must name the role somewhere, or it isn't this posting.
const usable = (text) => text.length >= MIN && squash(text).includes(squash(role));

async function render() {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        // Some boards draw the posting inside a frame.
        const texts = await Promise.all(page.frames().map((f) => f.evaluate(() => document.body?.innerText ?? '').catch(() => '')));
        return texts.sort((a, b) => b.length - a.length)[0] ?? '';
    } finally { await browser.close(); }
}

let text = '';
try {
    if (mode === '--render') text = (await render()).trim();
    else {
        const r = await readPosting({ url, role }, { fetchImpl: fetch, lookup }, { maxChars: MAX, details: true });
        text = r.state === 'ok' ? r.text : '';
    }
} catch (e) { console.error(`read failed: ${e.message}`); }
if (usable(text)) {
    writeFileSync(out, `# ${company} — ${role}\n\n${url}\n\n${text.slice(0, MAX)}\n`);
    console.log(`read the posting (${mode === '--render' ? 'browser' : 'script'}, ${text.length} chars)`);
} else console.log(`${mode === '--render' ? 'browser' : 'script'} read nothing usable`);
