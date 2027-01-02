// Is each posting still up? Pure of node: imports; fetch and DNS lookup are injected.
import { boardId, postingId } from './postingId.js';
import { leadKey } from './keys.js';
import { blankPosting } from './postingsFile.js';
import { applicationFor, companyOf, jobEntry, squash } from './tags.js';
import { newQueue } from './newQueue.js';
import { workplaceReason } from './titleWords.js';
import { findPay } from './findPay.js';
import { decode } from './html.js';
import { boardOf, API, knownBoard } from './boardSweep.js'; // a cycle, used only inside functions

// "Open until the position is filled" is a live posting's own wording.
export const CLOSED = /no longer (accepting|available)|(?<!\b(?:until|once|when|after|if) (?:(?:the|this|a) )?)position ((has been|is|was) )?filled|job (is )?closed/i;
const HEADERS = { 'user-agent': 'job-search-posting-check' };
const MAX_HOPS = 5;
const PRUNE_DAYS = 60;
const day = (s) => String(s ?? '').slice(0, 10);

const v4Public = (o) => {
    const [a, b] = o;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    return true;
};

export function isPublicAddress(ip) {
    const s = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
    const v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) {
        const o = v4.slice(1).map(Number);
        return o.every((n) => n <= 255) && v4Public(o);
    }
    if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return false;
    const mapped = s.match(/^(?:0*:){2,5}ffff:(.+)$/);
    if (mapped) {
        const tail = mapped[1];
        if (tail.includes('.')) return isPublicAddress(tail);
        const [hi, lo] = tail.split(':').map((h) => parseInt(h, 16));
        return Number.isInteger(hi) && Number.isInteger(lo) && v4Public([hi >> 8, hi & 255, lo >> 8, lo & 255]);
    }
    if (/^(0*:)*0*:?[01]?$/.test(s)) return false; // :: and ::1
    const first = parseInt(s.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) return false;
    return true;
}

async function hostIsPublic(host, lookup) {
    if (/^[\d.]+$/.test(host) || host.startsWith('[')) return isPublicAddress(host);
    const found = await lookup(host, { all: true });
    return found.length > 0 && found.every((a) => isPublicAddress(a.address));
}

