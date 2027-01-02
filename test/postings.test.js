import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachRun, findKind, jobChanges, passReasonRows } from '../lib/postings.js';
import { blankCompany } from '../lib/companies.js';

const gh = (n) => `https://boards.greenhouse.io/acme/jobs/${n}`;
const lead = (o = {}) => ({ key: 'acme::staffengineer', company: 'Acme', role: 'Staff Engineer', url: gh(1), finalVerdict: 'Strong apply', claude: { verdict: 'Strong apply' }, ...o });
const go = (state, run, leads = [], nearMisses = [], extra = {}) => attachRun(state, { run, leads, nearMisses, ...extra });
const empty = { companies: [], postings: [] };

test('findKind: board id wins, then kind, then the verdict', () => {
    assert.equal(findKind({ url: gh(1), role: 'Engineer', kind: 'company' }, false), 'role');
    assert.equal(findKind({ url: 'https://x.com/careers', role: 'Engineer', kind: 'role' }, false), 'role');
    assert.equal(findKind({ url: 'https://x.com/careers', role: 'Engineer' }, true), 'role');
    assert.equal(findKind({ url: 'https://x.com/careers' }, false), 'company');
});

test('findKind: a role like "No qualifying opening" is company-only, even with a board url', () => {
    for (const role of ['No qualifying opening', 'No qualifying engineering opening', 'No current opening', 'No engineering opening visible', 'No qualifying role confirmed']) {
        assert.equal(findKind({ url: 'https://x.com/careers', role, kind: 'role' }, true), 'company', role);
        assert.equal(findKind({ url: gh(1), role }, true), 'company', role);
    }
    assert.equal(findKind({ url: gh(1), role: 'Nonprofit Platform Engineer' }, true), 'role');
    assert.equal(findKind({ url: gh(1), role: 'Notifications Engineer' }, true), 'role');
});

test('findKind: a find with no role is company-only, even when marked a lead', () => {
    for (const role of ['', '  ', undefined]) assert.equal(findKind({ url: 'https://x.com/careers', role }, true), 'company');
});

test('two leads at one company on one careers page with different roles: two postings', () => {
    const url = 'https://acme.com/careers';
    const r = go(empty, '2026-11-14-daily', [lead({ url, role: 'Staff Engineer', key: 'acme::staffengineer' }), lead({ url, role: 'Principal Engineer', key: 'acme::principalengineer' })]);
    assert.equal(r.postings.length, 2);
    assert.equal(new Set(r.postings.map((p) => p.id)).size, 2);
});

test('a near miss with no kind makes no posting, but the company exists', () => {
    const r = go(empty, 'r1', [], [lead({ company: 'X', role: 'Official careers page', url: 'https://x.com/careers' })]);
    assert.equal(r.postings.length, 0);
    assert.equal(r.companies[0].key, 'x');
});

test('a lead with kind company and a Greenhouse job URL still gets a posting', () => {
    const r = go(empty, 'r1', [lead({ kind: 'company' })]);
    assert.deepEqual(r.postings.map((p) => p.id), ['greenhouse:1']);
});

test('a company find backfills empty facts only on an unprotected company', () => {
    const prot = { ...blankCompany('Acme'), applications: [{ id: 'a', outcome: 'applied' }] };
    const free = blankCompany('Beta');
    const r = go({ companies: [prot, free], postings: [] }, 'r1', [], [lead({ size: '200', domain: 'D' }), lead({ company: 'Beta', size: '50', facts: 'f' })]);
    assert.equal(r.companies[0].size, '');
    assert.deepEqual([r.companies[1].size, r.companies[1].facts], ['50', 'f']);
});

test('same posting reported under another company keeps its companyKey and adds one note', () => {
    const base = { companies: [], postings: [] };
    const a = go(base, 'r1', [lead({ company: 'Quillfeather', key: 'quillfeather::staff', url: 'https://boards.greenhouse.io/quillfeather/jobs/7984391003' })]);
    const b = go(a, 'r2', [lead({ company: 'Quillfeather PBC', key: 'quillfeatherpbc::staff', url: 'https://boards.greenhouse.io/quillfeather/jobs/7984391003' })]);
    assert.equal(b.postings.length, 1);
    assert.equal(b.postings[0].companyKey, 'quillfeather');
    assert.deepEqual(b.notes, ['greenhouse:7984391003 reported under Quillfeather PBC, kept under Quillfeather']);
});

