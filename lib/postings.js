import { blankCompany, findCompany } from './companies.js';
import { CAPS } from './caps.js';
import { sameCompany } from './keys.js';
import { blankPosting } from './postingsFile.js';
import { boardId, jobUrlKey, postingId, sameLink, sameOpening } from './postingId.js';
import { isProtected, jobEntry, applicationFor, companyKeys, companyOf } from './tags.js';

// A find is a role (gets a posting) or company-only (no posting). Board id wins, then the model's kind, then the verdict.
// A "role" like "No qualifying opening" is a note about the company, never a job, whatever the model says.
const NO_ROLE = /^(no|none|n\/a|not)\b|\b(no (qualifying|current|open|engineering|matching) (opening|role|position)s?)\b/i;
export const findKind = (lead, isLead) => (!String(lead.role ?? '').trim() || NO_ROLE.test(String(lead.role).trim()) ? 'company' : boardId(lead.url) ? 'role' : lead.kind ?? (isLead ? 'role' : 'company'));

// The dollar amounts in a pay text, so rewording ("$150k" vs "$150,000 (Built In copy)") is not a change.
const RANGE = /\$\s?(\d[\d,]*(?:\.\d+)?)\s?(k\b)?(?:\s*(?:-|–|—|to)\s*\$?\s?(\d[\d,]*(?:\.\d+)?)\s?(k\b)?)?/gi;
const payAmounts = (text) => [...String(text ?? '').matchAll(RANGE)]
    .flatMap(([, a, ak, b, bk]) => [a, b].filter(Boolean).map((s) => {
        const n = Number(s.replace(/,/g, ''));
        return (ak || bk) && n < 1000 ? n * 1000 : n; // "$154–220k": a k on either end covers both
    }))
    .filter((n) => n >= 1000).sort((x, y) => x - y).join(',');

// "$154–220k" counts; "Not posted (posting blocked)" doesn't.
export const hasFigure = (text) => /\$\s?\d|\d\s?k\b/i.test(String(text ?? ''));

// What a search changed on a job the owner saved: new pay, a fit move or a new verdict. Wording changes don't count.
export function jobChanges(before, after) {
    const what = [];
    const was = payAmounts(before.pay), now = payAmounts(after.pay);
    if (now && now !== was) what.push(was ? 'pay changed' : 'pay found');
    if (before.fit && after.fit && before.fit !== after.fit) what.push(`fit ${before.fit}→${after.fit}`);
    if (before.modelSays && before.modelSays !== after.modelSays) what.push(after.modelSays === 'lead' ? 'now a lead' : 'now a pass');
    return what;
}

// Why a run judged a job as it did: the first model note, then its points against.
const opinionsOf = (lead) => Object.values(lead.opinions ?? { claude: lead.claude, codex: lead.codex }).filter(Boolean);
export function runWhy(lead) {
    const ops = opinionsOf(lead);
    const note = ops.find((v) => v.note)?.note ?? '';
    const against = [...new Set(ops.flatMap((v) => v.assessment?.against ?? []).filter((a) => typeof a === 'string' && a.trim()))];
    return [String(note).trim(), against.length ? `Against: ${against.join(' ')}` : ''].filter(Boolean).join(' ').slice(0, CAPS.basis);
}

// Run names sort by date, then by the HHMM suffix when there is one ("2026-11-16-daily-1000").
const order = (r) => String(r).slice(0, 10) + (String(r).match(/-(\d{4,6})$/)?.[1] ?? '');