// Follows redirects by hand so every hop's host is checked. null = refused, failed or too many hops.
export async function safeFetch(url, { fetchImpl, lookup }, { method = 'GET', body, headers } = {}) {
    try {
        let target = new URL(url);
        for (let hop = 0; hop <= MAX_HOPS; hop++) {
            if (target.protocol !== 'https:' && target.protocol !== 'http:') return null;
            if (!(await hostIsPublic(target.hostname, lookup))) return null;
            const r = await fetchImpl(target.href, { method, body, headers: { ...HEADERS, ...headers }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
            const where = r.headers.get('location');
            if (r.status < 300 || r.status >= 400 || !where) return Object.defineProperty(r, 'finalUrl', { value: target.href });
            target = new URL(where, target);
        }
        return null;
    } catch {
        return null;
    }
}

// Entities are decoded after tags go too: Greenhouse double-encodes ("&amp;mdash;"), which would split "$180,000 &mdash; $220,000".
export const visibleText = (html) => decode(html.slice(0, 200_000)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '));

// Where the board's own API lives, or null for a plain page.
export function apiFor(posting) {
    const id = boardId(posting.url);
    let u;
    try {
        u = new URL(posting.url);
    } catch {
        return null;
    }
    const [seg] = u.pathname.split('/').filter(Boolean);
    if (id?.startsWith('greenhouse:') && /^(job-)?boards\.greenhouse\.io$/.test(u.host) && seg && seg !== 'embed') {
        return { kind: 'status', url: `https://boards-api.greenhouse.io/v1/boards/${seg}/jobs/${id.slice(11)}` };
    }
    if (id?.startsWith('lever:') && seg) return { kind: 'status', url: `https://api.lever.co/v0/postings/${seg}/${id.slice(6)}` };
    if (id?.startsWith('ashby:') && seg) return { kind: 'ashby', url: `https://api.ashbyhq.com/posting-api/job-board/${seg}`, uuid: id.slice(6) };
    return null;
}

const money = (min, max, currency = 'USD', unit = '') => {
    const [lo, hi] = [min, max].map((n) => `${currency === 'USD' ? '$' : `${currency} `}${Math.round(n).toLocaleString('en-US')}`);
    return `${lo}–${hi}${unit}`;
};
// Lever's interval: "per-hour-wage" is " per hour"; yearly pay needs no unit.
const unitOf = (interval) => { const u = /per-(hour|day|week|month)/.exec(interval ?? '')?.[1]; return u ? ` per ${u}` : ''; };

// Posted pay for one posting, or null. Greenhouse and Lever give it as fields; any other page (and any
// page whose fields are empty) is searched as text, scripts included, since boards often embed it there.
export async function payFor(url, { fetchImpl, lookup }) {
    const api = apiFor({ url });
    const target = api?.kind === 'status' ? (api.url.includes('greenhouse') ? `${api.url}?pay_transparency=true` : api.url) : url;
    const r = await safeFetch(target, { fetchImpl, lookup });
    if (!r || r.status !== 200) return null;
    try {
        const body = (await r.text()).slice(0, 400_000);
        let json = null;
        if (api?.kind === 'status') try { json = JSON.parse(body); } catch { /* not JSON: search the text */ }
        const fields = [
            ...(json?.pay_input_ranges ?? []).map((x) => money(x.min_cents / 100, x.max_cents / 100, x.currency_type)),
            ...(json?.salaryRange ? [money(json.salaryRange.min, json.salaryRange.max, json.salaryRange.currency, unitOf(json.salaryRange.interval))] : []),
        ];
        if (fields.length) return fields.slice(0, 3).join(' | ');
        return findPay(json ? JSON.stringify(json) : body.replace(/<[^>]*>/g, ' '));
    } catch {
        return null;
    }
}

const TEXT_CHARS = 2500;
const plain = (html) => visibleText(decode(html)).trim();
const capTo = (limit, ...parts) => parts.filter(Boolean).map(plain).join('\n').slice(0, limit).trim();

// The part of a page's text from the role's title on, capped.
function focus(text, title, limit = TEXT_CHARS) {
    const i = Math.max(0, title ? text.toLowerCase().indexOf(String(title).toLowerCase()) : -1);
    return text.slice(i, i + limit).trim();
}

// Where a board's own API describes one job, for boards whose job pages need JavaScript.
// { url, text(json) } reads one job; { list, find(json), text(job) } finds it in the board's list (missing = taken down).
function detailOf(p, board, limit = TEXT_CHARS) {
    const cap = (...parts) => capTo(limit, ...parts);
    const b = boardOf(p.url) ?? board;
    if (!b) return null;
    const own = (kind) => (p.id.startsWith(`${kind}:`) ? p.id.slice(kind.length + 1) : null);
    const path = (() => { try { return new URL(p.url).pathname; } catch { return ''; } })();
    switch (b.kind) {
        case 'workday': {
            const [host, tenant, site] = b.slug.split('/');
            const i = path.indexOf('/job/');
            return i < 0 ? null : { url: `https://${host}/wday/cxs/${tenant}/${site}${path.slice(i)}`, text: (d) => cap(d.jobPostingInfo?.jobDescription) };
        }
        case 'rippling': {
            const uuid = path.match(/\/jobs\/([0-9a-f-]{36})/i)?.[1];
            return uuid && { url: `https://api.rippling.com/platform/api/ats/v1/board/${b.slug}/jobs/${uuid}`, text: (d) => cap(d.description?.role, d.description?.company) };
        }
        case 'bamboohr': {
            const n = path.match(/\/careers\/(\d+)/)?.[1];
            return n && { url: `https://${b.slug}.bamboohr.com/careers/${n}/detail`, text: (d) => cap(d.result?.jobOpening?.description) };
        }
        case 'workable': {
            const sc = path.match(/\/j\/([0-9a-z]+)/i)?.[1];
            return sc && { url: `https://apply.workable.com/api/v2/accounts/${b.slug}/jobs/${sc}`, text: (d) => cap(d.description, d.requirements) };
        }
        case 'smartrecruiters': {
            const id = own('smartrecruiters');
            const s = (d) => d.jobAd?.sections ?? {};
            return id && { url: `https://api.smartrecruiters.com/v1/companies/${b.slug}/postings/${id}`, text: (d) => cap(s(d).jobDescription?.text, s(d).qualifications?.text, s(d).additionalInformation?.text) };
        }
        case 'gem': {
            const id = own('gem');
            return id && { list: API.gem.url(b.slug), find: (d) => d?.find?.((j) => j.id === id), text: (j) => String(j.content_plain ?? '').slice(0, limit).trim(), where: (j) => API.gem.map(j)[3] };
        }
        case 'recruitee': {
            const id = own('recruitee');
            return id && { list: API.recruitee.url(b.slug), find: (d) => d?.offers?.find((o) => String(o.id) === id), text: (o) => cap(o.description, o.requirements) };
        }
        case 'adp': {
            const [cid, cc] = b.slug.split('|');
            const job = (() => { try { return new URL(p.url).searchParams.get('jobId'); } catch { return null; } })();
            // A job ADP no longer has comes back 200 with empty lists and no title.
            return job && { url: `https://workforcenow.adp.com/mascsr/default/careercenter/public/events/staffing/v1/job-requisitions/${encodeURIComponent(job)}?cid=${cid}&ccId=${cc ?? '19000101_000001'}&lang=en_US`,
                gone: (d) => Array.isArray(d.links) && !d.requisitionTitle, text: (d) => cap(d.requisitionDescription) };
        }
        case 'ukg': {
            // The job page carries its JSON in a script; without it the page says nothing either way.
            return { url: p.url, parse: ukgJob, text: (d) => cap(d.Description) };
        }
        case 'icims': {
            const u = new URL(p.url);
            u.searchParams.set('in_iframe', '1');
            return { url: u.href, parse: (body) => ({ html: [...body.matchAll(/iCIMS_InfoMsg_Job">([\s\S]*?)<\/div>\s*<\/div>/g)].map((m) => m[1]) }), text: (d) => cap(...d.html) };
        }
        default: return null;
    }
}

function ukgJob(body) {
    const m = body.match(/CandidateOpportunityDetail\((\{[\s\S]*?\})\);/);
    try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
}

// A redirect that drops the job's own id from the URL lands on a list or careers page.
function redirectedAway(from, to) {
    try {
        const a = new URL(from), b = new URL(to);
        const ids = [a.pathname.split('/').filter(Boolean).pop(), ...a.searchParams.values()].filter((t) => t?.length >= 4 && /\d/.test(t));
        return ids.length > 0 && !ids.some((t) => decodeURIComponent(b.href).includes(t));
    } catch {
        return false;
    }
}

const getJson = (url, deps) => safeFetch(url, deps).then((r) => (r?.status === 200 ? r.json() : null)).catch(() => null);

// What a posting itself says: { state: 'gone' | 'ok' | 'unread', text, why, location? } (`location` as the sweep stores it, from boards that give one); `why` names the evidence for gone or unread. `boards` caches board lists per run (Ashby, Gem,
// Recruitee); `board` is the company's known board, for posting links that don't name it (Workable's /j/ links).
export async function readPosting(p, deps, { boards = new Map(), board = null, maxChars = TEXT_CHARS, details = false } = {}) {
    const limit = Number.isInteger(maxChars) && maxChars > 0 ? Math.min(maxChars, 200000) : TEXT_CHARS;
    const cap = (...parts) => capTo(limit, ...parts);
    const describe = (j, body) => {
        if (!details) return body;
        const strings = values => values.filter(v=>typeof v==='string' && v.trim()).map(v=>v.slice(0,300));
        const title = strings([j.title,j.text,j.jobPostingInfo?.title])[0];
        const location = strings([j.location?.name,j.location,j.categories?.location,j.workplaceType,j.jobPostingInfo?.location,...(Array.isArray(j.jobPostingInfo?.additionalLocations)?j.jobPostingInfo.additionalLocations:[]),j.isRemote===true?'Remote':'']).join('; ');
        return [title && `Posting title: ${title}`,location && `Location: ${location}`,body].filter(Boolean).join('\n').slice(0,limit);
    };
    const api = apiFor(p);
    const detail = api ? null : detailOf(p, board, limit);
    const at = (location) => (location ? { location } : {});
    const listed = async (url, find, text, where) => {
        if (!boards.has(url)) boards.set(url, getJson(url, deps));
        const d = await boards.get(url);
        if (!d) return { state: 'unread', text: '', why: 'job board list unreadable' };
        const job = find(d);
        return job ? { state: 'ok', text: text(job), ...at(where?.(job)) } : { state: 'gone', text: '', why: 'not on the job board' };
    };
    try {
        if (api?.kind === 'ashby') return await listed(api.url, (d) => (Array.isArray(d.jobs) ? d.jobs.find((j) => String(j.id).toLowerCase() === api.uuid.toLowerCase()) : null),
            (j) => describe(j,String(j.descriptionPlain ?? '').slice(0, limit).trim()), (j) => API.ashby.map(j)[3]);
        if (detail?.list) return await listed(detail.list, detail.find, j=>describe(j,detail.text(j)), detail.where);
        const r = await safeFetch(api?.url ?? detail?.url ?? p.url, deps);
        if (!r) return { state: 'unread', text: '', why: 'fetch failed or refused' };
        if (r.status === 404 || r.status === 410) return { state: 'gone', text: '', why: `HTTP ${r.status}` };
        if (r.status !== 200) return { state: 'unread', text: '', why: `HTTP ${r.status}` };
        const body = (await r.text()).slice(0, 400_000);
        // A board API's 200 means the job is up, even when its body says nothing readable.
        const json = () => { try { return JSON.parse(body); } catch { return {}; } };
        if (detail) {
            const j = detail.parse ? detail.parse(body) : json();
            if (!j) return { state: 'unread', text: '', why: 'job data not on page' };
            if (detail.gone?.(j)) return { state: 'gone', text: '', why: 'job board says removed' };
            return { state: 'ok', text: describe(j, detail.text(j)) };
        }
        if (api) { // Greenhouse or Lever job JSON
            const j = json();
            return { state: 'ok', text: describe(j,j.content != null ? cap(j.content) : cap(j.descriptionPlain, ...(j.lists ?? []).map((l) => `${l.text}: ${l.content}`), j.additionalPlain)),
                ...at(API[boardId(p.url).split(':')[0]].map(j)[3]) };
        }
        const text = visibleText(body.replace(/<head[\s\S]*?<\/head>/i, ' '));
        if (CLOSED.test(text)) return { state: 'gone', text: '', why: 'page says closed' };
        if (squash(body.slice(0, 200_000)).includes(squash(p.role))) return { state: 'ok', text: focus(text, p.role, limit) };
        if (r.finalUrl && redirectedAway(p.url, r.finalUrl)) {
            const to = new URL(r.finalUrl);
            return { state: 'gone', text: '', why: `redirected to ${to.host}${to.pathname}` };
        }
        // A page that doesn't name the role (one drawn by script) says nothing about it.
        return { state: 'unread', text: '', why: 'role not on page' };
    } catch {
        return { state: 'unread', text: '', why: 'read failed' };
    }
}

const STILL_UP = { ok: 'yes', gone: 'no', unread: 'unknown' };
export const checkPosting = async (posting, deps, board) => STILL_UP[(await readPosting(posting, deps, { board })).state];

// A saved job or application with a link but no posting gets a stub, so it is checked like any other.
function addStubs(companies, postings) {
    const out = [...postings];
    const have = (id, key) => out.some((p) => p.id === id || p.leadKey === key);
    for (const company of companies) {
        const entries = [
            ...Object.values(company.jobs ?? {}).map((e) => [e, 'owner']),
            ...(company.applications ?? []).map((e) => [e, 'application']),
        ];
        for (const [e, source] of entries) {
            if (!e.url) continue;
            const key = e.leadKey ?? leadKey(company.name, e.role);
            const id = e.postingId ?? postingId({ url: e.url, company: company.name, role: e.role });
            if (have(id, key)) continue;
            out.push({ ...blankPosting({ id, companyKey: company.key, leadKey: key, role: e.role ?? '', url: e.url, source }), wasLead: true });
        }
    }
    return out;
}

export async function pool(items, n, fn) {
    const q = [...items];
    await Promise.all(Array.from({ length: n }, async () => {
        for (let item = q.shift(); item; item = q.shift()) await fn(item);
    }));
}

export async function checkAll({ companies, postings }, { today, fetchImpl, lookup, filter = null }) {
    const all = addStubs(companies, postings).map((p) => ({ ...p }));
    const queued = new Set(newQueue(companies, all).filter((i) => ['flagged', 'lead', 'recovered'].includes(i.kind)).map((i) => i.postingId));
    const picked = all.filter((p) => {
        const c = companyOf(companies, p);
        if (!c || !p.url) return false;
        return queued.has(p.id) || ['saved', 'applying'].includes(jobEntry(c, p)?.state) || applicationFor(c, p)?.outcome === 'applied'
            || (p.posted === 'no' && day(p.postedCheckedAt) < day(today));
    });
    await pool(picked, 4, async (p) => {
        const c = companyOf(companies, p);
        const answer = await readPosting(p, { fetchImpl, lookup }, { board: knownBoard(c ?? {}, all) });
        markPosted(p, answer, today);
        passOnWorkplace(c, p, answer, filter);
    });
    return all;
}

// Saves the board's own location in place, and files a lead it calls hybrid or on-site under Filtered when the owner passes
// on those (dropHybrid). A job the owner decided on stays as it is. wasLead goes too: New lists by it. True when filed.
export function passOnWorkplace(company, p, { location }, filter) {
    if (!location) return false;
    p.location = location;
    if (p.modelSays !== 'lead' || (company && (jobEntry(company, p) || applicationFor(company, p)))) return false;
    const why = workplaceReason(filter, location);
    if (!why) return false;
    Object.assign(p, { modelSays: 'pass', wasLead: false, filteredBy: filter.version, filterReason: why });
    return true;
}

// Stamps readPosting's answer on the posting in place; unread leaves a known answer as it was.
export function markPosted(p, { state, why }, today) {
    const v = STILL_UP[state];
    if (v === 'unknown') {
        if (p.posted === 'unknown' && why) p.postedWhy = why;
        return;
    }
    if (why) p.postedWhy = why;
    else delete p.postedWhy;
    if (v === 'no' && p.posted !== 'no') p.goneAt = day(today);
    if (v === 'yes') delete p.goneAt;
    p.posted = v;
    p.postedCheckedAt = today;
}

export function prune({ companies, postings }, today) {
    const limit = Date.parse(day(today)) - PRUNE_DAYS * 86_400_000;
    return postings.filter((p) => {
        if (p.wasLead || !(Date.parse(day(p.lastRun)) < limit)) return true;
        const c = companyOf(companies, p);
        return Boolean(c && (jobEntry(c, p) || applicationFor(c, p)));
    });
}
