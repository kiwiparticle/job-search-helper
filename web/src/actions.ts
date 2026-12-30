import type { ModelPick } from './components/ModelPicker';
import { JUDGE_BATCH } from '../../lib/chain.js';

export type ItemType = 'job' | 'company' | 'kit';
export type Ctx = {
    company: string; role?: string; url?: string; pieces?: string; workflow?: string; workflowLabel?: string;
    postingId?: string; leadKey?: string; kit?: string; topic?: string; careersUrl?: string; jobsUrl?: string; sweepOff?: boolean; applied?: boolean;
    closedApplication?: string; // id of a rejected, passed or unanswered application for this job
};
export type Option = { value: string; label: string };
type ParamBase =
    | { kind: 'text'; name: string; label: string; required?: boolean; type?: 'url'; initial?: (ctx: Ctx) => string }
    | { kind: 'textarea'; name: string; label: string; required?: boolean; max?: number; initial?: (ctx: Ctx) => string }
    // One-tap reasons from data/reasons.json: a chip submits at once, its text put before what was typed in `into`.
    | { kind: 'reasons'; name: string; list: 'skip' | 'save' | 'ruleOut'; into: string }
    | { kind: 'choice'; name: string; label: string; options: Option[]; default: string }
    | { kind: 'checks'; name: string; label: string; options: (ctx: Ctx) => Option[]; required?: boolean }
    | { kind: 'model'; name: string; label: string; workflow: 'fill' | 'ask'; extra?: Option[] }
    | { kind: 'verticals'; name: string; label: string }
    | { kind: 'searchModels' };
export type Param = ParamBase & { show?: (ctx: Ctx) => boolean };
export type ActionDef = {
    id: string;
    label: string | ((ctx: Ctx) => string);
    danger?: boolean;
    plain?: boolean; // its submit button is not violet: Skip must not look like Apply
    last?: boolean; // the menu shows it after the page's own items
    tip: string;
    items: ItemType[];
    params: Param[];
    submit: string;
    workflow?: string; // default workflow for the model fields
    disabled?: (working: string[]) => boolean;
    title?: (ctx: Ctx) => string;
    available?: (ctx: Ctx) => boolean;
    body: (ctx: Ctx, values: Record<string, string>, pick: ModelPick) => Record<string, unknown>;
    done: (ctx: Ctx, values: Record<string, string>, label: (id: string) => string) => string;
};

export const labelOf = (def: ActionDef, ctx: Ctx): string => (typeof def.label === 'function' ? def.label(ctx) : def.label);

// No visible field for this ctx: choosing it posts straight away.
export const isDirect = (def: ActionDef, ctx: Ctx): boolean => def.params.every((p) => !(p.show?.(ctx) ?? true));

export const REVIEW_JOB: ActionDef = {
    workflow: 'job',
    id: 'reviewJob',
    label: 'Review…',
    tip: 'Choose the models, then they read this posting and write it up, like a search find. Takes a few minutes.',
    items: ['job'],
    params: [{ kind: 'searchModels' }],
    submit: 'Start',
    disabled: (w) => w.length > 0,
    available: (c) => Boolean(c.url && c.role),
    body: (c, _v, pick) => ({ type: 'reviewJob', company: c.company, role: c.role, url: c.url, ...pick }),
    done: (c) => `Reviewing ${c.role}. The write-up shows here in a few minutes.`,
};

export const SEARCH_JOB: ActionDef = {
    workflow: 'job',
    id: 'searchJob',
    label: 'Search a job…',
    tip: 'Save a job by its link and have the models you pick screen it. The write-up lands in New in a few minutes.',
    items: ['company'],
    params: [
        { kind: 'text', name: 'role', label: 'Role', required: true },
        { kind: 'text', name: 'url', label: 'Link to the posting', required: true, type: 'url' },
        { kind: 'searchModels' },
    ],
    submit: 'Start',
    body: (c, v, pick) => ({ type: 'searchJob', company: c.company, role: v.role, url: v.url, ...pick }),
    done: (_c, v) => `Searching ${v.role}. The write-up shows in New in a few minutes.`,
};

