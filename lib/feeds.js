// Remote-job boards (aggregators): role-first discovery with no model. Each lists roles from many companies; the sweep
// keeps the ones the owner's filter passes, adds any company not on file yet, and saves the roles unjudged for triage.
// Feeds are leads only: a tracked run still checks each role on the employer's own site before it counts.
import { safeFetch } from './postingCheck.js';
import { boardId, fnv1a } from './postingId.js';
import { findCompany, blankCompany, possibleDuplicate } from './companies.js';
import { companyKey, leadKey } from './keys.js';
import { blankPosting } from './postingsFile.js';
import { hasWord, rejectReason } from './sweepFilter.js';

const MAX_PAGE = 2_000_000; // We Work Remotely's feeds run ~4MB; newest items come first, so the cut only loses old ones
const getText = async (url, deps) => {
    const r = await safeFetch(url, deps);
    return r?.status === 200 ? (await r.text()).slice(0, MAX_PAGE) : null;
};
const getJson = async (url, deps) => {
    const r = await safeFetch(url, deps);
    return r?.status === 200 ? r.json() : null;
};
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
export function hnRole(comment, isRole) {
    const head = unescape(String(comment.text ?? '').split(/<p>/i)[0].replace(/<[^>]*>/g, ' '));
    const parts = head.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2 || !/\bremote\b/i.test(head) || /\bremote\b[^|]*\b(no|not)\b/i.test(head)) return null;
    const title = parts.slice(1).find((p) => isRole(p));
    if (!title) return null;
    return { id: `hn:${comment.id}`, company: parts[0].replace(/\([^)]*\)/g, '').trim(), title, url: `https://news.ycombinator.com/item?id=${comment.id}`, location: where(parts.filter((p) => /\bremote\b/i.test(p)).join(', ')) };
}

const HIMALAYAS_QUERIES = ['frontend', 'full stack', 'typescript', 'vue', 'javascript'];
const HIMALAYAS_PAGES = 3; // ponytail: 20 a page, 300 roles a run; raise if the triage queue keeps up