test('a lead that later becomes a pass: modelSays pass, wasLead stays true; verdict kept when a model is silent', () => {
    const a = go(empty, '2026-11-14-daily', [lead({ codex: { verdict: 'Strong apply' } })]);
    const b = go(a, '2026-11-15-daily', [], [lead({ claude: { verdict: 'Skip' }, codex: null })]);
    const p = b.postings[0];
    assert.equal(p.modelSays, 'pass');
    assert.equal(p.wasLead, true);
    assert.deepEqual(p.verdicts, { claude: 'Skip', codex: 'Strong apply' });
    assert.equal(p.firstRun, '2026-11-14-daily');
    assert.equal(p.lastRun, '2026-11-15-daily');
});

test('verdicts are capped at 100 characters', () => {
    const r = go(empty, 'r1', [lead({ claude: { verdict: 'x'.repeat(300) } })]);
    assert.equal(r.postings[0].verdicts.claude.length, 100);
});

test('a posting with a saved job entry keeps its role and url when a later run words it differently', () => {
    const a = go(empty, 'r1', [lead()]);
    a.companies[0].jobs = { 'greenhouse:1': { state: 'saved', role: 'Staff Engineer', leadKey: 'acme::staffengineer', at: '2026-11-14' } };
    const b = go(a, 'r2', [lead({ role: 'Staff Software Engineer, Platform', url: gh(1) + '?src=x' })]);
    assert.equal(b.postings[0].role, 'Staff Engineer');
    assert.equal(b.postings[0].url, gh(1));
    assert.equal(b.postings[0].lastRun, 'r2');
});

test('a sendback of an older run changes only firstRun', () => {
    const a = go(empty, '2026-11-15-daily', [lead({ claude: { verdict: 'Strong apply' } })]);
    const b = go(a, '2026-11-14-daily', [], [lead({ claude: { verdict: 'Skip' } })]);
    const p = b.postings[0];
    assert.equal(p.firstRun, '2026-11-14-daily');
    assert.equal(p.lastRun, '2026-11-15-daily');
    assert.equal(p.modelSays, 'lead');
    assert.equal(p.verdicts.claude, 'Strong apply');
});

test('the same run twice changes nothing, and the input is not mutated', () => {
    const input = { companies: [blankCompany('Acme')], postings: [] };
    const snap = JSON.stringify(input);
    const a = go(input, 'r1', [lead()]);
    assert.equal(JSON.stringify(input), snap);
    const b = go(a, 'r1', [lead()]);
    assert.deepEqual(b, { ...a, notes: [] });
});

test('finds past the new-company allowance make no company or posting and add one note each', () => {
    const l = (n) => lead({ company: `Co${n}`, key: `co${n}::staff`, url: gh(n) });
    const r = go(empty, 'r1', [l(1), l(2), l(3)], [l(3)], { newAllowance: 1 });
    assert.deepEqual(r.companies.map((c) => c.name), ['Co1']);
    assert.deepEqual(r.postings.map((p) => p.id), ['greenhouse:1']);
    assert.deepEqual(r.notes, ['Co2: over the 20-new-companies limit', 'Co3: over the 20-new-companies limit']);
});

test('a company already refused for the limit is not created by a find, and not noted again', () => {
    const r = go(empty, 'r1', [lead({ company: 'Refused Co' })], [], { blocked: ['Refused Co'] });
    assert.deepEqual([r.companies.length, r.postings.length, r.notes.length], [0, 0, 0]);
});

test('a stored posting with no verdicts field still takes a new verdict', () => {
    const first = go(empty, 'r1', [lead()]);
    delete first.postings[0].verdicts;
    const r = go(first, 'r2', [lead()]);
    assert.deepEqual(r.postings[0].verdicts, { claude: 'Strong apply' });
});

test('verdicts come from the models the run names', () => {
    const r = go(empty, 'r1', [lead({ claude: null, gemini: { verdict: 'Strong apply' } })], [], { models: ['claude', 'gemini'] });
    assert.deepEqual(r.postings[0].verdicts, { gemini: 'Strong apply' });
});

test('leadKey is frozen with role and url when the owner has a job entry, and when the find came under another company name', () => {
    const a = go(empty, 'r1', [lead()]);
    a.companies[0].jobs = { 'greenhouse:1': { state: 'saved', role: 'Staff Engineer', leadKey: 'acme::staffengineer', at: 'x' } };
    const b = go(a, 'r2', [lead({ key: 'acme::other', role: 'Other' })]);
    assert.equal(b.postings[0].leadKey, 'acme::staffengineer');
    const c = go(go(empty, 'r1', [lead({ company: 'Quillfeather', key: 'quillfeather::staff' })]), 'r2', [lead({ company: 'Quillfeather PBC', key: 'quillfeatherpbc::staff', role: 'Renamed' })]);
    assert.equal(c.postings[0].leadKey, 'quillfeather::staff');
    assert.equal(c.postings[0].role, 'Staff Engineer');
});