export const FILL_FACTS: ActionDef = {
    id: 'fillFacts',
    label: 'Look up company facts…',
    tip: 'Ask a model to look up size, domain, founding year, culture score and other missing facts. Fills only empty fields. Uses a model, takes about 2 minutes.',
    items: ['company'],
    params: [{ kind: 'model', name: 'model', label: 'Who looks up facts', workflow: 'fill' }],
    submit: 'Start',
    disabled: (w) => w.some((l) => l.startsWith('Looking up facts')),
    // fill.yml runs claude when no model is sent.
    body: (c, v) => ({ type: 'fillFacts', company: c.company, ...(v.model !== 'claude' && { model: v.model }) }),
    done: () => 'Looking it up. This takes about 2 minutes.',
};

export const ASK: ActionDef = {
    id: 'ask',
    label: 'Ask a question…',
    tip: 'Ask the models a question about this company. Answers take a few minutes.',
    items: ['company'],
    params: [
        { kind: 'textarea', name: 'question', label: 'Question', required: true, max: 4000 },
        { kind: 'model', name: 'model', label: 'Who answers', workflow: 'ask', extra: [{ value: 'both', label: 'Both (each answers on its own)' }] },
    ],
    submit: 'Ask',
    title: (c) => (c.postingId || c.kit ? `Ask about ${c.role ? `the ${c.role} job` : 'this job'}` : 'Ask a question'),
    body: (c, v) => ({ type: 'ask', company: c.company, model: v.model, question: v.question, ...(c.postingId && { postingId: c.postingId }), ...(c.kit && { kit: c.kit }) }),
    done: (_c, v, label) => `Asked ${v.model === 'both' ? 'both models' : label(v.model)}. The answer shows here in a few minutes.`,
};

const KIT_MODELS: Option[] = [{ value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }];
const kitAction = (id: string, label: string): Pick<ActionDef, 'id' | 'label' | 'items' | 'submit' | 'disabled' | 'title'> => ({
    id, label, items: ['kit'], submit: 'Start', disabled: (w) => w.length > 0, title: () => label.replace(/…$/, ''),
});
// A piece's buttons wait only for runs on that piece, or on the whole kit. Another piece's rewrite doesn't block them.
const PIECE_RUN = /^(Revising|Writing) the /;
const pieceBusy = (piece: KitPiece) => (w: string[]) => w.some((l) => !PIECE_RUN.test(l) || l.includes(PIECE_NAME[piece]));

export const KIT_REVIEW: ActionDef = {
    ...kitAction('kitReview', 'Get feedback + questions…'),
    tip: "A fresh look at the current draft, with questions for you to answer. It doesn't change the resume.",
    params: [
        { kind: 'choice', name: 'reviewers', label: 'Who reviews', options: [...KIT_MODELS, { value: 'both', label: 'Both (each reviews on its own)' }], default: 'both' },
        { kind: 'textarea', name: 'note', label: 'Note for the reviewers', max: 2000 },
    ],
    body: (c, v) => ({ type: 'kitReview', company: c.company, role: c.role, reviewers: v.reviewers, note: v.note }),
    done: () => 'Review started. It takes a few minutes.',
};

export type KitPiece = 'resume' | 'cover-letter' | 'answers';
export const PIECE_NAME: Record<KitPiece, string> = { resume: 'resume', 'cover-letter': 'cover letter', answers: 'form answers' };

// Each piece row on the kit page opens one of these with its piece fixed.
// `decided`: the owner's yes and no on the reviewers' suggested changes, sent after the typed note.
export const kitRevise = (piece: 'resume' | 'cover-letter', decided = ''): ActionDef => ({
    ...kitAction('kitRevise', 'Rewrite…'),
    disabled: pieceBusy(piece),
    title: () => `Rewrite the ${PIECE_NAME[piece]} from feedback`,
    tip: `One model rewrites the ${PIECE_NAME[piece]} from the reviews, the critique and your note, then rebuilds its .docx.`,
    params: [
        { kind: 'choice', name: 'reviser', label: 'Who rewrites', options: KIT_MODELS, default: 'claude' },
        { kind: 'textarea', name: 'note', label: 'Note for the model', max: 2000 },
    ],
    body: (c, v) => ({ type: 'kitRevise', company: c.company, role: c.role, reviser: v.reviser, note: [v.note, decided].filter(Boolean).join('\n\n'), ...(piece === 'cover-letter' && { piece }) }),
    done: () => (piece === 'cover-letter' ? 'Revising. A new cover letter and cover-letter.docx land in a few minutes.' : 'Revising. A new draft and resume.docx land in a few minutes.'),
});

