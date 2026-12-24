// Lists open roles on a tracked company's own job board. Fetch and DNS lookup are injected.
import { eligible } from './rotation.js';
import { boardId, fnv1a } from './postingId.js';
import { safeFetch, pool } from './postingCheck.js';
import { hasWord, roleTest, DEFAULT_DROP } from './sweepFilter.js';
import { companyOf, jobEntry } from './tags.js';
import { intakeSource, intakeAudit, intakeRejection, INTAKE_SAMPLE_LIMIT } from './feeds.js';

const HOSTS = {
    'boards.greenhouse.io': 'greenhouse',
    'job-boards.greenhouse.io': 'greenhouse',
    'jobs.lever.co': 'lever',
    'jobs.ashbyhq.com': 'ashby',
};

const SUBDOMAIN_KINDS = { 'bamboohr.com': 'bamboohr', 'breezy.hr': 'breezy', 'pinpointhq.com': 'pinpoint', 'recruitee.com': 'recruitee', 'applytojob.com': 'applytojob' };
const LOCALE = /^[a-z]{2}(-[a-z]{2})?$/i;

export function boardOf(url) {
    try {
        const u = new URL(url);
        const host = u.host.toLowerCase();
        const segs = u.pathname.split('/').filter(Boolean);
        const sub = host.match(/^([\w-]+)\.(bamboohr\.com|breezy\.hr|pinpointhq\.com|recruitee\.com|applytojob\.com)$/);
        if (sub) return /^(www|api|app|careers)$/.test(sub[1]) ? null : { kind: SUBDOMAIN_KINDS[sub[2]], slug: sub[1] };
        const [slug] = segs;
        if (host === 'apply.workable.com') return slug && /^[\w-]+$/.test(slug) && slug !== 'j' && slug !== 'api' ? { kind: 'workable', slug } : null;
        const tt = host.match(/^([\w-]+(?:\.na)?)\.teamtailor\.com$/);
        if (tt) return /^(www|api|app|careers)$/.test(tt[1]) ? null : { kind: 'teamtailor', slug: tt[1] };
        const pers = host.match(/^([\w-]+)\.jobs\.personio\.(de|com)$/);
        if (pers) return { kind: 'personio', slug: `${pers[1]}.jobs.personio.${pers[2]}` };
        if (host === 'ats.rippling.com') {
            const s = segs.find((x) => !LOCALE.test(x));
            return s && /^[\w-]+$/.test(s) ? { kind: 'rippling', slug: s } : null;
        }
        if (host === 'jobs.gem.com') return slug && /^[\w-]+$/.test(slug) ? { kind: 'gem', slug } : null;
        if (/^(jobs|careers|www)\.smartrecruiters\.com$/.test(host)) {
            if (!slug || !/^[\w-]+$/.test(slug) || /^(job-api|api|job-widget)$/i.test(slug)) return null;
            // A group board shared by several brands (Nemetschek): `?custom_field.<fieldId>=<valueId>` keeps one brand's jobs.
            const filter = [...u.searchParams].filter(([k, v]) => /^custom_field\.\w+$/.test(k) && /^[\w-]+$/.test(v)).map(([k, v]) => `${k}=${v}`).join('&');
            return { kind: 'smartrecruiters', slug, ...(filter && { filter }) };
        }
        if (host === 'recruiting.paylocity.com') {
            const m = u.pathname.match(/^\/recruiting\/jobs\/all\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i);
            return m ? { kind: 'paylocity', slug: m[1].toLowerCase() } : null;
        }
        // Workday: tenant.wdN.myworkdayjobs.com/[locale/]site, or wdN.myworkdaysite.com/recruiting/tenant/site. Slug: host/tenant/site.
        const wd = host.match(/^([\w-]+)\.wd\d+\.myworkdayjobs\.com$/);
        if (wd) {
            const site = segs.find((x) => !LOCALE.test(x));
            return site && /^[\w-]+$/.test(site) && site !== 'wday' ? { kind: 'workday', slug: `${host}/${wd[1]}/${site}` } : null;
        }
        if (/^wd\d+\.myworkdaysite\.com$/.test(host)) {
            const i = segs.indexOf('recruiting');
            const [tenant, site] = i < 0 ? [] : segs.slice(i + 1);
            return tenant && site && /^[\w-]+$/.test(tenant + site) ? { kind: 'workday', slug: `${host}/${tenant}/${site}` } : null;
        }
        // ADP Workforce Now: the board is the client id (cid), plus a career-center id when it isn't the default one.
        if (host === 'workforcenow.adp.com') {
            const cid = u.searchParams.get('cid'), cc = u.searchParams.get('ccId');
            if (!cid || !/^[\w-]+$/.test(cid)) return null;
            return { kind: 'adp', slug: cc && /^\w+$/.test(cc) ? `${cid}|${cc}` : cid };
        }
        const ic = host.match(/^([\w-]+)\.icims\.com$/);
        if (ic) return /^(www|api|app|login|developer|community)$/.test(ic[1]) ? null : { kind: 'icims', slug: host };
        // UKG Pro (UltiPro): recruitingN.ultipro.com/<TENANT>/JobBoard/<board uuid>. Slug: host/tenant/board.
        if (/^recruiting\d*\.ultipro\.com$/.test(host)) {
            const [tenant, jb, board] = segs;
            return /^jobboard$/i.test(jb ?? '') && /^\w+$/.test(tenant) && UUID.test(board ?? '') ? { kind: 'ukg', slug: `${host}/${tenant}/${board.toLowerCase()}` } : null;
        }
        const kind = HOSTS[host];
        return kind && slug && slug !== 'embed' ? { kind, slug } : null;
    } catch {
        return null;
    }
}

