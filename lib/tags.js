import { companyKey } from './keys.js';

export const squash = (s) => String(s ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, '');
export const sameRole = (a, b) => a === b || (a.length > 8 && b.length > 8 && (a.includes(b) || b.includes(a)));

export const activeApplication = (company) => (company.applications ?? []).find((a) => a.outcome === 'applied');

export const isProtected = (company) => Boolean(activeApplication(company)) || company.stance === 'Ruled out';

export const jobEntry = (company, posting) => {
    const jobs = company.jobs ?? {};
    return jobs[posting.id] ?? Object.values(jobs).find((j) => j.leadKey === posting.leadKey);
};

// A feed's copy of a job (Jobicy…) gets its own id and often a reworded title ("Founding X" listed as "X team").
// On a company's own board those words can tell two openings apart, so only feed copies ignore them.
const roleKey = (leadKey) => String(leadKey ?? '').replace('::founding', '::').replace(/(team|remote)+$/, '');
const sameLead = (app, posting) => app.leadKey === posting.leadKey || (Boolean(posting.feed) && roleKey(app.leadKey) === roleKey(posting.leadKey));

export const applicationFor = (company, posting) => {
    const apps = company.applications ?? [];
    const mine = apps.filter((a) => a.postingId === posting.id);
    const same = mine.length ? mine : apps.filter((a) => sameLead(a, posting));
    return same.find((a) => a.outcome === 'applied') ?? same[0];
};

// An application that holds this job back from Apply, Applying and Saved: one for this posting, or an open one for the same role.
// A closed application for an earlier posting with the same title does not, unless this is a feed's copy: that is the old job again.
export const appliedTo = (company, posting) => (company.applications ?? [])
    .find((a) => a.postingId === posting.id || ((a.outcome === 'applied' || posting.feed) && sameLead(a, posting)));

export const companyOf = (companies, posting) => companies.find((c) => c.key === posting.companyKey
    || (c.aliases ?? []).some((a) => companyKey(a) === posting.companyKey));

// Every key a company's postings can carry: its own, plus those of companies merged into it.
export const companyKeys = (company) => new Set([company.key, ...(company.aliases ?? []).map(companyKey)]);

// The title part of a lead key, which survives a merge (the company part is the old name's).
export const roleOf = (leadKey) => String(leadKey ?? '').replace(/^.*?::/, '');

// Is the same title at the company already on file? A taken-down posting doesn't count (a repost is a new job), unless it
// went on or after `goneSince`: a feed keeps its copy of a closed job for a while.
export const sameOpenRole = (postings, company, leadKey, goneSince = '') => {
    const keys = companyKeys(company), role = roleOf(leadKey);
    return postings.some((p) => keys.has(p.companyKey) && roleOf(p.leadKey) === role
        && (p.posted !== 'no' || (goneSince !== '' && String(p.goneAt ?? '') >= goneSince)));
};

// The postings a company could own (its key or an alias key, as companyOf matches), grouped once. Per-company
// filters over every posting cost seconds on a full list (2,800 companies × 8,000 postings).
export function postingsOf(postings) {
    const byKey = new Map();
    for (const p of postings) { const l = byKey.get(p.companyKey); if (l) l.push(p); else byKey.set(p.companyKey, [p]); }
    return (c) => [...companyKeys(c)].flatMap((k) => byKey.get(k) ?? []);
}

// companyOf for many postings against one list: builds the key and alias index once. First company wins, like companyOf's find.
export const companyFinder = (companies) => {
    const byKey = new Map();
    for (const c of companies) for (const k of companyKeys(c)) if (!byKey.has(k)) byKey.set(k, c);
    return (posting) => byKey.get(posting.companyKey);
};

// A ruled-out company has no active lead, whatever its postings say.
export const hasActiveLead = (company, postings) => company.stance !== 'Ruled out' && postings.some((p) => {
    if (companyOf([company], p) !== company || !p.wasLead || p.posted === 'no' || applicationFor(company, p)) return false;
    const e = jobEntry(company, p);
    return !e || e.state === 'saved' || e.state === 'applying';
});

const OUTCOMES = { rejected: 'Rejected', passed: 'Passed', 'no response': 'No response' };

export const pastOutcomes = (company) => (company.applications ?? [])
    .filter((a) => OUTCOMES[a.outcome])
    .map((a) => `${OUTCOMES[a.outcome]} ${a.outcomeOn ?? ''}`.trim());

// A job Re-check scores: saved, applying or flagged, still listed, company not Ruled out, and shown on New (no application holds it back).
// Applying is in: it's the last stop before sending, when a changed score matters most.
export const inRescoreScope = (company, posting) => company.stance !== 'Ruled out' && posting.posted !== 'no' && !posting.goneAt && !appliedTo(company, posting)
    && (['saved', 'applying'].includes(jobEntry(company, posting)?.state) || Boolean(company.jobFlags?.[posting.id]));

// Re-check all: the saved set, plus open leads and near misses (passes scored 2-3) the owner hasn't decided on.
// A near miss that now scores 4+ becomes a lead (lib/rescore.js applyRescore).
export const inWideRescoreScope = (company, posting) => inRescoreScope(company, posting)
    || (company.stance !== 'Ruled out' && posting.posted !== 'no' && !posting.goneAt && !appliedTo(company, posting) && !jobEntry(company, posting)
        && ((posting.wasLead && posting.modelSays === 'lead') || (posting.modelSays === 'pass' && posting.filteredBy == null && [2, 3].includes(posting.fit))));