// decided: each piece's yes and no on the suggested changes, as in kitRevise.
export const kitReviseAll = (decided: Record<'resume' | 'cover-letter', string>): ActionDef => ({
    ...kitAction('kitReviseAll', 'Rewrite all…'),
    disabled: (w) => pieceBusy('resume')(w) || pieceBusy('cover-letter')(w),
    title: () => 'Rewrite the resume and cover letter from feedback',
    tip: 'Rewrites the resume and the cover letter from the reviews and your note, as two runs at once. Form answers stay as they are.',
    params: [
        { kind: 'choice', name: 'reviser', label: 'Who rewrites', options: KIT_MODELS, default: 'claude' },
        { kind: 'textarea', name: 'note', label: 'Note for the model', max: 2000 },
    ],
    body: (c, v) => ({ type: 'kitReviseAll', company: c.company, role: c.role, reviser: v.reviser,
        notes: { resume: [v.note, decided.resume].filter(Boolean).join('\n\n'), 'cover-letter': [v.note, decided['cover-letter']].filter(Boolean).join('\n\n') } }),
    done: () => 'Revising both. A new draft and cover letter land in a few minutes.',
});

export const kitAdd = (piece: 'cover-letter' | 'answers', again: boolean): ActionDef => ({
    ...kitAction('kitAdd', again ? 'Rewrite…' : 'Write…'),
    disabled: pieceBusy(piece),
    title: () => `${again ? 'Rewrite' : 'Write'} the ${PIECE_NAME[piece]}`,
    tip: again ? `Write the ${PIECE_NAME[piece]} again from scratch. The current one stays in the folder.` : `Write the ${PIECE_NAME[piece]} for this job.`,
    params: [
        { kind: 'choice', name: 'drafter', label: 'Who writes', options: KIT_MODELS, default: 'claude' },
        { kind: 'textarea', name: 'note', label: 'Note for the model', max: 2000 },
    ],
    body: (c, v) => ({ type: 'kitAdd', company: c.company, role: c.role, pieces: piece, drafter: v.drafter, note: v.note }),
    done: () => 'Writing it. The new file lands in a few minutes.',
});

export const RUN_SEARCH: ActionDef = {
    id: 'runSearch',
    label: 'Run with other models…',
    tip: 'Pick the models for this run. Progress shows in the bar.',
    items: [],
    title: (c) => `Run ${c.workflowLabel}`,
    submit: 'Start',
    params: [
        { kind: 'verticals', name: 'topic', label: 'Verticals', show: (c) => c.workflow === 'vertical' },
        { kind: 'choice', name: 'each', label: 'How to search them', default: 'each', show: (c) => c.workflow === 'vertical', options: [
            { value: 'each', label: 'One search per vertical, all at once' },
            { value: 'one', label: 'One search across all of them' },
        ] },
        { kind: 'searchModels' },
    ],
    body: (c, v, pick) => (c.workflow === 'vertical-preferred'
        ? { type: 'run', workflow: 'vertical', topic: '@Preferred', ...pick }
        : { type: 'run', workflow: c.workflow, ...(v.topic && { topic: v.topic }), ...(v.topic?.includes(';') && v.each !== 'one' && { each: true }), ...pick }),
    done: (c, v) => {
        const n = v.topic ? v.topic.split(';').filter(Boolean).length : 0;
        return c.workflow === 'vertical' && n > 1 && v.each !== 'one' ? `${n} searches started, one per vertical. Progress shows in the bar.` : 'Run started. Progress shows in the bar.';
    },
};

