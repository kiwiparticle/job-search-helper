// Remote-job boards (aggregators): role-first discovery with no model. Each lists roles from many companies; the sweep
// keeps the ones the owner's filter passes, adds any company not on file yet, and saves the roles unjudged for triage.
// Feeds are leads only: a tracked run still checks each role on the employer's own site before it counts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeFetch, visibleText } from './postingCheck.js';
import { cleanAiBoards } from './discovery.js';
import { boardId, fnv1a } from './postingId.js';
import { findCompany, blankCompany } from './companies.js';
import { companyKey, leadKey } from './keys.js';
import { blankPosting } from './postingsFile.js';
import { hasWord, rejectReason } from './sweepFilter.js';

const MAX_PAGE = 2_000_000; // We Work Remotely's feeds run ~4MB; newest items come first, so the cut only loses old ones
// Request observations stay local to one source; multi-request sources keep usable roles after a failed page.
const failed = (deps) => { if (deps.intakeState) deps.intakeState.failed++; };
const getText = async (url, deps) => {
    try {
        if (deps.intakeState) deps.intakeState.lastRequestSucceeded = false;
        const r = await safeFetch(url, deps);
        if (r?.status !== 200) { failed(deps); return null; }
        const text = await r.text();
        if (text.length > MAX_PAGE && deps.intakeState) deps.intakeState.partial = true;
        if (deps.intakeState) { deps.intakeState.succeeded++; deps.intakeState.lastRequestSucceeded = true; }
        return text.slice(0, MAX_PAGE);
    } catch { failed(deps); return null; }
};
const getJson = async (url, deps) => {
    try {
        if (deps.intakeState) deps.intakeState.lastRequestSucceeded = false;
        const r = await safeFetch(url, deps);
        if (r?.status !== 200) { failed(deps); return null; }
        const data = await r.json();
        if (deps.intakeState) { deps.intakeState.succeeded++; deps.intakeState.lastRequestSucceeded = true; }
        return data;
    } catch { failed(deps); return null; }
};
const requiredArray = (value, deps) => {
    if (!Array.isArray(value)) {
        failed(deps);
        if (deps.intakeState?.lastRequestSucceeded) { deps.intakeState.succeeded--; deps.intakeState.lastRequestSucceeded = false; }
        return [];
    }
    return value.map((item) => item ?? {});
};

export const INTAKE_SAMPLE_LIMIT = 200;
export const intakeSource = (name, kind, status = 'completed') => ({ name, kind, status, received: 0, accepted: 0, rejected: 0, invalid: 0, duplicates: 0 });
export function intakeAudit(sources = [], rejected = [], truncated = false) {
    const counts = { received: 0, accepted: 0, rejected: 0, invalid: 0, duplicates: 0, failed: 0, partial: 0 };
    for (const source of sources) {
        for (const key of ['received', 'accepted', 'rejected', 'invalid', 'duplicates']) counts[key] += source[key] ?? 0;
        if (source.status === 'failed' || source.status === 'partial') counts[source.status]++;
    }
    return { sources, rejected: rejected.slice(0, INTAKE_SAMPLE_LIMIT), counts, truncated: truncated || rejected.length > INTAKE_SAMPLE_LIMIT };
}
const withIntake = (value, intake) => Object.defineProperty(value, 'intake', { value: intake });
export const intakeRejection = (role, source, reason) => ({ company: String(role.company ?? '').slice(0, 200), title: String(role.title ?? '').slice(0, 300), url: String(role.url ?? '').slice(0, 2000), source, reason });
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = (t) => String(t ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ').trim();
const arr = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

// Every feed is remote-only, so "Remote" says nothing: drop it and keep the restriction ("Remote (US)" → "(US)").
// Nothing left means anywhere.
export const where = (text) => unescape(text).replace(/\bremote\b/gi, ' ').replace(/^[\s,;:|/–-]+|[\s,;:|/–-]+$/g, '').trim() || 'Remote';

// HN "Who is hiring" comments open with "Company | Role | Location | ...". Only REMOTE ones count.
export function hnRole(comment, isRole, includeRejected = false) {
    const head = unescape(String(comment.text ?? '').split(/<p>/i)[0].replace(/<[^>]*>/g, ' '));
    const parts = head.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2 || !/\bremote\b/i.test(head) || /\bremote\b[^|]*\b(no|not)\b/i.test(head)) return null;
    const title = parts.slice(1).find((p) => isRole(p)) ?? (includeRejected ? parts[1] : null);
    if (!title) return null;
    return { id: `hn:${comment.id}`, company: parts[0].replace(/\([^)]*\)/g, '').trim(), title, url: `https://news.ycombinator.com/item?id=${comment.id}`, location: where(parts.filter((p) => /\bremote\b/i.test(p)).join(', ')) };
}