// Wide on purpose: the sweep filter and title triage narrow it. Any level (sweepBoards drops titleDrop words); no managers or non-engineering jobs.
// The default role test (engineering titles). The sweep takes the owner's own as `isRole` (roleTest in lib/sweepFilter.js).
export const isEngineering = roleTest(null);

export function knownBoard(company, postings) {
    for (const url of [company.jobsUrl, company.careersUrl]) {
        const b = url && boardOf(url);
        if (b) return b;
    }
    const mine = postings.filter((p) => p.companyKey === company.key).sort((a, b) => String(b.lastRun ?? '').localeCompare(String(a.lastRun ?? '')));
    for (const p of mine) {
        const b = boardOf(p.url);
        if (b) return b;
    }
    for (const j of Object.values(company.jobs ?? {})) {
        const b = boardOf(j.url);
        if (b) return b;
    }
    return null;
}

export const LINK_SLICE = 40;

// Eligible companies with no stored link and no known board, oldest check first.
export const pickLinkTargets = (companies, postings, n = LINK_SLICE) => companies
    .filter((c) => eligible(c) && !c.careersUrl && !c.jobsUrl && !knownBoard(c, postings))
    .sort((a, b) => (a.monitoring?.lastLinksTriedAt ?? '').localeCompare(b.monitoring?.lastLinksTriedAt ?? '') || a.name.localeCompare(b.name))
    .slice(0, n)
    .map((c) => c.name);

// The location text a board gives, or '' (some boards give none).
const place = (...parts) => parts.filter((p) => typeof p === 'string' && p.trim()).join(', ');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
const unescape = (t) => t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ').trim();
const MAX_PAGE = 2_000_000;
const getText = async (url, deps) => {
    const r = await safeFetch(url, deps);
    if (r?.status !== 200) return null;
    const text = await r.text();
    if (text.length > MAX_PAGE && deps.intakeState) deps.intakeState.partial = true;
    return text.slice(0, MAX_PAGE);
};
const getJson = async (url, deps, init) => {
    const r = await safeFetch(url, deps, init);
    return r?.status === 200 ? r.json() : null;
};
const workdayParts = (slug) => {
    const [host, tenant, site] = slug.split('/');
    return { host, tenant, site, page: host.endsWith('.myworkdaysite.com') ? `https://${host}/recruiting/${tenant}/${site}` : `https://${host}/${site}` };
};
const ADP_CC = '19000101_000001'; // ADP's default career-center id
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const adpParts = (slug) => { const [cid, cc = ADP_CC] = slug.split('|'); return { cid, cc }; };
const ukgParts = (slug) => { const [host, tenant, board] = slug.split('/'); return { host, tenant, board, base: `https://${host}/${tenant}/JobBoard/${board}` }; };
const BIG_BOARD = 200; // ponytail: one page each for ADP and UKG; a bigger board is far outside the size target
const ICIMS_PAGES = 10;
const WORKDAY_PAGES = 10; // ponytail: 200 roles max; a board bigger than that is far outside the size target anyway