// Re-check from Searches: the same confirm as Saved's button, with the count (`workflowLabel`).
export const RECHECK: ActionDef = {
    id: 'recheck',
    label: 'Re-check jobs',
    tip: 'Re-score jobs against today\'s rules.',
    items: [],
    // workflowLabel carries both counts, e.g. "34 saved · 305 in all".
    title: (c) => `Re-score jobs against today's rules (${c.workflowLabel})? No web searches.`,
    submit: 'Re-check',
    params: [{ kind: 'choice', name: 'scope', label: 'Which jobs', default: 'saved', options: [
        { value: 'saved', label: 'Saved, applying and flagged (one run)' },
        { value: 'wide', label: 'All: also open leads and near misses (a run per 100)' },
    ] }],
    body: (_c, v) => ({ type: 'run', workflow: 'rescore', ...(v.scope === 'wide' && { scope: 'wide' }) }),
    done: (_c, v) => (v.scope === 'wide' ? 'Re-checking all jobs, 100 at a time. Scores update as each batch finishes.' : 'Re-check started. Scores update when it finishes.'),
};

export const RECOVER: ActionDef = {
    id: 'recover', label: 'Recover overlooked jobs', items: [], params: [], submit: 'Start recovery',
    title: () => 'Recover overlooked jobs?',
    tip: 'Revisit old model passes and filtered jobs, ten per batch. Stop after ten recoveries or thirty batches. Your own decisions stay protected, and progress is saved for continuation.',
    body: () => ({ type: 'run', workflow: 'recovery' }),
    done: () => 'Recovery queued. Follow its progress on New or Status.',
};

// A search that follows what the owner typed (the Directed page). The page's own box starts it with the default models.
export const DIRECTED_SEARCH: ActionDef = {
    workflow: 'directed',
    id: 'directedSearch',
    label: 'Start with other models…',
    tip: 'Pick the models for this search.',
    items: [],
    title: () => 'Directed search',
    submit: 'Start search',
    params: [{ kind: 'textarea', name: 'topic', label: 'What to search for', required: true, max: 2000, initial: (c) => c.topic ?? '' }, { kind: 'searchModels' }],
    body: (_c, v, pick) => ({ type: 'run', workflow: 'directed', topic: v.topic.trim(), ...pick }),
    done: () => 'Search started. Its leads show on Directed when it finishes.',
};

export const JUDGE_ROLES: ActionDef = {
    workflow: 'tracked',
    id: 'judgeRoles',
    label: 'Judge roles…',
    tip: 'Judges the roles under Found on boards, not reviewed, and nothing else: no board checks. Pick how many and which models. Progress shows in the bar.',
    items: [],
    title: () => 'Judge board roles',
    submit: 'Start',
    params: [
        { kind: 'choice', name: 'count', label: 'How many', default: String(JUDGE_BATCH), options: [{ value: String(JUDGE_BATCH), label: String(JUDGE_BATCH) }, { value: 'all', label: `All, in batches of ${JUDGE_BATCH} until none are left` }] },
        { kind: 'searchModels' },
    ],
    body: (_c, v, pick) => ({ type: 'run', workflow: 'tracked', sweepRoles: v.count === 'all' ? JUDGE_BATCH : Number(v.count), ...(v.count === 'all' && { chain: true }), ...pick }),
    done: (_c, v) => (v.count === 'all' ? `Judging all of them, ${JUDGE_BATCH} at a time per part. Progress shows in the bar.` : 'Run started. Progress shows in the bar.'),
};

export const ADD_JOB: ActionDef = {
    id: 'addJob',
    label: 'Add job by link…',
    tip: 'Add a job you found yourself, using its posting link.',
    items: ['company'],
    params: [
        { kind: 'text', name: 'role', label: 'Role', required: true },
        { kind: 'text', name: 'url', label: 'Link to the posting', required: true, type: 'url' },
    ],
    submit: 'Save',
    body: (c, v) => ({ type: 'addJob', company: c.company, role: v.role, url: v.url }),
    done: (_c, v) => `Added ${v.role}.`,
};

