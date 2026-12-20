import test from 'node:test';
import assert from 'node:assert/strict';
import { FEEDS, feedRows, fetchFeeds, hnRole, loadFeedConfig, where } from '../lib/feeds.js';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankCompany } from '../lib/companies.js';
import { roleTest } from '../lib/sweepFilter.js';

const isRole = roleTest(null);
const filter = { version: 1, titleMust: [], titleMustNot: ['Backend'], titleNonSoftware: [], softwareWords: [], levels: [], locations: ['us', 'usa', 'worldwide', 'remote'] };
const role = (id, company, title, location = 'USA') => ({ id, company, title, url: `https://x.test/${id}`, location, feed: 'Remote OK' });
const run = '2026-12-10-sweep-0400';

test('where drops "remote" and keeps the restriction', () => {
    assert.equal(where('REMOTE (US; East Coast)'), '(US; East Coast)');
    assert.equal(where('Japan - Remote'), 'Japan');
    assert.equal(where(''), 'Remote');
});

test('hnRole reads remote comments only', () => {
    assert.deepEqual(hnRole({ id: 7, text: 'Acme (Series A) | Senior Frontend Engineer | REMOTE (US) | Full-time<p>We build...' }, isRole),
        { id: 'hn:7', company: 'Acme', title: 'Senior Frontend Engineer', url: 'https://news.ycombinator.com/item?id=7', location: '(US)' });
    assert.equal(hnRole({ id: 8, text: 'Shepherd | ONSITE | San Francisco, CA<p>...' }, isRole), null);
    assert.equal(hnRole({ id: 9, text: 'Coveo | Multiple roles | Remote<p>...' }, isRole), null);
});

test('feedRows adds passing roles unjudged, with new companies, once', () => {
    const ruled = { ...blankCompany('Nope'), stance: 'Ruled out' };
    const known = { ...blankCompany('Known'), stance: 'Watching' };
    const roles = [
        role('a', 'Newco', 'Senior Frontend Engineer'),
        role('b', 'Newco', 'Senior Frontend Engineer'), // same lead on another feed
        role('c', 'Backco', 'Backend Engineer'), // filter rejects: no company row either
        role('d', 'Nope', 'Senior Engineer'),
        role('e', 'Known', 'Staff Engineer', 'Germany'),
        role('f', 'Known', 'Staff Engineer'),
        role('g', 'Newco', 'Junior Developer'),
    ];
    const out = feedRows({ companies: [ruled, known], postings: [], roles, run, filter, drop: ['junior'], isRole });
    assert.deepEqual(out.companies.map((c) => [c.key, c.stance]), [['newco', '']]);
    assert.deepEqual(out.postings.map((p) => [p.id, p.companyKey, p.modelSays, p.source, p.feed]), [['a', 'newco', '', 'sweep', 'Remote OK'], ['f', 'known', '', 'sweep', 'Remote OK']]);
    const again = feedRows({ companies: [ruled, known, ...out.companies], postings: out.postings, roles, run, filter, drop: ['junior'], isRole });
    assert.deepEqual(again, { companies: [], postings: [] });
    const later = feedRows({ companies: [ruled, known, ...out.companies], postings: out.postings, roles, run: '2026-12-11-sweep-0400', filter, drop: ['junior'], isRole });
    assert.deepEqual(later.postings.map((p) => [p.id, p.lastRun]), [['a', '2026-12-11-sweep-0400'], ['f', '2026-12-11-sweep-0400']]);
});

test('fetchFeeds reads We Work Remotely RSS and survives a dead feed', async () => {
    const rss = '<rss><item><title>Acme &amp; Co: Senior Full-Stack Engineer</title><region>USA Only</region><guid>https://weworkremotely.com/remote-jobs/acme</guid></item></rss>';
    const deps = { fetchImpl: async (u) => (u.includes('weworkremotely') ? { status: 200, headers: new Headers(), text: async () => rss } : { status: 500, headers: new Headers() }), lookup: async () => [{ address: '8.8.8.8' }], isRole };
    const got = await fetchFeeds(deps, { 'We Work Remotely': FEEDS['We Work Remotely'], 'Remote OK': FEEDS['Remote OK'] });
    assert.equal(got.length, 2); // two category feeds, same fake body
    assert.deepEqual(got[0], { id: got[0].id, company: 'Acme & Co', title: 'Senior Full-Stack Engineer', url: 'https://weworkremotely.com/remote-jobs/acme', location: 'USA Only', feed: 'We Work Remotely' });
});