test('each run that records a find is added to the posting runs list, once', () => {
    const a = go(empty, 'r1', [lead({})]);
    const b = go(go(a, 'r2', [lead({})]), 'r2', [lead({})]);
    assert.deepEqual(b.postings[0].runs, ['r1', 'r2']);
});

test('a Travel concern tags the posting; a run that checks and finds it fine clears it, one that skips it keeps it', () => {
    const says = (mark) => ({ claude: { verdict: 'Strong apply', checks: [{ label: 'Travel', value: 'Quarterly onsites', mark }] } });
    const first = go(empty, 'r1', [lead(says('concern'))]);
    assert.equal(first.postings[0].travel, 'Quarterly onsites');
    const skipped = go(first, 'r2', [lead()]);
    assert.equal(skipped.postings[0].travel, 'Quarterly onsites');
    assert.equal('travel' in go(skipped, 'r3', [lead(says('good'))]).postings[0], false);
});

test('solo evidence is kept on the posting; a later run without it keeps it', () => {
    const first = go(empty, 'r1', [lead({ solo: 'Only developer.' })]);
    assert.equal(first.postings[0].solo, 'Only developer.');
    assert.equal(go(first, 'r2', [lead()]).postings[0].solo, 'Only developer.');
});

test('a lead pay estimate is kept on the posting; a later run without one keeps it', () => {
    const est = { range: '$165–190k', confidence: 'low', basis: 'comparables' };
    const first = go(empty, 'r1', [lead({ payEstimate: est })]);
    assert.deepEqual(first.postings[0].payEstimate, est);
    assert.deepEqual(go(first, 'r2', [lead()]).postings[0].payEstimate, est);
});

test('a find at a job link the company already has joins that posting, whatever the role is called', () => {
    const url = 'https://acme.com/careers/jobs/48213';
    const first = go(empty, '2026-11-23-daily-1200', [lead({ key: 'acme::seniorsoftwareengineerfullstack', role: 'Senior Software Engineer (Full-stack)', url })]);
    const second = go(first, '2026-11-23-tracked-1300', [lead({ key: 'acme::seniorsoftwareengineer', role: 'Senior Software Engineer', url })]);
    assert.equal(second.postings.length, 1);
    assert.equal(second.postings[0].runs.length, 2);
    const index = go(first, '2026-11-23-tracked-1300', [lead({ key: 'acme::designer', role: 'Product Engineer', url: 'https://acme.com/careers' })]);
    assert.equal(index.postings.length, 2);
});

test('a verdict on a swept role with a short or page link judges that swept posting, even when a duplicate exists', () => {
    const url = 'https://jobs.jobvite.com/acme-careers/job/oEHwAfwb';
    const swept = { ...go(empty, 'r0', [], [lead({ role: 'Old', url: gh(9) })]), postings: [] };
    swept.postings.push({ id: 'page:12345678', companyKey: swept.companies[0].key, leadKey: 'acme::seniordevopsengineer', role: 'Senior DevOps Engineer', url, source: 'sweep', modelSays: '', verdicts: {}, lastRun: '2026-12-01-sweep-0640' });
    const dup = { id: 'key:dup', companyKey: swept.companies[0].key, leadKey: 'acme::seniordevopsengineer', role: 'Senior DevOps Engineer', url, source: 'run', modelSays: 'pass', verdicts: {} };
    for (const start of [swept, { ...swept, postings: [...swept.postings, dup] }]) {
        const r = go(start, '2026-12-01-tracked-202610', [], [lead({ key: 'acme::seniordevopsengineer', role: 'Senior DevOps Engineer', url, kind: 'role', finalVerdict: 'Skip' })]);
        assert.equal(r.postings.find((p) => p.id === 'page:12345678').modelSays, 'pass');
        assert.equal(r.postings.length, start.postings.length);
    }
});

test('a swept role is judged when any searcher kept its link, even if the first rewrote it', () => {
    const url = 'https://www.acme.com/Careers/~/Default.aspx?pid=12345';
    const swept = { ...go(empty, 'r0', [], [lead({ role: 'Old', url: gh(9) })]), postings: [] };
    swept.postings.push({ id: 'page:abcdef12', companyKey: swept.companies[0].key, leadKey: 'acme::seniorsoftwareengineerspringfield', role: 'Senior Software Engineer Springfield + Remote More', url, source: 'sweep', modelSays: '', verdicts: {}, lastRun: '2026-12-02-sweep-0416' });
    const r = go(swept, '2026-12-02-tracked-120000', [], [lead({ key: 'acme::seniorsoftwareengineer', role: 'Senior Software Engineer', url: 'https://www.acme.com/senior-software-engineer/12345', urls: { claude: 'https://www.acme.com/senior-software-engineer/12345', codex: url }, kind: 'role', finalVerdict: 'Skip' })]);
    assert.equal(r.postings.find((p) => p.id === 'page:abcdef12').modelSays, 'pass');
    assert.equal(r.postings.length, 1);
});