// name → read(deps) → [{ id, company, title, url, location }]. A feed that can't be read gives [].
export const FEEDS = {
    // Remote OK's first entry is its legal notice; its terms ask for a link back, which every posting row keeps.
    'Remote OK': async (deps) => arr(await getJson('https://remoteok.com/api', deps)).slice(1).map((j) => ({ id: `remoteok:${j.id}`, company: j.company, title: j.position, url: j.url, location: where(j.location) })),
    Himalayas: async (deps) => {
        const out = [];
        for (const q of HIMALAYAS_QUERIES) for (let page = 1; page <= HIMALAYAS_PAGES; page++) {
            const jobs = (await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=US&page=${page}`, deps))?.jobs;
            if (!Array.isArray(jobs) || !jobs.length) break;
            for (const j of jobs) out.push({ id: `himalayas:${fnv1a(j.guid)}`, company: j.companyName, title: j.title, url: j.applicationLink || j.guid, location: where(list(j.locationRestrictions).join(', ')) });
        }
        return out;
    },
    'We Work Remotely': async (deps) => {
        const out = [];
        for (const cat of ['remote-full-stack-programming-jobs', 'remote-front-end-programming-jobs']) {
            const xml = await getText(`https://weworkremotely.com/categories/${cat}.rss`, deps);
            for (const [, it] of (xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
                const tag = (t) => unescape(it.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1] ?? '');
                const [company, ...role] = tag('title').split(': ');
                const guid = tag('guid');
                if (role.length && guid) out.push({ id: `wwr:${fnv1a(guid)}`, company, title: role.join(': '), url: guid, location: where(tag('region')) });
            }
        }
        return out;
    },
    Remotive: async (deps) => arr((await getJson('https://remotive.com/api/remote-jobs?category=software-dev', deps))?.jobs)
        .map((j) => ({ id: `remotive:${j.id}`, company: j.company_name, title: j.title, url: j.url, location: where(j.candidate_required_location) })),
    Jobicy: async (deps) => arr((await getJson('https://jobicy.com/api/jobs?count=100&geo=usa&industry=dev', deps))?.jobs)
        .map((j) => ({ id: `jobicy:${j.id}`, company: j.companyName, title: j.jobTitle, url: j.url, location: where(j.jobGeo) })),
    'Working Nomads': async (deps) => arr(await getJson('https://www.workingnomads.com/api/exposed_jobs/', deps))
        .map((j) => ({ id: `workingnomads:${fnv1a(j.url)}`, company: j.company_name, title: j.title, url: j.url, location: where(j.location) })),
    'HN Who is hiring': async (deps) => {
        const hits = arr((await getJson('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5', deps))?.hits);
        const story = hits.find((h) => /who is hiring/i.test(h.title ?? ''));
        const item = story && await getJson(`https://hn.algolia.com/api/v1/items/${story.objectID}`, deps);
        return arr(item?.children).map((c) => hnRole(c, deps.isRole)).filter(Boolean);
    },
};

// Every feed's roles, each tagged with its feed. Roles missing a company, title or link are dropped.
export async function fetchFeeds(deps, feeds = FEEDS) {
    const out = [];
    for (const [feed, read] of Object.entries(feeds)) {
        let roles = [];
        try { roles = await read(deps); } catch { /* an unreadable feed counts as empty */ }
        const ok = roles.filter((r) => [r?.company, r?.title, r?.url].every((v) => typeof v === 'string' && v.trim()) && companyKey(r.company));
        out.push(...ok.map((r) => ({ ...r, company: unescape(r.company), title: unescape(r.title), feed, id: boardId(r.url) ?? r.id })));
        console.log(`feed ${feed}: ${ok.length} roles`);
    }
    return out;
}

// Pure. Roles the owner's filter passes become unjudged postings; a company not on file is added with no stance.
// A role the filter rejects is not kept at all: unlike a tracked company's board, most feed roles are noise.
// Still-listed roles are touched once a day so the monthly prune keeps them.
export function feedRows({ companies, postings, roles, run, filter, drop = [], isRole }) {
    const today = run.slice(0, 10);
    const byId = new Map(postings.map((p) => [p.id, p]));
    const known = [...companies];
    const added = new Map();
    const out = new Map();
    for (const r of roles) {
        const seen = byId.get(r.id);
        if (seen) {
            if (!seen.wasLead && String(seen.lastRun).slice(0, 10) !== today && !out.has(r.id)) out.set(r.id, { ...seen, lastRun: run });
            continue;
        }
        if (out.has(r.id) || !isRole(r.title) || hasWord(r.title, drop) || rejectReason(filter, r)) continue;
        let company = findCompany(known, r.company);
        if (!company) {
            const dup = possibleDuplicate(known, r.company);
            company = { ...blankCompany(r.company), ...(dup && { possibleDuplicateOf: dup.key }) };
            known.push(company);
            added.set(company.key, company);
        }
        if (company.stance === 'Ruled out' || company.sweepOff) continue;
        const lk = leadKey(company.name, r.title);
        if (postings.some((p) => p.companyKey === company.key && p.leadKey === lk) || [...out.values()].some((p) => p.companyKey === company.key && p.leadKey === lk)) continue;
        out.set(r.id, {
            ...blankPosting({ id: r.id, companyKey: company.key, leadKey: lk, role: r.title, url: r.url, source: 'sweep' }),
            location: r.location.slice(0, 200), feed: r.feed, modelSays: '', firstRun: run, lastRun: run, // Himalayas can list ~100 countries; the filter saw them all
        });
    }
    // A company whose only roles were dropped above (a duplicate lead) isn't worth a row.
    const used = new Set([...out.values()].map((p) => p.companyKey));
    return { companies: [...added.values()].filter((c) => used.has(c.key)), postings: [...out.values()] };
}