// map: a board job → [id, title, url, location]. `url` + `list` read a JSON API with GET; `read` returns the job list itself (or null).
export const API = {
    // Greenhouse's absolute_url is often the company's own careers page (?gh_jid=), which may redirect or not render: link the board.
    greenhouse: { url: (s) => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`, list: (d) => d?.jobs, map: (j, s) => [j.id, j.title, `https://job-boards.greenhouse.io/${s}/jobs/${j.id}`, place(j.location?.name)] },
    lever: { url: (s) => `https://api.lever.co/v0/postings/${s}?mode=json`, list: (d) => d, map: (j) => [j.id, j.text, j.hostedUrl, place(j.categories?.location, j.workplaceType === 'remote' ? 'Remote' : '', j.workplaceType === 'hybrid' ? 'Hybrid' : '')] },
    ashby: { url: (s) => `https://api.ashbyhq.com/posting-api/job-board/${s}`, list: (d) => d?.jobs, map: (j) => [j.id, j.title, j.jobUrl, place(j.location, j.isRemote ? 'Remote' : '', j.workplaceType === 'Hybrid' ? 'Hybrid' : '')] },
    bamboohr: { url: (s) => `https://${s}.bamboohr.com/careers/list`, list: (d) => d?.result, map: (j, s) => [/^\d+$/.test(String(j.id)) ? j.id : null, j.jobOpeningName, `https://${s}.bamboohr.com/careers/${j.id}`, place(j.location?.city, j.location?.state, j.isRemote ? 'Remote' : '')] },
    breezy: { url: (s) => `https://${s}.breezy.hr/json`, list: (d) => d, map: (j) => [j.id, j.name, j.url, place(j.location?.name, j.location?.is_remote ? 'Remote' : '')] },
    workable: { url: (s) => `https://apply.workable.com/api/v1/widget/accounts/${s}`, list: (d) => d?.jobs, map: (j) => [j.shortcode, j.title, j.url, place(j.city, j.state, j.country, j.telecommuting ? 'Remote' : '')] },
    pinpoint: { url: (s) => `https://${s}.pinpointhq.com/postings.json`, list: (d) => d?.data, map: (j) => [j.id, j.title, j.url, place(j.location?.name, j.workplace_type === 'remote' ? 'Remote' : '', j.workplace_type === 'hybrid' ? 'Hybrid' : '')] },
    rippling: { url: (s) => `https://api.rippling.com/platform/api/ats/v1/board/${s}/jobs`, list: (d) => d, map: (j) => [j.uuid, j.name, j.url, place(j.workLocation?.label)] },
    gem: { url: (s) => `https://api.gem.com/job_board/v0/${s}/job_posts/`, list: (d) => d, map: (j) => [j.id, j.title, j.absolute_url, place(j.location?.name, j.location_type === 'remote' ? 'Remote' : '', j.location_type === 'hybrid' ? 'Hybrid' : '')] },
    smartrecruiters: { url: (s, filter) => `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=100${filter ? `&${filter}` : ''}`, list: (d) => d?.content, map: (j, s) => [j.id, j.name, `https://jobs.smartrecruiters.com/${s}/${j.id}`, place(j.location?.fullLocation, j.location?.remote ? 'Remote' : '')] },
    recruitee: { url: (s) => `https://${s}.recruitee.com/api/offers/`, list: (d) => d?.offers, map: (j) => [j.id, j.title, j.careers_url, place(j.location, j.remote ? 'Remote' : '')] },
    personio: { url: (s) => `https://${s}/search.json`, list: (d) => d, map: (j, s) => [j.id, j.name, `https://${s}/job/${j.id}`, place(j.office)] },
    workday: {
        read: async (s, deps) => {
            const { host, tenant, site } = workdayParts(s);
            const jobs = [];
            let total = Infinity;
            for (let page = 0; page < WORKDAY_PAGES && jobs.length < total; page++) {
                const d = await getJson(`https://${host}/wday/cxs/${tenant}/${site}/jobs`, deps, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ limit: 20, offset: jobs.length, searchText: '', appliedFacets: {} }) });
                if (!Array.isArray(d?.jobPostings)) { if (page && deps.intakeState) deps.intakeState.partial = true; return page ? jobs : null; }
                if (page === 0) total = Number(d.total) || 0; // later pages may report 0
                if (!d.jobPostings.length) break;
                jobs.push(...d.jobPostings);
            }
            if (jobs.length < total && deps.intakeState) deps.intakeState.partial = true;
            return jobs;
        },
        map: (j, s) => [j.externalPath, j.title, typeof j.externalPath === 'string' ? workdayParts(s).page + j.externalPath : null, place(j.locationsText)],
    },
    adp: {
        read: async (s, deps) => {
            const { cid, cc } = adpParts(s);
            const d = await getJson(`https://workforcenow.adp.com/mascsr/default/careercenter/public/events/staffing/v1/job-requisitions?cid=${cid}&ccId=${cc}&lang=en_US&$top=${BIG_BOARD}`, deps);
            if (!Array.isArray(d?.jobRequisitions)) return null;
            if (Number(d.meta?.totalNumber) > d.jobRequisitions.length && deps.intakeState) deps.intakeState.partial = true;
            return d.jobRequisitions;
        },
        map: (j, s) => {
            const { cid, cc } = adpParts(s);
            return [j.itemID == null ? null : `${cid}:${j.itemID}`, j.requisitionTitle, `https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=${cid}&ccId=${cc}&jobId=${j.itemID}&lang=en_US`, place(j.requisitionLocations?.[0]?.nameCode?.shortName?.trim())];
        },
    },
    ukg: {
        read: async (s, deps) => {
            const body = { opportunitySearch: { Top: BIG_BOARD, Skip: 0, QueryString: '', OrderBy: [{ Value: 'postedDateDesc', PropertyName: 'PostedDate', Ascending: false }], Filters: [] },
                matchCriteria: { PreferredJobs: [], Educations: [], LicenseAndCertifications: [], Skills: [], hasNoLicenses: false, SkippedSkills: [] } };
            const d = await getJson(`${ukgParts(s).base}/JobBoardView/LoadSearchResults`, deps, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
            if (!Array.isArray(d?.opportunities)) return null;
            if (Number(d.totalCount) > d.opportunities.length && deps.intakeState) deps.intakeState.partial = true;
            return d.opportunities;
        },
        map: (j, s) => {
            const a = j.Locations?.[0]?.Address ?? {};
            return [j.Id, j.Title, `${ukgParts(s).base}/OpportunityDetail?opportunityId=${j.Id}`, place(a.City, a.State?.Code, a.Country?.Code, j.IsRemote ? 'Remote' : '')];
        },
    },
    // iCIMS: the iframe listing is server-rendered, 20 cards a page (pr=0, 1, ...).
    icims: {
        read: async (s, deps) => {
            const jobs = [];
            for (let page = 0; page < ICIMS_PAGES; page++) {
                const html = await getText(`https://${s}/jobs/search?ss=1&in_iframe=1&pr=${page}`, deps);
                if (html === null) { if (page && deps.intakeState) deps.intakeState.partial = true; return page ? jobs : null; }
                const cards = html.split(/class="[^"]*\biCIMS_JobCardItem\b/).slice(1);
                // No cards on the first page is an empty board only when iCIMS says so; anything else is a page we can't read.
                if (!cards.length) return page || /no jobs were found/i.test(html) ? jobs : null;
                for (const card of cards) {
                    const link = card.match(/href="(https:\/\/[^"]+\/jobs\/(\d+)\/[^"?]*)/);
                    const title = card.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1];
                    const where = card.match(/(?:Job Locations|Location : [^<]*)<\/span>[\s\S]{0,120}?<span[^>]*>([^<]*)<\/span>/)?.[1];
                    // An unparsed card is still pushed, so the sweep counts it invalid and reads partial.
                    jobs.push(link && title ? { id: link[2], title: unescape(title), url: link[1], location: where ? unescape(where) : '' } : {});
                }
                if (page === ICIMS_PAGES - 1 && deps.intakeState) deps.intakeState.partial = true;
            }
            return jobs;
        },
        // iCIMS job ids are per-tenant counters, so the host keeps two companies' job 101 apart.
        map: (j, s) => [j.id == null ? null : `${s}:${j.id}`, j.title, j.url, j.location],
    },
    // Paylocity's board page carries its jobs as one JSON line: window.pageData = {...};
    paylocity: {
        read: async (s, deps) => {
            const html = await getText(`https://recruiting.paylocity.com/recruiting/jobs/All/${s}`, deps);
            const line = html?.match(/window\.pageData\s*=\s*(\{.*\});\s*$/m);
            return line ? JSON.parse(line[1]).Jobs ?? null : null;
        },
        map: (j) => [j.JobId, j.JobTitle, `https://recruiting.paylocity.com/Recruiting/Jobs/Details/${j.JobId}`, place(j.LocationName, j.IsRemote ? 'Remote' : '')],
    },
    teamtailor: {
        read: async (s, deps) => {
            const xml = await getText(`https://${s}.teamtailor.com/jobs.rss`, deps);
            if (!xml?.includes('<rss')) return null;
            return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
                const tag = (t) => unescape(it.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1] ?? '');
                return { title: tag('title'), link: tag('link'), where: [...it.matchAll(/<tt:city>([\s\S]*?)<\/tt:city>/g)].map((m) => unescape(m[1])).join(', '), remote: tag('remoteStatus') };
            });
        },
        map: (j) => [j.link.match(/\/jobs\/(\d+)/)?.[1] ?? null, j.title, j.link, place(j.where, /fully|remote/i.test(j.remote) ? 'Remote' : '')],
    },
    // JazzHR: the /apply page lists each job as a link to /apply/<id>/<slug>.
    applytojob: {
        read: async (s, deps) => {
            const html = await getText(`https://${s}.applytojob.com/apply`, deps);
            if (html === null) return null;
            const re = new RegExp(`<a href="(https?://${s.replace(/[-]/g, '\\-')}\\.applytojob\\.com/apply/([A-Za-z0-9]+)/[^"]*)"[^>]*>([^<]+)</a>`, 'gi');
            return [...html.matchAll(re)].map((m) => ({ url: m[1].replace(/^http:/, 'https:'), id: m[2], title: unescape(m[3]) }));
        },
        map: (j) => [j.id, j.title, j.url, ''],
    },
};