test('a feed role is judged when the model links the company posting instead of the feed', () => {
    const swept = { ...go(empty, 'r0', [], [lead({ role: 'Old', url: gh(9) })]), postings: [] };
    swept.postings.push({ id: 'wwr:e42d8a53', companyKey: swept.companies[0].key, leadKey: 'acme::frontendsoftwareengineer', role: 'Frontend Software Engineer', url: 'https://weworkremotely.com/remote-jobs/acme-frontend-software-engineer', source: 'sweep', feed: 'wwr', modelSays: '', verdicts: {}, lastRun: '2026-12-10-sweep-0600' });
    const r = go(swept, '2026-12-10-tracked-120000', [], [lead({ key: 'acme::frontendsoftwareengineer', role: 'Frontend Software Engineer', url: 'https://careers.acme.com/jobs/123', kind: 'role', finalVerdict: 'Skip' })]);
    assert.equal(r.postings.find((p) => p.id === 'wwr:e42d8a53').modelSays, 'pass');
    assert.equal(r.postings.length, 1);
});

const HIMALAYAS = 'https://himalayas.app/companies/acme/jobs/staff-engineer-remote-usa';
test('a judged job found again under another link stays one posting and takes the better link', () => {
    for (const first of [HIMALAYAS, 'https://acme.com/careers']) {
        const r = go(go(empty, '2026-12-20-tracked-015823', [lead({ url: first })]), '2026-12-20-tracked-100521', [lead()]);
        assert.equal(r.postings.length, 1, first);
        assert.equal(r.postings[0].url, gh(1));
        const back = go(r, '2026-12-21-tracked-100521', [lead({ url: 'https://acme.com/careers' })]);
        assert.equal(back.postings.length, 1);
        assert.equal(back.postings[0].url, gh(1));
    }
});

test('two openings with one title stay two postings: another board id, or the first taken down', () => {
    const r = go(go(empty, '2026-12-20-tracked-1000', [lead()]), '2026-12-21-tracked-1000', [lead({ url: gh(2) })]);
    assert.deepEqual(r.postings.map((p) => p.url), [gh(1), gh(2)]);
    const gone = go(empty, '2026-12-20-tracked-1000', [lead({ url: HIMALAYAS })]);
    gone.postings[0].posted = 'no';
    assert.equal(go(gone, '2026-12-21-tracked-1000', [lead()]).postings.length, 2);
});

test('an unjudged second opening is not judged by the verdict on the first', () => {
    const start = go(empty, 'r0', [lead()]);
    start.postings = [{ id: 'greenhouse:2', companyKey: start.companies[0].key, leadKey: 'acme::staffengineer', role: 'Staff Engineer', url: gh(2), source: 'sweep', modelSays: '', verdicts: {}, lastRun: '2026-12-01-sweep-0640' }];
    const r = go(start, '2026-12-02-tracked-1000', [lead()]);
    assert.equal(r.postings.find((p) => p.id === 'greenhouse:2').modelSays, '');
    assert.equal(r.postings.find((p) => p.id === 'greenhouse:2').url, gh(2));
    assert.equal(r.postings.length, 2);
});