export const MARK_APPLIED: ActionDef = {
    id: 'markApplied',
    label: (c) => (c.role ? 'Mark applied' : 'Mark applied…'),
    tip: 'Record that you applied to this job.',
    items: ['company', 'job', 'kit'],
    available: (c) => !c.applied,
    params: [
        { kind: 'text', name: 'role', label: 'Role', required: true, show: (c) => !c.role },
        { kind: 'text', name: 'url', label: 'Link to the posting (optional)', type: 'url', show: (c) => !c.role },
    ],
    submit: 'Save',
    body: (c, v) => ({
        type: 'markApplied', applicationId: crypto.randomUUID(), company: c.company,
        ...(c.role ? { postingId: c.postingId, leadKey: c.leadKey, role: c.role, url: c.url } : { role: v.role, ...(v.url && { url: v.url }) }),
    }),
    done: (c) => `${c.company}: Applied.`,
};

export const REOPEN_APPLICATION: ActionDef = {
    id: 'reopenApplication',
    label: 'Reopen application',
    tip: 'Mark this application as open again.',
    items: ['job', 'kit'],
    available: (c) => Boolean(c.closedApplication),
    params: [],
    submit: 'Reopen',
    body: (c) => ({ type: 'setOutcome', company: c.company, applicationId: c.closedApplication, outcome: 'applied' }),
    done: (c) => `${c.company}: Reopened.`,
};

export const EDIT_POSTING_LINK: ActionDef = {
    id: 'editPostingLink',
    label: 'Edit posting link…',
    tip: 'Fix a wrong posting link. The job keeps its id and its state.',
    items: ['job'],
    available: (c) => Boolean(c.postingId),
    params: [{ kind: 'text', name: 'url', label: 'Link to the posting', required: true, type: 'url', initial: (c) => c.url ?? '' }],
    submit: 'Save',
    body: (c, v) => ({ type: 'setPostingUrl', company: c.company, postingId: c.postingId, url: v.url }),
    done: () => 'Link saved.',
};

export const EDIT_LINKS: ActionDef = {
    id: 'editLinks',
    label: 'Edit careers links…',
    tip: 'Set the careers page and job board links the weekly check uses.',
    items: ['company'],
    params: [
        { kind: 'text', name: 'careersUrl', label: 'Careers page', type: 'url', initial: (c) => c.careersUrl ?? '' },
        { kind: 'text', name: 'jobsUrl', label: 'Jobs board', type: 'url', initial: (c) => c.jobsUrl ?? '' },
    ],
    submit: 'Save',
    body: (c, v) => ({ type: 'setLinks', company: c.company, careersUrl: v.careersUrl, jobsUrl: v.jobsUrl }),
    done: () => 'Careers links saved.',
};

export const SWEEP_TOGGLE: ActionDef = {
    id: 'sweepToggle',
    label: (c) => (c.sweepOff ? 'Resume board sweep' : 'Stop board sweep'),
    tip: "Stop the board sweep from adding this company's roles to New.",
    items: ['company'],
    params: [],
    submit: 'Save',
    body: (c) => ({ type: 'setSweep', company: c.company, off: !c.sweepOff }),
    done: (c) => (c.sweepOff ? 'Sweeping resumed.' : 'Sweep stopped for this company.'),
};

export const RULE_OUT: ActionDef = {
    id: 'ruleOut',
    label: 'Rule out company…',
    danger: true,
    last: true,
    title: (c) => `Rule out ${c.company}`,
    tip: "Stop tracking this company. Searches won't change it again.",
    items: ['company', 'job'],
    // The dialog is the confirm: the note is optional and Rule out is the yes.
    params: [{ kind: 'reasons', name: 'reason', list: 'ruleOut', into: 'note' }, { kind: 'textarea', name: 'note', label: `Why? (optional, saved to My notes)` }],
    submit: 'Rule out company',
    body: (c, v) => ({ type: 'setStance', company: c.company, stance: 'Ruled out', ruleOutAsked: true, ...(v.note?.trim() && { note: v.note }) }),
    done: (c) => `${c.company} is ruled out.`,
};

export const ACTIONS: ActionDef[] = [REVIEW_JOB, ADD_JOB, REOPEN_APPLICATION, MARK_APPLIED, EDIT_POSTING_LINK, SEARCH_JOB, FILL_FACTS, ASK, EDIT_LINKS, SWEEP_TOGGLE, RULE_OUT, KIT_REVIEW];

export const actionsFor = (item: ItemType, ctx: Ctx): ActionDef[] =>
    ACTIONS.filter((a) => a.items.includes(item) && (a.available?.(ctx) ?? true));
