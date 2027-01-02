// Which companies are due an automatic fill (lib/autoFill.js). Browser-safe: Searches counts them too.
import { fingerprintEmpty, isVertical, lookingUp } from './companies.js';
import { newQueue } from './newQueue.js';

export const FILL_FIELDS = ['website', 'domain', 'size', 'founded', 'funding', 'stability', 'culture', 'facts', 'fingerprint', 'awards'];

const missing = (c, verticals) => FILL_FIELDS.some((f) => (f === 'fingerprint' ? fingerprintEmpty(c[f]) : !c[f]))
    || (c.verticalBy !== 'owner' && !isVertical(c.vertical, verticals));

// Names of the companies behind a New job at `minFit` or better with info missing and no automatic try yet.
export function autoFillTargets(companies, postings, { minFit, verticals }) {
    const byId = new Map(postings.map((p) => [p.id, p]));
    const names = new Set(newQueue(companies, postings)
        .filter((i) => i.postingId && i.kind !== 'gone')
        .filter((i) => { const p = byId.get(i.postingId); return (p?.fit ?? p?.triage?.fit) >= minFit; })
        .map((i) => i.company));
    return companies.filter((c) => names.has(c.name) && !c.factsTried && !lookingUp(c) && missing(c, verticals)).map((c) => c.name);
}
