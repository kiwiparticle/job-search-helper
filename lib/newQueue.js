// Pure: the New queue and the Jobs list are derived from companies and postings, never stored.
// Browser-safe (no node: imports). Nothing here reads a run list or a date.
import { activeApplication, applicationFor, appliedTo, companyFinder, companyOf, inRescoreScope, inWideRescoreScope, jobEntry, postingsOf } from './tags.js';

const ORDER = ['flagged', 'applying', 'lead', 'recovered', 'updated', 'unjudged', 'gone', 'proposal'];

export const nowPass = (posting) => Boolean(posting.wasLead) && posting.modelSays === 'pass';

// A lead is in New only while the company is open to it and no job or application already covers the role.
const isNewLead = (company, posting) => posting.wasLead
    && !jobEntry(company, posting)
    && !applicationFor(company, posting)
    && posting.posted !== 'no'
    && company.stance !== 'Ruled out'
    && !activeApplication(company);

// A role a script found on a company's board that no model has judged yet. New lists exactly these and Judge roles
// judges exactly these. A swept role shows once title triage has kept it (triage drops junk titles after each sweep).
export const isUnjudged = (company, posting) => posting.modelSays === ''
    && (posting.source !== 'sweep' || Boolean(posting.triage))
    && !company.sweepOff
    && !jobEntry(company, posting)
    && !applicationFor(company, posting)
    && posting.posted !== 'no'
    && company.stance !== 'Ruled out'
    && !activeApplication(company);

// A swept role the next triage run would pick (lib/triage.js pickRoles). `filtered`: one the sweep filter dropped, for rescue.
export const awaitsTriage = (company, posting, { filtered = false } = {}) => !posting.triage && posting.source === 'sweep' && posting.posted !== 'no'
    && (filtered ? posting.modelSays === 'pass' && posting.filteredBy != null : posting.modelSays === '')
    && Boolean(company && company.stance !== 'Ruled out' && !company.sweepOff && !activeApplication(company) && !jobEntry(company, posting) && !applicationFor(company, posting));

export function triageWaiting(companies, postings) {
    const ownerOf = companyFinder(companies);
    return postings.filter((p) => awaitsTriage(ownerOf(p), p)).length;
}

const goneItems = (company, posting) => {
    const entry = jobEntry(company, posting);
    const app = applicationFor(company, posting);
    const records = [['saved', 'applying'].includes(entry?.state) ? entry : null, app?.outcome === 'applied' ? app : null].filter(Boolean);
    return records.some((r) => r.seenGone !== posting.goneAt);
};

// A saved job a search changed (pay, fit, verdict: lib/postings.js jobChanges) since the owner last marked it seen.
export const isUpdated = (company, posting) => {
    const entry = jobEntry(company, posting);
    return Boolean(posting.update) && entry?.state === 'saved' && entry.seenUpdate !== posting.update.run
        && !applicationFor(company, posting)
        && posting.posted !== 'no'
        && company.stance !== 'Ruled out'
        && !company.jobFlags?.[posting.id];
};

// A flagged company is watched: every role first seen since the flag shows under it in Flagged, judged or not,
// even with an active application. Sweep-filter drops stay out (wrong title words or location).
const isWatched = (company, posting) => Boolean(company.flag)
    && company.stance !== 'Ruled out'
    && String(posting.firstRun ?? '').slice(0, 10) >= company.flag.at
    && posting.filteredBy == null
    && posting.posted !== 'no'
    && !company.jobFlags?.[posting.id]
    && !jobEntry(company, posting)
    && !applicationFor(company, posting);

export function newQueue(companies, postings) {
    const items = [];
    for (const company of companies) {
        if (company.stance !== 'Ruled out') { // Rule out clears flags; never show stale ones
            if (company.flag) items.push({ kind: 'flagged', about: 'company', company: company.name, at: company.flag.at });
            for (const [postingId, f] of Object.entries(company.jobFlags ?? {})) items.push({ kind: 'flagged', about: 'job', company: company.name, postingId, at: f.at });
        }
        for (const [postingId, e] of Object.entries(company.stance === 'Ruled out' ? {} : company.jobs ?? {})) {
            if (e.state === 'applying' && !appliedTo(company, { id: postingId, leadKey: e.leadKey })) items.push({ kind: 'applying', about: 'job', company: company.name, postingId, at: e.at });
        }
        for (const proposal of company.proposals ?? []) items.push({ kind: 'proposal', about: 'company', company: company.name, proposalId: proposal.id });
    }
    const ownerOf = companyFinder(companies);
    for (const posting of postings) {
        const company = ownerOf(posting);
        if (!company) continue;
        const watched = isWatched(company, posting);
        if (watched) items.push({ kind: 'flagged', about: 'job', company: company.name, postingId: posting.id, at: String(posting.firstRun).slice(0, 10), watched: true });
        const flagged = watched || Boolean(company.jobFlags?.[posting.id]); // listed above, not again as lead or unjudged
        // A lead the recovery run brought back from the passed pile gets its own group.
        if (!flagged && isNewLead(company, posting)) items.push({ kind: posting.recovery?.state === 'recovered' ? 'recovered' : 'lead', about: 'job', company: company.name, postingId: posting.id });
        if (!flagged && isUnjudged(company, posting)) items.push({ kind: 'unjudged', about: 'job', company: company.name, postingId: posting.id });
        if (isUpdated(company, posting)) items.push({ kind: 'updated', about: 'job', company: company.name, postingId: posting.id });
        if (posting.goneAt && goneItems(company, posting)) items.push({ kind: 'gone', about: 'job', company: company.name, postingId: posting.id });
    }
    return items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || ((a.kind === 'flagged' || a.kind === 'applying') && b.at.localeCompare(a.at)) || a.company.localeCompare(b.company));
}