test('feed audit distinguishes empty, failed, malformed and partial sources', async () => {
    const deps = { fetchImpl: async (u) => u.includes('remoteok') ? { status: 500, headers: new Headers() } : json({ jobs: [] }), lookup: async () => [{ address: '8.8.8.8' }], isRole };
    const got = await fetchFeeds(deps, { Empty: async () => [], Dead: FEEDS['Remote OK'], Broken: async () => { throw Error('bad'); }, Remotive: FEEDS.Remotive });
    assert.deepEqual(got.intake.sources.map((s) => [s.name, s.status]), [['Empty', 'completed'], ['Dead', 'failed'], ['Broken', 'failed'], ['Remotive', 'completed']]);
    const malformed = await fetchFeeds({ ...deps, fetchImpl: async () => json({ error: 'not jobs' }) }, { Remotive: FEEDS.Remotive });
    assert.equal(malformed.intake.sources[0].status, 'failed');
    let calls = 0;
    const partial = await fetchFeeds({ ...deps, fetchImpl: async () => ++calls === 1 ? { status: 200, headers: new Headers(), text: async () => '<rss><item><title>Acme: Senior Engineer</title><guid>https://x.test/1</guid></item></rss>' } : { status: 500, headers: new Headers() } }, { WWR: FEEDS['We Work Remotely'] });
    assert.equal(partial.length, 1);
    assert.equal(partial.intake.sources[0].status, 'partial');
});
const json = (body) => ({ status: 200, headers: new Headers(), json: async () => body });

test('feed audit keeps rejected listings without making company rows and caps samples without losing counts', () => {
    const roles = Array.from({ length: 205 }, (_, i) => role(`noise${i}`, 'Noise', 'Sales Manager'));
    roles.push(role('yes', 'Acme', 'Programmer/Analyst III'));
    const got = feedRows({ companies: [], postings: [], roles, run, filter: null, isRole });
    assert.deepEqual(got.companies.map((c) => c.name), ['Acme']);
    assert.equal(got.intake.counts.rejected, 205);
    assert.equal(got.intake.rejected.length, 200);
    assert.equal(got.intake.truncated, true);
    assert.deepEqual(got.intake.rejected[0], { company: 'Noise', title: 'Sales Manager', url: 'https://x.test/noise0', source: 'Remote OK', reason: 'title does not match role intake' });
});

test('a failed category after a successful empty feed is partial, not failed or completed', async () => {
    let calls = 0;
    const got = await fetchFeeds({ fetchImpl: async () => ++calls === 1 ? { status: 200, headers: new Headers(), text: async () => '<rss></rss>' } : { status: 500, headers: new Headers() }, lookup: async () => [{ address: '8.8.8.8' }] }, { WWR: FEEDS['We Work Remotely'] });
    assert.equal(got.length, 0);
    assert.equal(got.intake.sources[0].status, 'partial');
});

test('feed audit counts invalid listings while retaining their valid neighbors', async () => {
    const got = await fetchFeeds({ fetchImpl: async () => json({ jobs: [null, { id: 1, company_name: 'Acme', title: 'Senior Engineer', url: 'https://x.test/1' }] }), lookup: async () => [{ address: '8.8.8.8' }] }, { Remotive: FEEDS.Remotive });
    assert.equal(got.length, 1);
    assert.equal(got.intake.sources[0].status, 'partial');
    assert.equal(got.intake.sources[0].received, 2);
    assert.equal(got.intake.sources[0].invalid, 1);
});

const configDir = (text) => {
    const dir = mkdtempSync(join(tmpdir(), 'feeds-'));
    if (text !== undefined) { mkdirSync(join(dir, 'data')); writeFileSync(join(dir, 'data/feeds.json'), text); }
    return dir;
};

test('loadFeedConfig: a missing or broken file reads as engine defaults', () => {
    for (const text of [undefined, '{', '[]', '"x"']) {
        const c = loadFeedConfig(configDir(text));
        assert.deepEqual([[...c.on], [...c.off], c.words, c.aiBoards], [[], [], null, null], String(text));
    }
});