const MAX_WORDS = 15; // each word costs ~5 requests a sweep (Adzuna allows a few hundred a day), and more words fill the triage queue
const texts = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);

// Feeds the engine keeps off unless an owner's data/feeds.json lists them in `on`.
export const DEFAULT_OFF = new Set(['US-RSE']);
const NO_CONFIG = { on: new Set(), off: new Set(), words: null, aiBoards: null };

// The owner's data/feeds.json, or engine defaults when it is missing or broken (the sweep never stops over it).
export function loadFeedConfig(repoDir) {
    let raw;
    try { raw = JSON.parse(readFileSync(join(repoDir, 'data/feeds.json'), 'utf8')); } catch { return NO_CONFIG; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NO_CONFIG;
    const words = texts(raw.words).slice(0, MAX_WORDS);
    return { on: new Set(texts(raw.on)), off: new Set(texts(raw.off)), words: words.length ? words : null, aiBoards: cleanAiBoards(raw.aiBoards) };
}

// The feed's own copy of a posting, for a role whose page a script or model can't read (Himalayas answers 403).
export const FEED_TEXT_CHARS = 4000;
const feedText = (...parts) => parts.map((p) => visibleText(String(p ?? '')).trim()).filter(Boolean).join('\n').slice(0, FEED_TEXT_CHARS);
const himalayasPay = (j) => (Number(j.minSalary) || Number(j.maxSalary) ? `Pay: ${[j.minSalary, j.maxSalary].filter((n) => Number(n)).join('–')} ${j.currency ?? ''} ${j.salaryPeriod ?? ''}` : '');

const HIMALAYAS_QUERIES = ['frontend', 'full stack', 'typescript', 'vue', 'javascript'];
const HIMALAYAS_PAGES = 3; // ponytail: 20 a page, 300 roles a run; raise if the triage queue keeps up

// name → read(deps) → [{ id, company, title, url, location }]. Request failures are recorded separately from an empty list.
export const FEEDS = {
    // Remote OK's first entry is its legal notice; its terms ask for a link back, which every posting row keeps.
    'Remote OK': async (deps) => requiredArray(await getJson('https://remoteok.com/api', deps), deps).slice(1).map((j) => ({ id: `remoteok:${j.id}`, company: j.company, title: j.position, url: j.url, location: where(j.location) })),
    Himalayas: async (deps) => {
        const out = [];
        for (const q of deps.words ?? HIMALAYAS_QUERIES) for (let page = 1; page <= HIMALAYAS_PAGES; page++) {
            const jobs = requiredArray((await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=US&page=${page}`, deps))?.jobs, deps);
            if (!jobs.length) break;
            if (page === HIMALAYAS_PAGES && deps.intakeState) deps.intakeState.partial = true;
            for (const j of jobs) out.push({ id: `himalayas:${fnv1a(j.guid)}`, company: j.companyName, title: j.title, url: j.applicationLink || j.guid, location: where(list(j.locationRestrictions).join(', ')), text: feedText(himalayasPay(j), j.description) });
        }
        return out;
    },
    'We Work Remotely': async (deps) => {
        const out = [];
        for (const cat of ['remote-full-stack-programming-jobs', 'remote-front-end-programming-jobs']) {
            const xml = await getText(`https://weworkremotely.com/categories/${cat}.rss`, deps);
            if (xml !== null && !/<rss\b/i.test(xml)) { failed(deps); if (deps.intakeState) deps.intakeState.succeeded--; continue; }
            for (const [, it] of (xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
                const tag = (t) => unescape(it.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1] ?? '');
                const [company, ...role] = tag('title').split(': ');
                const guid = tag('guid');
                if (role.length && guid) out.push({ id: `wwr:${fnv1a(guid)}`, company, title: role.join(': '), url: guid, location: where(tag('region')) });
            }
        }
        return out;
    },
    Remotive: async (deps) => requiredArray((await getJson('https://remotive.com/api/remote-jobs?category=software-dev', deps))?.jobs, deps)
        .map((j) => ({ id: `remotive:${j.id}`, company: j.company_name, title: j.title, url: j.url, location: where(j.candidate_required_location) })),
    Jobicy: async (deps) => {
        const jobs = requiredArray((await getJson('https://jobicy.com/api/jobs?count=100&geo=usa&industry=dev', deps))?.jobs, deps);
        if (jobs.length >= 100 && deps.intakeState) deps.intakeState.partial = true;
        return jobs.map((j) => ({ id: `jobicy:${j.id}`, company: j.companyName, title: j.jobTitle, url: j.url, location: where(j.jobGeo) }));
    },
    'Working Nomads': async (deps) => requiredArray(await getJson('https://www.workingnomads.com/api/exposed_jobs/', deps), deps)
        .map((j) => ({ id: `workingnomads:${fnv1a(j.url)}`, company: j.company_name, title: j.title, url: j.url, location: where(j.location) })),
    'HN Who is hiring': async (deps) => {
        const hits = requiredArray((await getJson('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5', deps))?.hits, deps);
        const story = hits.find((h) => /who is hiring/i.test(h.title ?? ''));
        const item = story && await getJson(`https://hn.algolia.com/api/v1/items/${story.objectID}`, deps);
        if (story && !Array.isArray(item?.children)) failed(deps);
        if (!story && deps.intakeState) deps.intakeState.partial = true;
        return arr(item?.children).map((c) => hnRole(c, deps.isRole, true)).filter(Boolean);
    },
};

const FOUR_DAY_PAGE = 100;
const ADZUNA_PAGE = 50; // one page per word: the free key allows a few hundred calls a day

// US-RSE's job list is a small YAML file of `- key: value` entries; long values wrap onto indented lines.
function rseJobs(text) {
    if (!/^- \w+:/m.test(text)) return null;
    return text.split(/^- /m).slice(1).map((entry) => {
        const job = {};
        let key = null;
        for (const line of entry.split('\n')) {
            const m = line.match(/^\s{0,2}(\w+):\s?(.*)$/);
            if (m) { key = m[1]; job[key] = m[2]; } else if (key && line.trim()) job[key] += ` ${line.trim()}`;
        }
        for (const k of Object.keys(job)) job[k] = job[k].trim().replace(/^'(.*)'$/, '$1').replace(/''/g, "'");
        return job;
    });
}

Object.assign(FEEDS, {
    '4dayweek': async (deps) => {
        const out = [];
        for (const q of deps.words ?? HIMALAYAS_QUERIES) {
            const d = await getJson(`https://4dayweek.io/api/v2/jobs?q=${encodeURIComponent(q)}&category=engineering&work_arrangement=remote&country=${encodeURIComponent('United States')}&limit=${FOUR_DAY_PAGE}`, deps);
            if (d?.has_more && deps.intakeState) deps.intakeState.partial = true;
            for (const j of requiredArray(d?.data, deps)) out.push({ id: `4dayweek:${j.id}`, company: j.company?.name, title: j.title, url: j.url, location: list(j.locations?.map?.((l) => l?.country)).join(', '), text: feedText(arr(j.stack).length ? `Stack: ${arr(j.stack).map((s) => s.name).join(', ')}` : '', j.description) });
        }
        return out;
    },
    Adzuna: async (deps) => {
        const id = deps.env?.ADZUNA_APP_ID, key = deps.env?.ADZUNA_APP_KEY;
        if (!id || !key) { deps.intakeState.skipped = true; return []; }
        const out = [];
        for (const q of deps.words ?? HIMALAYAS_QUERIES) {
            const params = new URLSearchParams({ app_id: id, app_key: key, what: q, what_and: 'remote', results_per_page: String(ADZUNA_PAGE), 'content-type': 'application/json' });
            const d = await getJson(`https://api.adzuna.com/v1/api/jobs/us/search/1?${params}`, deps);
            if (Number(d?.count) > ADZUNA_PAGE && deps.intakeState) deps.intakeState.partial = true;
            for (const j of requiredArray(d?.results, deps)) out.push({ id: `adzuna:${j.id}`, company: j.company?.display_name, title: j.title, url: j.redirect_url, location: where(j.location?.display_name) });
        }
        return out;
    },
    // Research software jobs at universities and labs; the employer is the location's first part.
    'US-RSE': async (deps) => {
        const text = await getText('https://raw.githubusercontent.com/USRSE/usrse.github.io/main/_data/jobs.yml', deps);
        const jobs = text === null ? null : rseJobs(text);
        // A page that isn't the YAML list is a failure, not an empty list (the fetch itself still counted as a success).
        if (!jobs) { if (text !== null) { failed(deps); deps.intakeState.succeeded--; } return []; }
        const today = new Date().toISOString().slice(0, 10);
        return jobs.filter((j) => !j.expires || j.expires >= today)
            .map((j) => ({ id: `usrse:${fnv1a(j.url ?? '')}`, company: String(j.location ?? '').split(',')[0].trim(), title: j.name, url: j.url, location: j.location }));
    },
});

// Every feed's roles, each tagged with its feed. Roles missing a company, title or link are dropped.
export async function fetchFeeds(deps, feeds = FEEDS, config = NO_CONFIG) {
    const out = [], sources = [];
    for (const [feed, read] of Object.entries(feeds)) {
        if (!config.on.has(feed) && (DEFAULT_OFF.has(feed) || config.off.has(feed))) { sources.push(intakeSource(feed, 'feed', 'off')); continue; }
        let roles = [];
        const intakeState = { failed: 0, partial: false, succeeded: 0 };
        try { roles = await read({ ...deps, words: config.words, intakeState }); } catch { intakeState.failed++; }
        if (!Array.isArray(roles)) { roles = []; intakeState.failed++; }
        const ok = roles.filter((r) => [r?.company, r?.title, r?.url].every((v) => typeof v === 'string' && v.trim()) && companyKey(r.company));
        const status = intakeState.skipped ? 'skipped' : intakeState.failed ? (ok.length || intakeState.succeeded > 0 ? 'partial' : 'failed') : intakeState.partial || ok.length < roles.length ? 'partial' : 'completed';
        sources.push({ ...intakeSource(feed, 'feed', status), received: roles.length, invalid: roles.length - ok.length });
        out.push(...ok.map((r) => ({ ...r, company: unescape(r.company), title: unescape(r.title), feed, id: boardId(r.url) ?? r.id })));
        console.log(`feed ${feed}: ${ok.length} roles (${status})`);
    }
    return withIntake(out, intakeAudit(sources));
}

// Pure. Roles the owner's filter passes become unjudged postings; a company not on file is added with no stance.
// Rejected roles stay in a bounded intake audit, without creating company or posting rows for feed noise.
// Still-listed roles are touched once a day so the monthly prune keeps them.
export function feedRows({ companies, postings, roles, run, filter, drop = [], isRole }) {
    const sources = (roles.intake?.sources ?? [...new Set(roles.map((r) => r.feed))].map((name) => intakeSource(name, 'feed'))).map((s) => ({ ...s }));
    const sourceByName = new Map(sources.map((s) => [s.name, s]));
    const rejected = [];
    let rejectionCount = 0;
    const reject = (r, source, reason) => {
        source.rejected++;
        rejectionCount++;
        if (rejected.length < INTAKE_SAMPLE_LIMIT) rejected.push(intakeRejection(r, r.feed, reason));
    };
    const today = run.slice(0, 10);
    const byId = new Map(postings.map((p) => [p.id, p]));
    const known = [...companies];
    const added = new Map();
    const out = new Map();
    for (const r of roles) {
        const source = sourceByName.get(r.feed);
        if (!roles.intake) source.received++;
        const seen = byId.get(r.id);
        if (seen) {
            source.duplicates++;
            if (!seen.wasLead && String(seen.lastRun).slice(0, 10) !== today && !out.has(r.id)) out.set(r.id, { ...seen, lastRun: run, ...(r.text && !seen.feedText && { feedText: r.text }) });
            continue;
        }
        if (out.has(r.id)) { source.duplicates++; continue; }
        const reason = !isRole(r.title) ? 'title does not match role intake' : hasWord(r.title, drop) ? 'title has a dropped word' : rejectReason(filter, r);
        if (reason) { reject(r, source, reason); continue; }
        let company = findCompany(known, r.company);
        if (!company) {
            company = blankCompany(r.company);
            known.push(company);
            added.set(company.key, company);
        }
        if (company.stance === 'Ruled out' || company.sweepOff) { reject(r, source, company.sweepOff ? 'company sweep is off' : 'company is ruled out'); continue; }
        const lk = leadKey(company.name, r.title);
        if (postings.some((p) => p.companyKey === company.key && p.leadKey === lk) || [...out.values()].some((p) => p.companyKey === company.key && p.leadKey === lk)) { source.duplicates++; continue; }
        source.accepted++;
        out.set(r.id, {
            ...blankPosting({ id: r.id, companyKey: company.key, leadKey: lk, role: r.title, url: r.url, source: 'sweep' }),
            location: String(r.location ?? '').slice(0, 200), feed: r.feed, ...(r.text && { feedText: r.text }), modelSays: '', firstRun: run, lastRun: run, // Himalayas can list ~100 countries; the filter saw them all
        });
    }
    // A company whose only roles were dropped above (a duplicate lead) isn't worth a row.
    const used = new Set([...out.values()].map((p) => p.companyKey));
    return withIntake({ companies: [...added.values()].filter((c) => used.has(c.key)), postings: [...out.values()] }, intakeAudit(sources, rejected, rejectionCount > rejected.length));
}