// Pure: returns new companies and postings, never mutates the input. Idempotent per run.
export function attachRun({ companies, postings }, { run, leads = [], nearMisses = [], models = ['claude', 'codex'], newAllowance = CAPS.newCompanies, blocked = [] }) {
    let allowance = newAllowance;
    const over = new Set();
    const cos = structuredClone(companies);
    const posts = structuredClone(postings);
    const notes = [];
    // Company facts a find filled in, logged like patch changes so Undo covers them.
    const changes = [];
    const findOf = new Map(); // posting id → its find's key; a saved job keeps its own leadKey when a run rewords the title
    const items = [...leads.map((l) => [l, true]), ...nearMisses.map((l) => [l, false])];
    for (const [lead, isLead] of items) {
        let co = findCompany(cos, lead.company);
        if (!co) {
            // Shared limit with the patches: no company or posting for a find past it (blocked names were already refused).
            if (blocked.some((n) => sameCompany(n, lead.company))) continue;
            if (allowance <= 0) {
                if (!over.has(lead.company)) notes.push(`${lead.company}: over the ${CAPS.newCompanies}-new-companies limit`);
                over.add(lead.company);
                continue;
            }
            allowance--;
            co = { ...blankCompany(lead.company), newFromRun: true };
            cos.push(co);
        }
        if (co.stance === 'Ruled out') continue;
        if (!isProtected(co)) {
            const fields = {};
            for (const f of ['size', 'founded', 'facts', 'domain', 'vertical']) if (!co[f] && lead[f]) { fields[f] = { from: co[f] ?? '', to: lead[f] }; co[f] = lead[f]; }
            if (Object.keys(fields).length) changes.push({ company: co.name, by: lead.foundBy ?? 'run', fields });
        }
        if (findKind(lead, isLead) === 'company') continue;

        const id = postingId(lead);
        // The same job link at the company is the same job, whatever the model called the role this time.
        // A swept role still waiting for a verdict is matched by its exact link first: page-swept ids (page:…) and
        // short job links (Jobvite's /job/oEHwAfwb) match neither the id nor sameLink, which left them unjudged forever.
        // Any searcher's link counts: one model may rewrite the link it was handed while another keeps it.
        // A remote-job feed role (Jobicy, We Work Remotely…) is judged at the company's own posting, so its link always
        // changes: sameOpening matches it by title, judged or not, or New would list the job twice.
        const links = new Set([lead.url, ...Object.values(lead.urls ?? {})].filter(Boolean));
        const keys = companyKeys(co);
        let p = posts.find((x) => x.source === 'sweep' && x.modelSays === '' && keys.has(x.companyKey) && links.has(x.url))
            ?? posts.find((x) => x.id === id) ?? sameLink(posts, co, lead.url) ?? sameOpening(posts, co, lead.key, lead.url);
        if (p && order(run) < order(p.lastRun)) {
            // An older run never moves a posting backward.
            if (!p.firstRun || order(run) < order(p.firstRun)) p.firstRun = run;
            continue;
        }
        if (!p) {
            p = blankPosting({ id, companyKey: co.key, leadKey: lead.key, role: lead.role, url: lead.url ?? '', source: 'run' });
            p.firstRun = run;
            posts.push(p);
        } else {
            const owner = companyOf(cos, p);
            if (owner !== co) notes.push(`${id} reported under ${lead.company}, kept under ${owner?.name ?? p.companyKey}`);
            if (!p.firstRun) p.firstRun = run;
            // Owner-touched postings and finds under another company name keep their identity fields.
            if (owner === co && !(jobEntry(owner, p) || applicationFor(owner, p))) {
                if (lead.role) p.role = lead.role;
                if (lead.url && (jobUrlKey(lead.url) || !jobUrlKey(p.url))) p.url = lead.url; // a careers index never replaces the job's own link
                p.leadKey = lead.key;
            }
        }
        const before = p.lastRun ? { pay: p.pay, fit: p.fit, modelSays: p.modelSays } : null; // null: first sighting
        p.lastRun = run;
        findOf.set(p.id, lead.key);
        p.runs = [...new Set([...(p.runs ?? []), run])].slice(-20); // review history; the job page lists the earlier ones
        if (lead.pay && (hasFigure(lead.pay) || !hasFigure(p.pay))) p.pay = lead.pay;
        if (lead.fit) p.fit = lead.fit;
        if (lead.solo) p.solo = lead.solo; // the posting's evidence the owner works alone; the page shows a Solo tag
        // Travel past the owner's rule shows as a tag; a run whose models all say it fits clears it, one that didn't check keeps it.
        const travel = models.flatMap((m) => ((lead.opinions?.[m] ?? lead[m])?.checks ?? []).filter((c) => c?.label === 'Travel'));
        const tooMuch = travel.find((c) => c.mark === 'concern');
        if (tooMuch) p.travel = String(tooMuch.value ?? '').slice(0, CAPS.check) || 'Travel';
        else if (travel.length) delete p.travel;
        if (lead.payEstimate) p.payEstimate = lead.payEstimate; // unverified; the page shows it as "Est." when pay is empty
        p.modelSays = isLead ? 'lead' : 'pass';
        p.wasLead ||= isLead;
        delete p.disputed;
        // A saved job a search changed shows again in New (Updated) until the owner marks it seen. Changes since
        // the last unseen update add up.
        const entry = jobEntry(co, p);
        const what = before && entry?.state === 'saved' && !applicationFor(co, p) ? jobChanges(before, p) : [];
        if (what.length) {
            const unseen = p.update && entry.seenUpdate !== p.update.run ? p.update.what : [];
            const why = runWhy(lead);
            p.update = { run, what: [...new Set([...unseen, ...what])], ...(why && { why }) };
        }
        for (const m of models) {
            const op = lead.opinions?.[m] ?? lead[m];
            if (op?.verdict) (p.verdicts ??= {})[m] = String(op.verdict).slice(0, 100);
        }
    }
    return { companies: cos, postings: posts, notes, changes, findOf };
}

// The note the Passed page shows per pass: the first model note on the posting's find (web/src/models.js opinionsOf order).
export function passReasonRows({ postings, findOf }, leads, run, at) {
    const byKey = new Map(leads.map((l) => [l.key, l]));
    const rows = [];
    for (const p of postings) {
        if (p.lastRun !== run || p.modelSays !== 'pass') continue;
        const lead = byKey.get(findOf.get(p.id));
        const note = lead && opinionsOf(lead).find((v) => v.note)?.note;
        if (note) rows.push({ postingId: p.id, run, reason: String(note), at });
    }
    return rows;
}