test('loadFeedConfig keeps only non-empty strings and caps words at 15', () => {
    const c = loadFeedConfig(configDir(JSON.stringify({ on: ['X', 3], off: ['Y', ''], words: ['vue', 3, '', ' cad ', ...Array.from({ length: 16 }, (_, i) => `w${i}`)] })));
    assert.deepEqual([...c.on], ['X']);
    assert.deepEqual([...c.off], ['Y']);
    assert.deepEqual(c.words, ['vue', 'cad', 'w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9', 'w10', 'w11', 'w12']);
});

test('fetchFeeds: a feed turned off reads off and is never called', async () => {
    let called = 0;
    const deps = { fetchImpl: async () => json({}), lookup: async () => [{ address: '8.8.8.8' }], isRole };
    const config = { on: new Set(), off: new Set(['B']), words: null, aiBoards: null };
    const got = await fetchFeeds(deps, { A: async () => [], B: async () => { called++; return []; } }, config);
    assert.deepEqual(got.intake.sources.map((s) => [s.name, s.status]), [['A', 'completed'], ['B', 'off']]);
    assert.equal(called, 0);
});

test('Himalayas searches the configured words, or its own five without any', async () => {
    const asked = [];
    const deps = { fetchImpl: async (u) => { asked.push(new URL(u).searchParams.get('q')); return json({ jobs: [] }); }, lookup: async () => [{ address: '8.8.8.8' }], isRole };
    await fetchFeeds(deps, { Himalayas: FEEDS.Himalayas }, { on: new Set(), off: new Set(), words: ['cad'], aiBoards: null });
    assert.deepEqual(asked, ['cad']);
    asked.length = 0;
    await fetchFeeds(deps, { Himalayas: FEEDS.Himalayas });
    assert.deepEqual(asked, ['frontend', 'full stack', 'typescript', 'vue', 'javascript']);
});

test('Himalayas keeps its own copy of the posting, pay first, since its job pages answer 403', async () => {
    const job = { guid: 'https://himalayas.app/companies/x/jobs/dev', title: 'Senior Developer', companyName: 'X', locationRestrictions: ['USA'], minSalary: 150000, maxSalary: 180000, currency: 'USD', salaryPeriod: 'annual', description: '<p>Vue &amp; <b>TypeScript</b></p>' };
    const deps = { fetchImpl: async () => json({ jobs: [job] }), lookup: async () => [{ address: '8.8.8.8' }], isRole };
    const [got] = await fetchFeeds(deps, { Himalayas: FEEDS.Himalayas }, { on: new Set(), off: new Set(), words: ['vue'], aiBoards: null });
    assert.equal(got.text, 'Pay: 150000–180000 USD annual\nVue & TypeScript');
    const out = feedRows({ companies: [], postings: [], roles: [{ ...got, id: 'h1' }], run, filter, isRole });
    assert.equal(out.postings[0].feedText, got.text);
    const older = { ...out.postings[0], feedText: undefined, lastRun: '2026-01-01-sweep-0400' };
    assert.equal(feedRows({ companies: out.companies, postings: [older], roles: [{ ...got, id: 'h1' }], run, filter, isRole }).postings[0].feedText, got.text); // filled in on the daily touch
});

const net = (fetchImpl, extra = {}) => ({ fetchImpl, lookup: async () => [{ address: '8.8.8.8' }], isRole, ...extra });
const cfg = (words = null, on = []) => ({ on: new Set(on), off: new Set(), words, aiBoards: null });

test('4dayweek searches each word for remote US engineering roles', async () => {
    const asked = [];
    const fetchImpl = async (u) => {
        asked.push(u);
        return json({ data: [{ id: 'uuid-1', title: 'Senior Frontend Engineer', url: 'https://4dayweek.io/job/senior-frontend-engineer-x', work_arrangement: 'remote', locations: [{ country: 'United States' }], company: { name: 'Acme' }, stack: [{ name: 'Vue' }, { name: 'Node' }], description: '<p>Build the editor.</p>' }], has_more: false });
    };
    const got = await fetchFeeds(net(fetchImpl), { '4dayweek': FEEDS['4dayweek'] }, cfg(['vue', 'cad']));
    assert.equal(asked.length, 2);
    const q = new URL(asked[0]).searchParams;
    assert.deepEqual([q.get('q'), q.get('category'), q.get('work_arrangement'), q.get('country'), q.get('limit')], ['vue', 'engineering', 'remote', 'United States', '100']);
    assert.deepEqual(got[0], { id: '4dayweek:uuid-1', company: 'Acme', title: 'Senior Frontend Engineer', url: 'https://4dayweek.io/job/senior-frontend-engineer-x', location: 'United States', text: 'Stack: Vue, Node\nBuild the editor.', feed: '4dayweek' });
    assert.equal(got.intake.sources[0].status, 'completed');
});