// A company's own careers page, for one with no known board: the sweep lists the engineering-looking links on it.
// A page drawn by script shows none, which reads like an empty board; the tracked rotation still covers it.
export function pageOf(company) {
    for (const url of [company.jobsUrl, company.careersUrl]) if (typeof url === 'string' && /^https?:\/\//i.test(url)) return { kind: 'page', slug: url };
    return null;
}
// Nav and docs links that name engineers but aren't jobs ("Developers", "Developer API", "Meet our engineers").
const NOT_A_JOB = /\b(developers|engineers|architects|blog|meet|our|team|culture|life at|stories?|podcast|webinar|events?|news|how|why|learn|read|guide|faq|api|docs?|documentation|portal|resources|forum|community|marketing|sdk)\b/i;
API.page = {
    read: async (s, deps) => {
        const html = await getText(s, deps);
        if (html === null) return null;
        if (deps.intakeState) deps.intakeState.partial = true; // HTML links cannot establish complete coverage of a scripted careers page.
        const seen = new Map();
        // "Software" alone names product pages here ("Plumbing Software"), never a job: the title must pass without it.
        const isRole = (t) => (deps.isRole ?? isEngineering)(t.replace(/\bsoftware\b/gi, ' '));
        for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]{1,600}?)<\/a>/gi)) {
            // Cards often run on into their tags ("Frontend Engineer · Full-time · Remote"): keep the title.
            const title = unescape(m[2].replace(/<[^>]*>/g, ' ')).split(/\s+[·|•]\s+|\s+(?:full|part)[- ]time\b/i)[0].trim();
            if (!title || title.length > 120 || NOT_A_JOB.test(title) || !isRole(title)) continue;
            let url;
            try { url = new URL(unescape(m[1]), s).href; } catch { continue; }
            if (/^https?:/.test(url) && url !== s && !seen.has(url)) seen.set(url, { url, title });
        }
        return [...seen.values()];
    },
    map: (j) => [fnv1a(j.url), j.title, j.url, ''],
};

