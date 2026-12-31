import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findLead } from './askRun.js';
import { knownBoard } from './boardSweep.js';
import { followUpName, latestFollowUp } from './followups.js';
import { companyKey } from './keys.js';
import { readPosting } from './postingCheck.js';
import { postingId } from './postingId.js';
import { loadSome } from './store.js';

const POSTING_CHARS = 8000;

// Adds what the owner's data knows to an exported kit folder: about.json (company, job write-up), and posting.md read
// live when no kit saved one. Without them the model has only a title, and every draft comes out the same.
export async function prepareFollowUp(db, repoDir, dir, { company, applicationId }, deps) {
    const key = companyKey(company);
    const c = (await loadSome(db, 'companies', [key])).get(key)?.record;
    const app = c?.applications?.find((a) => a.id === applicationId);
    if (!app) return { posting: 'no application' };
    mkdirSync(dir, { recursive: true });
    const row = app.postingId ? (await loadSome(db, 'postings', [app.postingId])).get(app.postingId)?.record : null;
    const url = row?.url || app.url;
    let posting = 'kit';
    if (!existsSync(join(dir, 'posting.md'))) {
        const got = url ? await readPosting({ ...row, role: app.role, url }, deps, { board: knownBoard(c, []), maxChars: POSTING_CHARS }) : { state: 'no link' };
        posting = got.state;
        if (got.state === 'ok' && got.text) writeFileSync(join(dir, 'posting.md'), got.text);
    }
    // Two postings can share a company and title, so the write-up must be of this one's link.
    const lead = row ? findLead(repoDir, c.name, row.leadKey) : null;
    const same = lead?.url && postingId({ url: lead.url, company: c.name, role: app.role }) === row.id;
    // A second follow-up must not repeat the first.
    const lastDraft = app.followUps?.length ? await latestFollowUp(db, followUpName(c.name, app.role, app.id)) : null;
    const about = {
        company: { name: c.name, domain: c.domain ?? '', facts: c.facts ?? '' },
        ...(same && lead.overview && { job: { overview: lead.overview } }),
        ...(app.followUps?.length && { followUpsSent: app.followUps.map((t) => t.slice(0, 10)), ...(lastDraft && { lastDraft }) }),
    };
    writeFileSync(join(dir, 'about.json'), `${JSON.stringify(about, null, 2)}\n`);
    return { posting, writeUp: Boolean(about.job) };
}