test('4dayweek: more results than a page is partial, a bad shape is failed', async () => {
    const more = await fetchFeeds(net(async () => json({ data: [], has_more: true })), { '4dayweek': FEEDS['4dayweek'] }, cfg(['vue']));
    assert.equal(more.intake.sources[0].status, 'partial');
    const bad = await fetchFeeds(net(async () => json({ error: 'nope' })), { '4dayweek': FEEDS['4dayweek'] }, cfg(['vue']));
    assert.equal(bad.intake.sources[0].status, 'failed');
});

test('Adzuna asks remote-only searches with the key, and is skipped without one', async () => {
    const asked = [];
    const fetchImpl = async (u) => {
        asked.push(new URL(u));
        return json({ count: 1, results: [{ id: '42', title: 'Staff Software Engineer', company: { display_name: 'Acme' }, location: { display_name: 'US' }, redirect_url: 'https://www.adzuna.com/details/42' }] });
    };
    const env = { ADZUNA_APP_ID: 'id1', ADZUNA_APP_KEY: 'key1' };
    const got = await fetchFeeds(net(fetchImpl, { env }), { Adzuna: FEEDS.Adzuna }, cfg(['three.js']));
    assert.equal(asked.length, 1);
    assert.equal(asked[0].pathname, '/v1/api/jobs/us/search/1');
    assert.deepEqual(['app_id', 'app_key', 'what', 'what_and'].map((k) => asked[0].searchParams.get(k)), ['id1', 'key1', 'three.js', 'remote']);
    assert.deepEqual(got[0], { id: 'adzuna:42', company: 'Acme', title: 'Staff Software Engineer', url: 'https://www.adzuna.com/details/42', location: 'US', feed: 'Adzuna' });
    asked.length = 0;
    const none = await fetchFeeds(net(fetchImpl, { env: {} }), { Adzuna: FEEDS.Adzuna }, cfg(['vue']));
    assert.deepEqual([none.intake.sources[0].status, asked.length], ['skipped', 0]);
    const bad = await fetchFeeds(net(async () => json({ exception: 'AUTH_FAIL' }), { env }), { Adzuna: FEEDS.Adzuna }, cfg(['vue']));
    assert.equal(bad.intake.sources[0].status, 'failed');
});

test('US-RSE reads the jobs data file, skips expired posts, and is off by default', async () => {
    const yml = `- expires: 2099-01-11
  location: Research Computing, Acme University, Springfield (remote
    considered)
  name: Senior Research Software Engineer
  posted: 2026-12-15
  url: https://jobs.acme.test/1
- expires: 2020-01-01
  location: Old Lab, Elsewhere
  name: Gone Engineer
  posted: 2019-12-01
  url: https://jobs.acme.test/2
`;
    const fetchImpl = async () => ({ status: 200, headers: new Headers(), text: async () => yml });
    const off = await fetchFeeds(net(fetchImpl), { 'US-RSE': FEEDS['US-RSE'] });
    assert.equal(off.intake.sources[0].status, 'off');
    const got = await fetchFeeds(net(fetchImpl), { 'US-RSE': FEEDS['US-RSE'] }, cfg(null, ['US-RSE']));
    assert.deepEqual(got.map((r) => [r.company, r.title, r.url, r.location]), [['Research Computing', 'Senior Research Software Engineer', 'https://jobs.acme.test/1', 'Research Computing, Acme University, Springfield (remote considered)']]);
    const bad = await fetchFeeds(net(async () => ({ status: 200, headers: new Headers(), text: async () => '<html>moved</html>' })), { 'US-RSE': FEEDS['US-RSE'] }, cfg(null, ['US-RSE']));
    assert.equal(bad.intake.sources[0].status, 'failed');
});