// The board's jobs as { id, title, url, location? }, or null when the board couldn't be read.
export async function fetchRoles({ kind, slug, filter }, deps) {
    const api = API[kind];
    const intakeState = { partial: false };
    const observed = { ...deps, intakeState };
    try {
        const data = api.read ? null : await getJson(api.url(slug, filter), observed);
        const list = api.read ? await api.read(slug, observed) : api.list(data);
        if (!Array.isArray(list)) return null;
        if (Number(data?.totalFound ?? data?.total) > list.length) intakeState.partial = true;
        const roles = [];
        for (const job of list) {
            try {
                const [id, title, url, location] = api.map(job, slug);
                if (id == null || typeof title !== 'string' || !title.trim() || typeof url !== 'string' || !url.trim()) continue;
                roles.push({ id: boardId(url) ?? `${kind}:${id}`, title, url, ...(location && { location }) });
            } catch { /* one malformed listing must not discard its neighbors */ }
        }
        return Object.defineProperty(roles, 'intake', { value: { received: list.length, invalid: list.length - roles.length, status: intakeState.partial || roles.length < list.length ? 'partial' : 'completed' } });
    } catch {
        return null;
    }
}

// `judge`: list roles still waiting for a model verdict too (postings with an empty `modelSays`), except ones the owner skipped.
// `dormant`: include Dormant companies (bin/sweep.js always passes true).
export async function sweepBoards({ companies, postings, judge = false, targets: selected, dormant = false, drop = DEFAULT_DROP, isRole = isEngineering }, deps) {
    const settled = (p) => !judge || p.modelSays !== '' || jobEntry(companyOf(companies, p) ?? {}, p)?.state === 'skipped';
    const have = new Set(postings.filter(settled).map((p) => p.id));
    const targets = companies.filter(c => c.stance !== 'Ruled out' && !c.sweepOff && (selected ? selected.includes(c.name) : c.flag || eligible(c) && (dormant || c.stance !== 'Dormant'))).map((c) => ({ c, board: knownBoard(c, postings) ?? (selected ? null : pageOf(c)) })).filter((t) => t.board);
    const out = targets.map(({ c, board }) => ({ company: c.name, ...board, status: 'error', roles: [], intake: intakeAudit([{ ...intakeSource(c.name, 'board', 'failed'), board: board.kind }]) }));
    await pool(targets.map((t, i) => ({ t, i })), 6, async ({ t, i }) => { // objects: pool stops on a falsy item
        const roles = await fetchRoles(t.board, { ...deps, isRole });
        if (!roles) return;
        const source = { ...intakeSource(t.c.name, 'board', roles.intake.status), board: t.board.kind, received: roles.intake.received, invalid: roles.intake.invalid };
        const senior = [], rejected = [];
        for (const role of roles) {
            const reason = !isRole(role.title) ? 'title does not match role intake' : hasWord(role.title, drop) ? 'title has a dropped word' : null;
            if (reason) {
                source.rejected++;
                if (rejected.length < INTAKE_SAMPLE_LIMIT) rejected.push(intakeRejection({ ...role, company: t.c.name }, t.c.name, reason));
            } else {
                senior.push(role);
                source[have.has(role.id) ? 'duplicates' : 'accepted']++;
            }
        }
        out[i].intake = intakeAudit([source], rejected, source.rejected > rejected.length);
        out[i].total = senior.length;
        out[i].status = 'ok';
        out[i].seen = senior.map((r) => r.id);
        out[i].urls = Object.fromEntries(senior.map((r) => [r.id, r.url]));
        out[i].roles = senior.filter((r) => !have.has(r.id));
    });
    return out;
}