test('a search that changes a saved job records the update; rewording and unsaved jobs do not', () => {
    const saved = { ...blankCompany('Acme'), stance: 'Watching', jobs: { 'greenhouse:1': { state: 'saved', role: 'Staff Engineer', leadKey: 'acme::staffengineer', at: '2026-11-19' } } };
    let s = go({ companies: [saved], postings: [] }, '2026-12-01-daily', [lead({ pay: 'Not posted', fit: 3 })]);
    assert.equal(s.postings[0].update, undefined); // first sighting: nothing to compare
    s = go(s, '2026-12-02-daily', [lead({ pay: '$185,300–$276,000 (Built In copy)', fit: 4 })]);
    assert.deepEqual(s.postings[0].update, { run: '2026-12-02-daily', what: ['pay found', 'fit 3→4'] });
    s = go(s, '2026-12-03-daily', [lead({ pay: '$185.3k–$276k', fit: 4 })]);
    assert.equal(s.postings[0].update.run, '2026-12-02-daily'); // same amounts, reworded
    s = go(s, '2026-12-04-daily', [], [lead({ pay: '$185.3k–$276k', fit: 4 })]);
    assert.deepEqual(s.postings[0].update, { run: '2026-12-04-daily', what: ['pay found', 'fit 3→4', 'now a pass'] }); // unseen changes add up
    s.companies[0].jobs['greenhouse:1'].seenUpdate = '2026-12-04-daily';
    s = go(s, '2026-12-05-daily', [lead({ pay: '$190k–$280k', fit: 4 })]);
    assert.deepEqual(s.postings[0].update, { run: '2026-12-05-daily', what: ['pay changed', 'now a lead'] });

    s = go(s, '2026-12-06-daily', [lead({ pay: '$190k–$280k', fit: 3, opinions: { claude: { note: 'Seed-stage, tiny.', assessment: { against: ['Not titled senior.'] } } } })]);
    assert.deepEqual(s.postings[0].update.why, 'Seed-stage, tiny. Against: Not titled senior.'); // the run's reason rides along

    let u = go(empty, '2026-12-01-daily', [lead({ pay: '', fit: 3 })]);
    u = go(u, '2026-12-02-daily', [lead({ pay: '$200k', fit: 5 })]);
    assert.equal(u.postings[0].update, undefined);
});

test('passReasonRows picks first note, skips leads and noteless', () => {
    const post = (id, leadKey, over = {}) => ({ id, leadKey, lastRun: 'r1', modelSays: 'pass', ...over });
    const posts = [
        post('a', 'ka'), post('b', 'kb'), post('c', 'kc'), post('d', 'kd', { modelSays: 'lead' }), post('e', 'ke', { lastRun: 'r0' }), post('f', 'kf'),
    ];
    const leads = [
        { key: 'ka', opinions: { claude: { verdict: 'Skip', note: '' }, codex: { verdict: 'Skip', note: 'Codex says no pay' } } },
        { key: 'kb', claude: { verdict: 'Skip', note: 'Old-shape claude' }, codex: { note: 'later' } },
        { key: 'kc', opinions: { claude: { verdict: 'Skip' } } },
        { key: 'kd', claude: { note: 'lead, not pass' } },
        { key: 'ke', claude: { note: 'other run' } },
    ];
    const findOf = new Map(posts.map((p) => [p.id, p.leadKey]));
    assert.deepEqual(passReasonRows({ postings: posts, findOf }, leads, 'r1', 'T'), [
        { postingId: 'a', run: 'r1', reason: 'Codex says no pay', at: 'T' },
        { postingId: 'b', run: 'r1', reason: 'Old-shape claude', at: 'T' },
    ]);
});

test('a saved job passed under a reworded title keeps the reason', () => {
    const saved = { ...blankCompany('Acme'), stance: 'Watching', jobs: { 'greenhouse:1': { state: 'saved', role: 'Staff Engineer', leadKey: 'acme::staffengineer', at: '2026-11-19' } } };
    const s = go({ companies: [saved], postings: [] }, 'r1', [lead()]);
    const pass = lead({ key: 'acme::staffplatformengineer', role: 'Staff Platform Engineer', opinions: { claude: { verdict: 'Skip', note: 'Hybrid only' } } });
    const att = go(s, 'r2', [], [pass]);
    assert.equal(att.postings[0].leadKey, 'acme::staffengineer');
    assert.deepEqual(passReasonRows(att, [pass], 'r2', 'T'), [{ postingId: 'greenhouse:1', run: 'r2', reason: 'Hybrid only', at: 'T' }]);
});

for (const [name, from, to, want] of [
    ['a range with one shared k is new pay', 'Not posted', '$154–220k', ['pay found']],
    ['both ends of a shared-k range can move', '$150–180k', '$200–240k', ['pay changed']],
    ['the low end alone can move', '$150–180k', '$170–180k', ['pay changed']],
    ['the same range written another way is no change', '$150–180k', '$150,000–$180,000 (Built In copy)', []],
]) test(`jobChanges: ${name}`, () => assert.deepEqual(jobChanges({ pay: from }, { pay: to }), want));

test('pay text with no figure never replaces a saved figure', () => {
    let s = go(empty, 'r1', [lead({ pay: '$154–220k' })]);
    s = go(s, 'r2', [lead({ pay: 'Not posted (posting blocked)' })]);
    assert.equal(s.postings[0].pay, '$154–220k');
    s = go(s, 'r3', [lead({ pay: '$160k' })]);
    assert.equal(s.postings[0].pay, '$160k');
});
