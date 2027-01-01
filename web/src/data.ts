import { findWriteUp, isSweepRun, reviewRuns } from '../../lib/writeUp.js';
import { followUpName } from '../../lib/followups.js';
import { localDays } from './format';
import { type QueryClient, useIsFetching, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { activeApplication, companyFinder, jobEntry } from '../../lib/tags.js';
import { droppedFromSaved, jobsList, newQueue, savedGroups } from '../../lib/newQueue.js';
import { act, dataUrl, getJson, getText, NeedsConfirm } from './api';
import { cleanSchedule } from '../../lib/schedule.js';
import { companyKey } from '../../lib/keys.js';
import { worthAnotherLook } from '../../lib/passedReview.js';
import type { Company, RecoveryProgressState, HistoryLine, Job, KitMeta, NewItem, Posting, Report, RunLead, RunSummary, SavedGroup, SupplementEntry, Unfiled } from './model';
import { useConfirm, useToast } from './toast';
import { PIECE_NAME, type KitPiece } from './actions';

export type KitRow = { key: string; company: string; role: string; url?: string; pieces?: string; drafter?: string; postingId?: string; startedAt?: string; updatedAt?: string };
export const getApi = async <T,>(url: string): Promise<T> => {
    const res = await fetch(url);
    if (!res.ok) throw Object.assign(new Error(`${url}: ${res.status}`), { status: res.status });
    return res.json();
};

// The record endpoints send JSON Lines a page at a time; `x-next-after` names where the next page starts.
// Companies and postings also send `x-seq` on the first page: the write counter before any row was read.
async function getPages<T>(path: string): Promise<{ rows: T[]; seq: number | null }> {
    let text = '';
    let after: string | null = '';
    let seq: number | null = null;
    while (after !== null) {
        const url: string = after ? `${path}?after=${encodeURIComponent(after)}` : path;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: ${res.status}`);
        if (!after && res.headers.get('x-seq') != null) seq = Number(res.headers.get('x-seq'));
        text += await res.text();
        after = res.headers.get('x-next-after');
    }
    return { rows: text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)), seq };
}
const getLines = async <T,>(path: string): Promise<T[]> => (await getPages<T>(path)).rows;

// A cached table and the write counter it is current to (null: the server sent none, so every refetch is a full load).
type Table<T> = { rows: T[]; seq: number | null };

// Drops the deleted ids, swaps in the changed rows and keeps key order like the server sends it.
function mergeRows<T>(list: T[], idField: string, deleted: string[], rows: T[]): T[] {
    const byId = new Map(list.map((r) => [String((r as Record<string, unknown>)[idField]), r]));
    for (const id of deleted) byId.delete(id);
    for (const r of rows) byId.set(String((r as Record<string, unknown>)[idField]), r);
    return [...byId.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, r]) => r);
}

// With a cached copy, asks only for rows written since its seq; the first load, or too many changes, reloads it all.
async function loadTable<T>(table: string, idField: string, prev: Table<T> | undefined): Promise<Table<T>> {
    if (prev?.seq != null) {
        const url = `/api/${table}?since=${prev.seq}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: ${res.status}`);
        const d: { full?: true; seq: number; deleted: string[]; rows: T[] } = await res.json();
        if (!d.full) return { seq: d.seq, rows: mergeRows(prev.rows, idField, d.deleted, d.rows) };
    }
    return getPages<T>(`/api/${table}`);
}

// Companies and postings are one query, so the page never pairs new rows of one with old rows of the other
// (that emptied New's lists until the slower table landed).
type Records = { companies: Table<Company>; postings: Table<Posting> };
export const RECORDS = ['records'];

function useRecords<T>(select: (r: Records) => T[]) {
    const client = useQueryClient();
    return useQuery({
        queryKey: RECORDS,
        queryFn: async (): Promise<Records> => {
            const prev = client.getQueryData<Records>(RECORDS);
            const [companies, postings] = await Promise.all([loadTable<Company>('companies', 'key', prev?.companies), loadTable<Posting>('postings', 'id', prev?.postings)]);
            return { companies, postings };
        },
        select,
    });
}

// Module level, so TanStack Query reuses the result until the data changes.
const companyRows = (r: Records) => r.companies.rows.map(localDays);
const postingRows = (r: Records) => r.postings.rows;
export const useCompanies = () => useRecords<Company>(companyRows);
export const usePostings = () => useRecords<Posting>(postingRows);

// True while saved rows are on screen and newer ones are on the way.
export function useUpdating() {
    const client = useQueryClient();
    return useIsFetching({ queryKey: RECORDS }) > 0 && client.getQueryData(RECORDS) !== undefined;
}

// A refresh failed while older rows are still on screen. `retry` reloads what failed.
export function useRefreshFailed() {
    const client = useQueryClient();
    const failed = [useCompanies(), useRuns(), useActivity(300000)].some((q) => q.isRefetchError);
    return { failed, retry: () => client.refetchQueries({ type: 'active', predicate: (q) => q.state.status === 'error' }) };
}

export const useSupplement = () => {
    const client = useQueryClient();
    return useQuery({ queryKey: ['supplement'], queryFn: () => loadTable<SupplementEntry>('supplement', 'id', client.getQueryData<Table<SupplementEntry>>(['supplement'])), select: (t) => t.rows });
};

// Search rule changes the weekly tune run proposed (lib/tune.js), still waiting or in flight.
export type TuneProposal = { id: string; file: string; find: string; replace: string; why: string; at: string; status: 'open' | 'applying' | 'applied' | 'dismissed' | 'stale'; error?: string };
export const useTune = () => useQuery({
    queryKey: ['tune'],
    queryFn: async () => (await getLines<TuneProposal>('/api/tune')).filter((p) => ['open', 'applying', 'stale'].includes(p.status)),
});

export const useHistory = (companyKey: string) =>
    useQuery({ queryKey: ['history', companyKey], queryFn: () => getLines<HistoryLine>(`/api/history?company=${encodeURIComponent(companyKey)}`) });

// A fresh install has no runs/index.json until its first run: a 404 is just "no runs".
export const useRuns = () =>
    useQuery({
        queryKey: ['runs'],
        queryFn: async (): Promise<RunSummary[]> => {
            const res = await fetch(dataUrl('runs/index.json'));
            if (res.status === 404) return [];
            if (!res.ok) throw new Error(`runs/index.json: ${res.status}`);
            return res.json();
        },
    });

const reportQuery = (run: string | undefined) => ({ queryKey: ['report', run], queryFn: () => (isSweepRun(run) ? null : getJson<Report>(`runs/${run}/report.json`)) });
export const useReport = (run: string | undefined) => useQuery({ ...reportQuery(run), enabled: Boolean(run) });

// The job's write-up and the run it came from (lib/writeUp.js). Older reports load only when the newest has no full one.
export function useReportWriteUp(posting?: Posting) {
    const client = useQueryClient();
    const runs = reviewRuns(posting);
    return useQuery({
        queryKey: ['write-up', posting?.leadKey, posting?.url, ...runs],
        queryFn: (): Promise<{ lead: RunLead | null; run: string | null; newest: Report | null }> =>
            findWriteUp(posting, (run: string) => client.fetchQuery(reportQuery(run)).catch(() => null)),
        enabled: runs.length > 0,
    });
}

// Each searcher's own write-up (runs/<run>/<model>/report.md), which report.json leaves out. A missing file is skipped.
export const useWriteups = (run: string, models: string[]) =>
    useQuery({
        queryKey: ['writeups', run, models],
        queryFn: async () => (await Promise.all(models.map(async (model) => ({ model, text: await getText(`runs/${run}/${model}/report.md`).catch(() => '') }))))
            .filter((w) => w.text.trim()),
        enabled: models.length > 0,
    });

// Lines the migration could not file under a company. The file doesn't exist before cutover: that is just "nothing".
export const useUnfiled = () =>
    useQuery({
        queryKey: ['unfiled'],
        queryFn: async (): Promise<Unfiled[]> => {
            const res = await fetch(dataUrl('data/unfiled-history.jsonl'));
            if (!res.ok) return [];
            return (await res.text()).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
        },
    });

// The verticals the Searches panel offers. The owner edits data/verticals.json; a missing file just means no list.
export const useVerticals = () =>
    useQuery({ queryKey: ['verticals'], queryFn: () => getJson<{ name: string; group: string }[]>('data/verticals.json').catch(() => []) });

// The owner's one-tap reasons for Skip, Save and Rule out (data/reasons.json). A missing file means no chips, just the buttons.
export type Reasons = { skip: string[]; save: string[]; ruleOut: string[] };
const NO_REASONS: Reasons = { skip: [], save: [], ruleOut: [] };
export const useReasons = (): Reasons =>
    useQuery({ queryKey: ['reasons'], queryFn: () => getJson<Partial<Reasons>>('data/reasons.json').then(
        (r) => ({ skip: Array.isArray(r?.skip) ? r.skip : [], save: Array.isArray(r?.save) ? r.save : [], ruleOut: Array.isArray(r?.ruleOut) ? r.ruleOut : [] }),
        () => NO_REASONS,
    ), staleTime: Infinity }).data ?? NO_REASONS;

// The owner's pay floor from data/profile.json, in dollars. Null when unset, missing or not USD (the page compares only US dollars).
export const useFloor = (): number | null =>
    useQuery({ queryKey: ['profile'], queryFn: () => getJson<{ payFloor?: unknown; currency?: string }>('data/profile.json').then(
        (p) => (typeof p?.payFloor === 'number' && (p.currency ?? 'USD') === 'USD' ? p.payFloor : null),
        () => null,
    ), staleTime: Infinity }).data ?? null;

// Which runs start on their own (data/schedule.json, UTC). Missing file: none do.
export type Schedule = Record<string, { days: number[] | null; hours: number[] }>;
export const useSchedule = (): Schedule =>
    useQuery({ queryKey: ['schedule'], queryFn: () => getJson<Schedule>('data/schedule.json').then(cleanSchedule, () => ({})), staleTime: Infinity }).data ?? {};

export const usePassReasons = () =>
    useQuery({ queryKey: ['pass-reasons'], queryFn: () => getApi<Record<string, string>>('/api/pass-reasons'), staleTime: 60_000 });

export const useThread = (company: string) =>
    useQuery({ queryKey: ['thread', company], queryFn: () => getApi<{ messages: unknown[] }>(`/api/thread?company=${encodeURIComponent(company)}`) });

type Written = { table: string; id: string; record: Record<string, unknown> | null };

// Swaps the rows an action wrote into the cached tables. Their seqs stay, so the next refetch gets them once more: harmless.
function patchRecords(client: QueryClient, written: Written[]) {
    const patch = <T,>(table: Table<T>, name: string, idField: string): Table<T> => {
        const rows = written.filter((w) => w.table === name);
        if (!rows.length) return table;
        return { ...table, rows: mergeRows(table.rows, idField, rows.filter((w) => !w.record).map((w) => w.id), rows.flatMap((w) => (w.record ? [w.record as T] : []))) };
    };
    client.setQueryData<Records>(RECORDS, (r) => r && { companies: patch(r.companies, 'companies', 'key'), postings: patch(r.postings, 'postings', 'id') });
}

// Returns a function that sends one owner action, toasts the outcome and refreshes the record lists.
// A guard that wants a yes (409 needsConfirm) asks in a confirm dialog, then resends once with confirmed: true.
// `undo`: the action the toast's Undo button sends.
type Sent = { body: Record<string, unknown>; done: string; undo?: Sent };
export function useAct() {
    const toast = useToast();
    const ask = useConfirm();
    const client = useQueryClient();
    const mutation = useMutation({
        mutationFn: async ({ body }: Sent) => {
            try {
                return await act(body);
            } catch (e) {
                if (!(e instanceof NeedsConfirm)) throw e;
                if (!(await ask(e.message))) return null;
                return act({ ...body, confirmed: true });
            }
        },
        onSuccess: (out, { body, done, undo }) => {
            if (out === null) return; // declined: nothing was sent
            const state = body.type === 'skipJob' ? 'skipped' : body.type === 'saveJob' ? 'saved' : null;
            toast(done, state ? () => mutate({ body: { type: 'undoJob', company: body.company, postingId: body.postingId, state }, done: `Undone. ${body.role} is back.` }) : undo && (() => mutate(undo)));
            // A dispatched run can take 10s or more to show on GitHub, and polling stops while the list is empty,
            // so look again a few times. A run that never shows is just not a run (most actions don't start one).
            for (const sec of [4, 10, 20, 40]) window.setTimeout(() => client.invalidateQueries({ queryKey: ['status'] }), sec * 1000);
            // The reply lists the company and posting rows the action wrote: patch those into the lists (null = deleted).
            // An older backend sends none, so the lists reload as before.
            const written = (out as { written?: Written[] }).written;
            if (written) patchRecords(client, written);
            return Promise.all([...(written ? [] : [client.invalidateQueries({ queryKey: RECORDS })]), client.invalidateQueries({ queryKey: ['supplement'] }), client.invalidateQueries({ queryKey: ['tune'] }), client.invalidateQueries({ queryKey: ['status'] }), client.invalidateQueries({ queryKey: ['recovery'] })]);
        },
        // A refused action usually means the page was out of date (404 no such held change, 409 stale): reload so it shows the real state.
        onError: (e) => { toast((e as Error).message); client.invalidateQueries({ queryKey: RECORDS }); },
    });
    const { mutateAsync, mutate } = mutation;
    // true on success, false on failure or a declined confirm, so callers can close a form only when it worked.
    return useCallback(
        (body: Record<string, unknown>, done: string, undo?: Sent) => mutateAsync({ body, done, undo }).then((out) => out !== null, () => false),
        [mutateAsync],
    );
}

// The kits listing (D1 kits table). A kit made from a posting carries its postingId.
export const useKits = () =>
    useQuery({
        queryKey: ['kits'],
        queryFn: async () => (await getApi<KitRow[]>('/api/kits')).map(({ key, company, role, url, pieces, drafter, postingId, startedAt }) => ({ name: key, meta: { company, role, url, pieces, drafter, postingId, startedAt } as KitMeta })),
    });

// The newest follow-up draft for one application (followups table, id = followUpName), or null.
export { followUpName };
export const useFollowUp = (company: string, role: string, applicationId: string, enabled = true) => {
    const name = followUpName(company, role, applicationId);
    return useQuery({
        queryKey: ['followup', name],
        enabled,
        queryFn: async () => (await getApi<{ text: string | null }>(`/api/followup?id=${encodeURIComponent(name)}`)).text,
    });
};

// The New queue and the Jobs list are derived from the records, never stored.
// `isError` here means there is nothing to show: a failed refresh keeps the rows already loaded (useRefreshFailed says so).
export function useNewQueue(): { items: NewItem[]; isPending: boolean; isError: boolean } {
    const companies = useCompanies();
    const postings = usePostings();
    const items = useMemo(() => newQueue(companies.data ?? [], postings.data ?? []) as NewItem[], [companies.data, postings.data]); // lib JS infers kind as string
    return { items, isPending: companies.isPending || postings.isPending, isError: companies.isLoadingError || postings.isLoadingError };
}

// Saved jobs by company, shown last on New. Not part of the queue, so the nav count ignores them.
export function useSavedGroups(): { groups: SavedGroup[]; isPending: boolean; isError: boolean } {
    const companies = useCompanies();
    const postings = usePostings();
    const groups = useMemo(() => savedGroups(companies.data ?? [], postings.data ?? []) as SavedGroup[], [companies.data, postings.data]);
    return { groups, isPending: companies.isPending || postings.isPending, isError: companies.isLoadingError || postings.isLoadingError };
}

export function useJobs(): { rows: Job[]; isPending: boolean; isError: boolean } {
    const companies = useCompanies();
    const postings = usePostings();
    const rows = useMemo(() => jobsList(companies.data ?? [], postings.data ?? []) as Job[], [companies.data, postings.data]);
    return { rows, isPending: companies.isPending || postings.isPending, isError: companies.isLoadingError || postings.isLoadingError };
}

// Models said no to these. Nothing here is hidden for good: Save or Review overrides the call.
const NO_VERDICT = /^(skip|near miss|pass|role-level pass)/i;

// Unread passes: jobs and companies. The Passed page lists them and the nav counts them.
// Roles the owner's sweep filter or title triage passed on are kept apart in `filtered` and not counted.
export function usePassed() {
    const { data: companyRows, isPending: p1, isLoadingError: e1 } = useCompanies();
    const { data: postingRows, isPending: p2, isLoadingError: e2 } = usePostings();
    const lists = useMemo(() => {
        const companies = companyRows ?? [];
        const postings = postingRows ?? [];
        const ownerOf = companyFinder(companies);
        const all = postings
            .flatMap((p) => {
                const company = ownerOf(p) as Company | undefined;
                if (!company || p.modelSays !== 'pass' || p.posted === 'no' || company.stance === 'Ruled out' || activeApplication(company) || jobEntry(company, p)) return [];
                return [{ p, company }];
            })
            .sort((a, b) => b.p.firstRun.localeCompare(a.p.firstRun));
        const isFiltered = (p: Posting) => p.filteredBy != null || p.triage?.keep === false;
        const jobs = all.filter(({ p }) => !isFiltered(p));
        const filtered = all.filter(({ p }) => isFiltered(p));
        const reviewSuggested = all.filter(({ p }) => worthAnotherLook(p));
        // Suggested rule-outs first: they wait for the owner's yes or no.
        const suggested = (c: Company) => Boolean(c.ruleOutSuggested) && c.stance !== 'Ruled out';
        const dismissed = companies
            .filter((c) => suggested(c) || (c.stance !== 'Ruled out' && c.stance !== 'To review' && !activeApplication(c) && NO_VERDICT.test(c.verdict) && c.passedSeen !== c.verdict))
            .sort((a, b) => Number(suggested(b)) - Number(suggested(a)) || a.name.localeCompare(b.name));
        const byKey = new Map(companies.map((c) => [c.key, c]));
        const dropped = (droppedFromSaved(companies) as { key: string; company: string; postingId: string; role: string; url?: string; leadKey: string; fromSaved: string; reasons: { state: string; reason: string; at: string }[] }[])
            .map((d) => ({ ...d, co: byKey.get(d.key) as Company }));
        return { jobs, filtered, reviewSuggested, dropped, dismissed, postings };
    }, [companyRows, postingRows]);
    return { ...lists, isPending: p1 || p2, isError: e1 || e2 };
}

export type ActiveRun = { workflow: string; title?: string; status: string; step?: string | null; startedAt?: string; url?: string };

// What is running on GitHub right now. Polls every minute while anything is; an action refreshes it
// (four times, because GitHub takes a moment to list a new run), and finished work reloads the data.
export function useActiveRuns(): ActiveRun[] {
    const client = useQueryClient();
    const { data = [] } = useQuery({
        queryKey: ['status'],
        queryFn: async () => (await getApi<{ runs: ActiveRun[] }>('/api/status')).runs ?? [],
        refetchInterval: (q) => (q.state.data?.length ? 60000 : false),
    });
    // Any run that left the list finished: reload what it may have written, kits included.
    const ids = data.map((r) => r.url ?? `${r.workflow} ${r.title ?? ''}`).join('\n');
    const was = useRef('');
    useEffect(() => {
        const now = new Set(ids.split('\n'));
        if (was.current && was.current.split('\n').some((id) => !now.has(id))) for (const queryKey of [RECORDS, ['kits'], ['recovery'], ['supplement']]) client.invalidateQueries({ queryKey });
        was.current = ids;
    }, [ids, client]);
    return data;
}

// Plain words for a run's title (see the run-name lines in the workflows). Null for runs that aren't about one company.
export function describeRun(title = ''): { what: string; company: string; role?: string } | null {
    const [company, role, pieces] = title.replace(/^\w+ /, '').split(' | ');
    // revise and piece runs name their pieces: "Revising the cover letter". Runs titled before that stay generic.
    const named = pieces && pieces.split(',').every((p) => p in PIECE_NAME) ? `the ${pieces.split(',').map((p) => PIECE_NAME[p as KitPiece]).join(' and ')}` : '';
    const what = title.startsWith('ask ') ? 'Answering a question' : title.startsWith('fill ') ? 'Looking up facts'
        : title.startsWith('job ') ? 'Searching a job' : title.startsWith('kit ') ? 'Building a kit'
        : title.startsWith('review ') ? 'Reviewing a kit' : title.startsWith('revise ') ? `Revising ${named || 'a resume'}`
        : title.startsWith('piece ') ? (named ? `Writing ${named}` : 'Writing kit pieces')
        : title.startsWith('followup ') ? 'Drafting a follow-up' : null;
    return what ? { what, company, role } : null;
}

// Short labels for what is running on one company (and one role, when given). Empty when nothing is.
export function useWorking(company: string, role?: string, strict?: boolean): string[] {
    return useActiveRuns().flatMap((r) => {
        const d = describeRun(r.title);
        if (!d || d.company.toLowerCase() !== company.toLowerCase()) return [];
        if (strict && role && !d.role) return [];
        if (role && d.role && d.role.toLowerCase() !== role.toLowerCase()) return [];
        return [d.what + (r.status === 'queued' ? ' (waiting for your PC)' : '')];
    });
}

// One bounded progress record, shared across the menu, New and Status. Job tables aren't scanned by this API.
export function useRecoveryStatus() {
    const activeRuns = useActiveRuns();
    const active = activeRuns.some(r => r.workflow === 'recovery' || r.title?.startsWith('recovery '));
    const query = useQuery({ queryKey: ['recovery'], queryFn: () => getApi<{ progress: RecoveryProgressState | null }>('/api/recovery'),
        refetchInterval: q => active || ['reviewing', 'continuing'].includes(q.state.data?.progress?.phase ?? '') ? 10000 : false,
        staleTime: 5000 });
    return { ...query, active };
}

export type ActivityRun = { id: number; workflow: string; title?: string; status: string; conclusion: string | null; createdAt: string; startedAt?: string; updatedAt: string; url: string; summary?: string };

// Recent runs, every state. Polls every minute by default; the bar's Status link asks every 5 minutes.
// Observers share the query, so the shortest interval mounted wins.
export const useActivity = (interval = 60000) =>
    useQuery({
        queryKey: ['activity'],
        queryFn: async () => (await getApi<{ runs: ActivityRun[] }>('/api/activity')).runs,
        refetchInterval: interval,
    });

// The page's GitHub token (status and expiry). Checked hourly; a failed check shows nothing.
export const useToken = () =>
    useQuery({ queryKey: ['token'], queryFn: () => getApi<{ status: number; expires: string | null }>('/api/token'), refetchInterval: 3600000, retry: false });

// What is left on each model plan (bin/usage.js saves it every 15 min). Asked every 5 minutes; a failed ask shows nothing.
export type UsageWindow = { name: string; left: number; resetsAt: string | null };
export type PlanUsage = { plan: string; label: string; at: string; windows: UsageWindow[] };
export const useUsage = () =>
    useQuery({ queryKey: ['usage'], queryFn: () => getApi<PlanUsage[]>('/api/usage'), refetchInterval: 300000, retry: false });

// What each task used per plan over 30 days (/api/model-runs, lib/modelUsage.js byTask). Asked when the page opens.
export type TaskUsage = { task: string; runs: number; avgTokens: number | null; avgMinutes: number; share: number | null };
export type ModelRuns = { since: string; runs: number; plans: { runner: string; metric: 'cost' | 'tokens'; tasks: TaskUsage[] }[] };
export const useModelRuns = () => useQuery({ queryKey: ['model-runs'], queryFn: () => getApi<ModelRuns>('/api/model-runs') });

// The posting check runs for every company at once, so a "Check" button anywhere waits on it.
export const useChecking = () => useActiveRuns().some((r) => r.workflow === 'check-postings');
export const useTidying = () => useActiveRuns().some((r) => r.workflow === 'tidy-facts');

// What the owner has seen, shared by every device (table `seen`): posting ids opened on New, run folders whose failed
// searchers were marked seen on Status, and when Status was last opened.
export type Seen = { new: string[]; runs: string[]; statusAt: string | null };
export const useSeen = () => useQuery({ queryKey: ['seen'], queryFn: async (): Promise<Seen> => {
    const d = await getApi<Partial<Seen>>('/api/seen');
    return { new: d.new ?? [], runs: d.runs ?? [], statusAt: d.statusAt ?? null };
} });

// New's seen postings as a set. With none on file it's null: nothing counts as unread until the page seeds it.
export function useSeenNew() {
    const data = useSeen().data;
    return useMemo(() => (data?.new.length ? new Set(data.new) : null), [data]);
}

// The one unread test for New, shared by its rows and the nav count. Flagged and Applying rows carry no unread dot.
export const isUnreadItem = (item: NewItem, seen: Set<string> | null) =>
    Boolean(item.postingId && seen && !seen.has(item.postingId) && item.kind !== 'applying' && !(item.kind === 'flagged' && !item.watched));

// Marks something seen: the cache first, so the page changes at once, then D1. A failed save only brings the mark back.
export function useMarkRead() {
    const client = useQueryClient();
    return useCallback((kind: 'new' | 'run' | 'status', ids: string[] = []) => {
        client.setQueryData<Seen>(['seen'], (s) => s && (kind === 'status' ? { ...s, statusAt: new Date().toISOString() }
            : kind === 'new' ? { ...s, new: [...s.new, ...ids] } : { ...s, runs: [...s.runs, ...ids] }));
        act({ type: 'markRead', kind, ...(kind !== 'status' && { ids }) }).catch(() => {});
    }, [client]);
}
