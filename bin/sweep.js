#!/usr/bin/env node
// Script only, no model: lists new senior roles on tracked companies' own boards and on remote-job boards (lib/feeds.js),
// and saves them unjudged.
import { lookup } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { fromEnv } from './d1rest.js';
import { loadAll, writeRows } from '../lib/store.js';
import { sweepBoards } from '../lib/boardSweep.js';
import { sweepPostings } from '../lib/sweepPostings.js';
import { loadFilter, dropWords, roleTest } from '../lib/sweepFilter.js';
import { fetchFeeds, feedRows, FEEDS, intakeAudit, loadFeedConfig } from '../lib/feeds.js';

export async function run(db, { now, fetchImpl = fetch, lookup: dns = lookup, repoDir = fileURLToPath(new URL('..', import.meta.url)), filter = loadFilter(repoDir), drop = dropWords(repoDir), ghRun = process.env.GITHUB_RUN_ID, feeds = FEEDS, feedConfig = loadFeedConfig(repoDir) }) {
    const run = `${now.slice(0, 10)}-sweep-${now.slice(11, 16).replace(':', '')}`;
    const feedRoles = await fetchFeeds({ fetchImpl, lookup: dns, isRole: roleTest(filter), env: process.env }, feeds, feedConfig);
    for (let attempt = 1; ; attempt++) {
        const companies = (await loadAll(db, 'companies')).map((r) => r.record);
        const rows = await loadAll(db, 'postings');
        const postings = rows.map((r) => r.record);
        const results = await sweepBoards({ companies, postings, dormant: true, drop, isRole: roleTest(filter) }, { fetchImpl, lookup: dns });
        const versions = new Map(rows.map((r) => [r.id, r.version]));
        const boardRows = sweepPostings({ companies, postings, results, run, filter });
        const fed = feedRows({ companies, postings: [...postings, ...boardRows], roles: feedRoles, run, filter, drop, isRole: roleTest(filter) });
        const changes = [...boardRows, ...fed.postings].map((record) => ({ id: record.id, version: versions.get(record.id) ?? null, record }));
        const added = changes.filter((c) => c.version === null).length;
        const audits = [fed.intake, ...results.map((r) => r.intake)];
        const intake = intakeAudit(audits.flatMap((a) => a.sources), audits.flatMap((a) => a.rejected), audits.some((a) => a.truncated));
        const summary = `${results.length} boards · ${feedRoles.length} feed roles · ${added} new roles · ${fed.companies.length} new companies · ${changes.length - added} touched · ${intake.counts.rejected} rejected · ${intake.counts.invalid} invalid · ${intake.counts.failed} failed sources · ${intake.counts.partial} partial sources`;
        try {
            await writeRows(db, { companies: fed.companies.map((c) => ({ id: c.key, version: null, record: c })), postings: changes, finishedRun: { run: `sweep:${now}`, at: now, result: { ghRun, summary, intake } } });
        } catch (e) {
            if (e.stale && attempt < 3) continue;
            throw e;
        }
        console.log(`sweep: ${summary}`);
        return changes;
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    await run(fromEnv(), { now: new Date().toISOString() });
}