export function jobsList(companies, postings) {
    const ownerOf = companyFinder(companies);
    return postings.flatMap((posting) => {
        const company = ownerOf(posting);
        if (!company || company.stance === 'Ruled out' || posting.posted === 'no') return [];
        const entry = jobEntry(company, posting);
        if (entry?.state === 'skipped') return [];
        if (!posting.wasLead && !['saved', 'applying'].includes(entry?.state)) return [];
        // Nothing left to do: the application ended, or the listing was taken down with none open.
        const app = appliedTo(company, posting);
        const closed = app ? app.outcome !== 'applied' : Boolean(posting.goneAt);
        return [{ posting, company, entry, closed }];
    });
}

// Saved jobs grouped by company, best fit first. A job with its own application lives on Applications instead.
export function savedGroups(companies, postings) {
    const groups = [], ofCompany = postingsOf(postings);
    for (const company of companies) {
        if (company.stance === 'Ruled out' || !Object.values(company.jobs ?? {}).some((e) => e.state === 'saved')) continue;
        const mine = ofCompany(company);
        const roles = [];
        for (const [postingId, entry] of Object.entries(company.jobs ?? {})) {
            if (entry.state !== 'saved') continue;
            const posting = mine.find((p) => p.id === postingId) ?? mine.find((p) => entry.leadKey && p.leadKey === entry.leadKey);
            if (appliedTo(company, posting ?? { id: postingId, leadKey: entry.leadKey })) continue;
            // A later search can set fit again; the arrow shows only while the re-check's score stands.
            const { fitFrom, fitTo } = posting?.rescore && posting.fit === posting.rescore.fitTo ? posting.rescore : {};
            roles.push({
                postingId, role: entry.role, fit: posting?.fit ?? null,
                move: fitTo > fitFrom ? 'up' : fitTo < fitFrom ? 'down' : null,
                gone: Boolean(posting && (posting.posted === 'no' || posting.goneAt)),
                flagged: Boolean(company.jobFlags?.[postingId]),
                hasPosting: Boolean(posting), postingRowId: posting?.id ?? null,
            });
        }
        if (!roles.length) continue;
        roles.sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1) || a.role.localeCompare(b.role));
        groups.push({ company: company.name, key: company.key, best: roles[0].fit, roles });
    }
    return groups.sort((a, b) => (b.best ?? -1) - (a.best ?? -1) || a.company.localeCompare(b.company));
}

// How many jobs a Re-check scores: lib/rescore.js pickJobs' rule (saved or flagged, with a posting row), counted without the model context.
// `wide`: Re-check all (also open leads and near misses), across all its batches.
export function rescoreCount(companies, postings, { wide = false } = {}) {
    const inScope = wide ? inWideRescoreScope : inRescoreScope;
    const ownerOf = companyFinder(companies);
    return postings.filter((p) => {
        const c = ownerOf(p);
        return c && inScope(c, p);
    }).length;
}

// Skipped jobs that were saved when the owner skipped them, newest first, so Passed can offer them back.
export function droppedFromSaved(companies) {
    return companies
        .filter((c) => c.stance !== 'Ruled out')
        .flatMap((c) => Object.entries(c.jobs ?? {})
            .filter(([, e]) => e.state === 'skipped' && e.fromSaved)
            .map(([postingId, e]) => ({
                company: c.name, key: c.key, postingId, role: e.role, ...(e.url && { url: e.url }),
                leadKey: e.leadKey, at: e.at, fromSaved: e.fromSaved, reasons: e.reasons ?? [],
            })))
        .sort((a, b) => b.fromSaved.localeCompare(a.fromSaved) || a.company.localeCompare(b.company));
}
