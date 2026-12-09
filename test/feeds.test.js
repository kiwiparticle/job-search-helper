import test from 'node:test';
import assert from 'node:assert/strict';
import { FEEDS, feedRows, fetchFeeds, hnRole, where } from '../lib/feeds.js';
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
