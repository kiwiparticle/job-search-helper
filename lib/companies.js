import { companyKey, sameCompany } from './keys.js';

export const STANCES = ['Watching', 'Dormant', 'To review', 'Ruled out'];
export const FACT_FIELDS = ['verdict', 'fingerprint', 'domain', 'awards', 'reason', 'recheckTrigger', 'website', 'careersUrl', 'jobsUrl', 'size', 'founded', 'funding', 'stability', 'culture', 'facts'];
// A company's vertical is one `name` from data/verticals.json, or Other. Anything else (a renamed vertical) counts as unset.
export const OTHER_VERTICAL = 'Other';
export const isVertical = (value, names) => value === OTHER_VERTICAL || names.includes(value);
export const URL_FIELDS = ['website', 'careersUrl', 'jobsUrl'];

// The 1-5 score a model wrote at the start of `fingerprint` ("4/5 solid; ..."). Null for "Unscored ..." or anything else.
export function fingerprintScore(fingerprint) {
    const m = (fingerprint ?? '').match(/^\s*([1-5](?:\.\d)?)\s*(?:\/\s*5)?(?![\d.])/);
    return m ? Number(m[1]) : null;
}

// How sure that score is: `solid` (independent evidence) or `some`. Null with no score, or for text from before the word existed.
export function fingerprintConfidence(fingerprint) {
    const m = (fingerprint ?? '').match(/^\s*[1-5](?:\.\d)?\s*(?:\/\s*5)?\s+(solid|some)\b/i);
    return m ? m[1].toLowerCase() : null;
}

// A fingerprint with no score ("Unscored — thin evidence", "Thin - ...") counts as empty, so a fill tries again.
// "Pace fail" is a real verdict, not a gap.
export const fingerprintEmpty = (fingerprint) => fingerprintScore(fingerprint) === null && !/pace fail/i.test(fingerprint ?? '');

// A lookup that failed never clears its mark, so one older than this counts as over.
const FILL_MINUTES = 30;
export const lookingUp = (c, now = Date.now()) => Boolean(c.fillRequested) && now - Date.parse(c.fillRequested) < FILL_MINUTES * 60_000;

// Saving a job looks the company up when its culture or fingerprint is still missing.
export const needsCultureFill = (c, now) => !lookingUp(c, now) && (!c.culture || fingerprintEmpty(c.fingerprint));

export const parseCompanies = (text) => String(text)
    .split('\n')
    .map((line, i) => ({ line: line.trim(), n: i + 1 }))
    .filter(({ line }) => line)
    .map(({ line, n }) => {
        try {
            const v = JSON.parse(line);
            if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
            return v;
        } catch (e) {
            throw new Error(`companies.jsonl line ${n}: ${e.message}`);
        }
    });

export const renderCompanies = (list) => [...list]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ key, ...rest }) => `${JSON.stringify({ key, ...rest })}\n`)
    .join('');

const namesOf = (r) => [r.name, ...(r.aliases ?? [])];

export const findCompany = (list, name) => list.find((r) => namesOf(r).some((n) => sameCompany(name, n)));

export const blankCompany = (name) => ({
    key: companyKey(name),
    name,
    aliases: [],
    stance: '',
    ...Object.fromEntries(FACT_FIELDS.map((f) => [f, ''])),
    lastChecked: '',
    rolesSkipped: [],
    jobs: {},
    applications: [],
    proposals: [],
    events: [],
});
