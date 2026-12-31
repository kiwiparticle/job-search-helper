import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const STRINGS = ['who', 'levels', 'levelsOut', 'stack', 'location', 'strengths', 'offStack', 'domainsFirst', 'fitRubric', 'tieBreak', 'exclusions'];

// Parse step: missing strings read as '', a bad payFloor as null, currency defaults to USD.
export function cleanProfile(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const p = {};
    for (const k of STRINGS) p[k] = typeof r[k] === 'string' ? r[k] : '';
    p.payFloor = Number.isFinite(r.payFloor) && r.payFloor > 0 ? r.payFloor : null;
    p.currency = typeof r.currency === 'string' && r.currency ? r.currency : 'USD';
    return p;
}

export function loadProfile(repoDir) {
    try {
        return cleanProfile(JSON.parse(readFileSync(join(repoDir, 'data/profile.json'), 'utf8')));
    } catch {
        throw new Error('data/profile.json is missing or broken: copy examples/data/profile.json and edit it');
    }
}

const floorText = ({ payFloor, currency }) => {
    if (payFloor === null) return 'none';
    const n = payFloor.toLocaleString('en-US');
    return currency === 'USD' ? `$${n}` : `${n} ${currency}`;
};

export function profileSlots(p) {
    return {
        PROFILE_WHO: p.who,
        PROFILE_LEVELS: p.levels,
        PROFILE_LEVELS_OUT: p.levelsOut,
        PROFILE_STACK: p.stack,
        PROFILE_LOCATION: p.location,
        PROFILE_STRENGTHS: p.strengths,
        PROFILE_OFF_STACK: p.offStack,
        PROFILE_DOMAINS_FIRST: p.domainsFirst,
        PROFILE_FIT_RUBRIC: p.fitRubric,
        PROFILE_PAY_FLOOR: floorText(p),
        PROFILE_EXCLUSIONS: p.exclusions || 'Use the explicit exclusions in the owner instructions.',
        PROFILE_DECISION_RULES: decisionRules(p),
        // the owner's own tie-break line, else one tied to the floor
        PROFILE_TIE_BREAK: p.tieBreak || `Pay breaks ties: when a role sits between two scores, a posted top of range well above ${floorText(p)} rounds it up.`,
    };
}

// All assessment prompts receive the same precedence. Personal values come only from the profile.
export function decisionRules(p) {
    return `## Shared decision rules (current settings)
These rules resolve conflicting workflow wording. Respect every owner skip, exclusion and application decision.
- Base salary floor: ${floorText(p)}. A posted range whose top reaches the floor passes. Benefits, bonuses and equity stay separate and never close a base salary gap. Unknown pay stays unknown; estimates never pass or fail pay.
- Location requirement: ${p.location || 'Use the owner instructions.'} Reject only a documented mismatch; a missing or vague location needs review.
- Company exclusions: ${p.exclusions || 'Use the explicit exclusions in the owner instructions.'}
- A hard rejection requires documented evidence and the exact reason. Confirmed closed jobs, explicit employment/location/pay failures and explicit owner exclusions can be passed. Missing evidence cannot justify a rejection.
- Soft concerns (size, stability, ownership, learnable stack gaps, traditional titles and domain preferences) affect ranking or Human review needed. They are not hard failures. An explicitly unwanted main kind of work can be a near miss after full assessment, with evidence.
- Unknown facts do not lower fit, but where the fit rubric asks for proof to reach a score, a job without that proof stops below it. Fit measures desirability; confidence describes evidence separately. An unusual title alone never proves the work is unsuitable.
- Early triage keeps ambiguous software work for assessment. Read duties before rejecting an institutional or specialist title. A known company can have a new role; check job identity rather than excluding the employer as already known.
- Company-only discoveries stay in company records and run reports. New is for roles, flags and owner actions, not a company-only discovery.`;
}

// Replaces {{NAME}} with env[NAME] ?? slots[NAME] ?? ''. Budget sizing passes env = {} (only the profile text is known then).
export const fillSlots = (text, slots, env = process.env) => text.replace(/\{\{(\w+)\}\}/g, (_, k) => env[k] ?? slots[k] ?? '');
