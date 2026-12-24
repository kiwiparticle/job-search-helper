import { useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router';
import { rescoreCount, triageWaiting } from '../../../lib/newQueue.js';
import { autoFillTargets } from '../../../lib/fillTargets.js';
import { useQuery } from '@tanstack/react-query';
import { getJson } from '../api';
import { RECHECK, RECOVER, RUN_SEARCH } from '../actions';
import { useAct, useActiveRuns, useActivity, useCompanies, usePostings, useRuns, useSchedule, useRecoveryStatus, useVerticals, type ActiveRun, type ActivityRun } from '../data';
import { formatDuration, runWhen, scheduleText, whenText } from '../format';
import type { RunSummary } from '../model';
import { searchDefaults, searchSummary, useModels } from '../models';
import { failedSearchers } from '../status';
import { ActionModal } from './ActionModal';
import { SourcesTable } from './SourcesTable';

// id, name, what it does, whether models run (and get a picker), whether it's a script with no model of its own, and the model step a script starts after it. When each starts on its own comes from data/schedule.json (UTC), shown in the browser's time zone (scheduleText).
export const WORKFLOWS: { id: string; label: string; about: string; models: boolean; script?: boolean; then?: string; when?: string }[] = [
    { id: 'daily', label: 'Find new roles', about: 'Models search the web for roles that fit your profile. Finds go to New.', models: true },
    { id: 'tracked', label: 'Review tracked companies', about: 'Judges new roles the sweep found, and checks the careers pages of your leads and applications.', models: true },
    { id: 'links', label: 'Find careers links', about: 'Finds the careers page and job board of companies that have none on file.', models: true },
    { id: 'culture', label: 'Find good-culture employers', about: 'Works through your culture sources for companies with long tenure, public handbooks and steady customers.', models: true },
    { id: 'vertical', label: 'Search by industry', about: 'Each run takes the next industries from your first group, the ones searched longest ago, so each gets a turn. Settings sets how many per run.', models: true },
    { id: 'vertical-preferred', label: 'Search preferred industries', about: 'The same turn-taking, through your Preferred industries instead.', models: true },
    { id: 'reconcile', label: 'Weekly record check', about: 'Checks every company record against its history and flags missing re-checks.', models: true },
    { id: 'sweep', label: 'Sweep job boards', about: 'Lists new roles from tracked companies\' boards and remote-job feeds, then starts Triage new board roles. Roles triage keeps get judged by the next Review tracked companies run.', models: false, script: true, then: 'Then triage' },
    { id: 'auto-fill', label: 'Fill in company info', about: 'Claude looks up the companies behind New jobs that are missing info, once each. Settings sets the fit level.', models: false, script: true, then: 'Then look-ups', when: 'Runs after each search and triage' },
    { id: 'resolve', label: 'Find boards behind careers pages', about: 'Reads careers pages for an embedded job board.', models: false, script: true },
    { id: 'find-boards', label: 'Find boards with a browser', about: 'Opens careers pages in a real browser to catch boards the page reader misses.', models: false, script: true },
    { id: 'tune', label: 'Tune search rules', about: 'Suggests edits to your search rules from your skip and save reasons.', models: false },
    { id: 'triage', label: 'Triage new board roles', about: 'A model reads each swept posting and drops the ones that don\'t fit. Runs after each sweep.', models: false },
    { id: 'rescore', label: 'Re-score jobs', about: 'Scores saved and flagged jobs again against your current rules, or every open lead and near miss too. No web search.', models: false },
    { id: 'tidy', label: 'Tidy your answers', about: 'Folds repeated answers to kit questions into master resume bullets, flags ones that disagree, and sorts out one-kit answers. You decide each on the Master page. No web search.', models: false },
    { id: 'classify', label: 'Sort companies by vertical', about: 'Puts each company without a vertical into one of your verticals, from what it does. No web search.', models: false },
    { id: 'recovery', label: 'Recover overlooked jobs', about: 'Revisits roles models passed on or the filter dropped, ten at a time.', models: false },
];
type Row = (typeof WORKFLOWS)[number];

// The workflow name GitHub reports for the script rows (the workflow file's `name:`).
const ACTIVITY_NAME: Record<string, string> = { sweep: 'sweep', resolve: 'resolve-links', tune: 'tune', triage: 'triage', rescore: 'rescore', 'find-boards': 'find-boards', recovery: 'recovery', classify: 'classify', tidy: 'tidy-facts', 'auto-fill': 'auto-fill' };

const SEARCH_GROUPS = [
    { name: 'Find new opportunities', ids: ['daily', 'culture', 'vertical', 'vertical-preferred'] },
    { name: 'Review and recover', ids: ['recovery', 'tracked', 'triage', 'rescore'] },
    { name: 'Maintain sources', ids: ['sweep', 'auto-fill', 'links', 'resolve', 'find-boards', 'reconcile', 'tune', 'tidy', 'classify'] },
];

// Both vertical rows run workflow `vertical`; the Preferred one is told apart by its `group` (finished) or run title (running).
const PREFERRED_TITLE = 'search vertical (preferred)';
const isModelRun = (row: Row, r: RunSummary) => (row.id === 'vertical-preferred' ? r.workflow === 'vertical' && r.group === 'Preferred'
    : r.workflow === row.id && !(row.id === 'vertical' && r.group === 'Preferred'));
// Model runs are all workflow `search`, titled `search <workflow>` plus an optional ` (…)`.
const isLive = (row: Row, a: ActiveRun) => (!row.models ? a.workflow === ACTIVITY_NAME[row.id]
    : a.workflow === 'search' && (row.id === 'vertical-preferred' ? a.title === PREFERRED_TITLE
        : a.title !== PREFERRED_TITLE && (a.title ?? '').replace(/^search /, '').split(' (')[0] === row.id));

type Past = { key: string; when: string; result: string; failed: boolean; detail: string; link: { to?: string; href?: string; text: string } };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const CONCLUSION: Record<string, string> = { success: 'Done', failure: 'Failed', cancelled: 'Cancelled' };

// The last three finished runs: reports for model searches, GitHub runs for scripts. Only the newest script run shows its summary.
function pastRuns(row: Row, runs: RunSummary[], activity: ActivityRun[]): Past[] {
    if (row.models) return runs.filter((r) => isModelRun(row, r)).slice(0, 3).map((r) => {
        const failed = failedSearchers(r.models).length;
        const parts = [plural(r.counts?.leads ?? 0, 'lead'), failed && `${plural(failed, 'searcher')} failed`].filter(Boolean);
        return { key: r.run, when: runWhen(r.run), result: 'Done', failed: false, detail: parts.join(' · '), link: { to: `/runs/${r.run}`, text: 'Report' } };
    });
    return activity.filter((a) => a.workflow === ACTIVITY_NAME[row.id] && a.status === 'completed').slice(0, 3).map((a, i) => ({
        key: String(a.id), when: whenText(new Date(a.createdAt)), result: CONCLUSION[a.conclusion ?? ''] ?? a.conclusion ?? 'Done',
        failed: a.conclusion === 'failure', detail: i === 0 ? a.summary ?? '' : '', link: { href: a.url, text: 'On GitHub' },
    }));
}

function PastLink({ link }: { link: Past['link'] }) {
    return link.to ? <Link to={link.to}>{link.text}</Link> : <a href={link.href} target="_blank" rel="noreferrer">{link.text}</a>;
}

// Running now: "Running · 4 min", or waiting for the self-hosted runner.
function liveText(live: ActiveRun[]): string {
    if (!live.length) return '';
    if (live.length > 1) return `${live.length} running`;
    const [a] = live;
    if (a.status === 'queued') return 'Waiting for your PC';
    const took = a.startedAt ? formatDuration(Date.now() - Date.parse(a.startedAt)) : '';
    return took ? `Running · ${took}` : 'Running';
}

function RecoveryLine() {
    const p = useRecoveryStatus().data?.progress;
    if (!p) return null;
    return (
        <div className="search-recovery">
            <strong>{p.checked} / {p.total} checked</strong>
            <progress aria-label="Recovery progress" max={Math.max(1, p.total)} value={p.checked} />
            <span className="muted small">{p.inProgress} in progress · {p.left} left · {p.sessionRecovered ?? p.recovered} recovered this run</span>
        </div>
    );
}

// Swept roles the next triage runs will look at. Triage takes 80 a run (TRIAGE_LIMIT), so a big sweep leaves a backlog.
function TriageWaiting() {
    const { data: companies = [] } = useCompanies();
    const { data: postings = [] } = usePostings();
    const n = useMemo(() => triageWaiting(companies, postings), [companies, postings]);
    return <p className="small"><strong>{n}</strong> <span className="muted">board {n === 1 ? 'role' : 'roles'} waiting for triage</span></p>;
}

// The fit level auto-fill runs at (0: off), and how many companies a run would look up now.
function useAutoFill() {
    const { data: fit = 0 } = useQuery({ queryKey: ['settings', 'search'], queryFn: () => getJson<Record<string, unknown> | null>('data/search.json').catch(() => null), select: (s) => Number(s?.autoFillFit ?? 0) });
    const { data: companies = [] } = useCompanies();
    const { data: postings = [] } = usePostings();
    const { data: verticals = [] } = useVerticals();
    const n = useMemo(() => (fit ? autoFillTargets(companies, postings, { minFit: fit, verticals: verticals.map((v) => v.name) }).length : 0), [fit, companies, postings, verticals]);
    return { fit, n };
}

function MissingInfo({ fit, n }: { fit: number; n: number }) {
    if (!fit) return <p className="small muted">Off. <Link className="inline" to="/settings">Turn it on in Settings</Link></p>;
    return <p className="small"><strong>{n}</strong> <span className="muted">{n === 1 ? 'company' : 'companies'} missing info, fit {fit}{fit < 5 && ' and up'}</span></p>;
}

function Card({ row, onRun, onOther }: { row: Row; onRun: (row: Row) => Promise<void>; onOther: (row: Row) => void }) {
    const [starting, setStarting] = useState(false); // spinner and no second click until the start request answers
    const { data: runs = [] } = useRuns();
    const { data: activity = [] } = useActivity();
    const active = useActiveRuns();
    const { defaults, label } = useModels();
    const schedule = useSchedule();
    const autoFill = useAutoFill();
    const off = row.id === 'auto-fill' && !autoFill.fit;
    const past = pastRuns(row, runs, activity);
    const [last, ...earlier] = past;
    const live = liveText(active.filter((a) => isLive(row, a)));
    // Triage runs after each sweep, so it shows the sweep's times.
    const when = schedule[row.id === 'triage' ? 'sweep' : row.id];
    const id = `search-${row.id}`;
    return (
        <article className={`search-card${last?.failed ? ' failed' : ''}`} aria-labelledby={id}>
            <div className="search-card-head">
                <h3 id={id}>{row.label}</h3>
                {row.script && <span className="tag">{row.then ?? 'Script only'}</span>}
                {live && <span className="search-live"><span className="pulse" />{live}</span>}
            </div>
            <p className="search-about">{row.about}</p>
            <p className="muted small">{row.when ?? (when ? `Runs ${scheduleText(when.days, when.hours)}` : 'Runs only when you start it')}</p>
            {row.id === 'recovery' && <RecoveryLine />}
            {row.id === 'triage' && <TriageWaiting />}
            {row.id === 'auto-fill' && <MissingInfo {...autoFill} />}
            {last ? (
                <div className="search-last">
                    <div className="search-last-head"><span className="muted small">Last run · {last.when}</span><PastLink link={last.link} /></div>
                    <span><span className={last.failed ? 'search-failed' : 'search-ok'}>{last.result}</span> {last.detail}</span>
                </div>
            ) : <p className="muted small">No runs yet</p>}
            {earlier.length > 0 && (
                <ul className="search-earlier" aria-label="Earlier runs">
                    {earlier.map((p) => (
                        <li key={p.key}>
                            <span>{p.when}</span>
                            <span><span className={p.failed ? 'search-failed' : undefined}>{p.result}</span> {p.detail}</span>
                            <PastLink link={p.link} />
                        </li>
                    ))}
                </ul>
            )}
            {/* Sits on the buttons: it says what Run does. */}
            <div className="search-go">
                {row.models && <p className="small"><span className="muted">Default:</span> <strong>{searchSummary(defaults, row.id === 'vertical-preferred' ? 'vertical' : row.id, label)}</strong></p>}
                {/* Tune, triage, re-score and recovery run the first searcher of their default (lib/*.js resolveRoute). */}
                {!row.models && !row.script && <p className="small"><span className="muted">Uses</span> <strong>{label(searchDefaults(defaults, row.id).searchers[0])}</strong></p>}
                <div className="row">
                    <button type="button" disabled={starting || off} aria-busy={starting || undefined} onClick={async () => { setStarting(true); try { await onRun(row); } finally { setStarting(false); } }}>{starting ? 'Starting…' : 'Run'}</button>
                    {row.models && <button type="button" onClick={() => onOther(row)}>Customize…</button>}
                </div>
            </div>
        </article>
    );
}

// Each search with its schedule, models, last three runs and buttons to start it. Starting one doesn't block another,
// so a second run with other models can go alongside.
export function SearchesPage() {
    const { onStarted } = useOutletContext<{ onStarted: () => void }>();
    const [chosen, setChosen] = useState<Row | null>(null);
    const act = useAct();
    const { data: companies = [] } = useCompanies();
    const { data: postings = [] } = usePostings();
    const recheckCounts = useMemo(() => (chosen?.id === 'rescore' ? `${rescoreCount(companies, postings)} saved · ${rescoreCount(companies, postings, { wide: true })} in all` : ''), [chosen, companies, postings]);
    const runNow = async (row: Row) => {
        // Re-check and recovery spend model runs: they confirm first.
        if (row.id === 'rescore' || row.id === 'recovery') { setChosen(row); return; }
        const body = row.id === 'vertical-preferred' ? { type: 'run', workflow: 'vertical', topic: '@Preferred' } : { type: 'run', workflow: row.id };
        if (await act(body, 'Run started. Progress shows in the bar.')) onStarted();
    };
    return (
        <div className="searches">
            <div className="head"><h1>Searches</h1><p className="muted">Start a search, see when it runs on its own, and how its last three runs went.</p></div>
            {SEARCH_GROUPS.map((group) => (
                <section key={group.name} className="search-group" aria-labelledby={`g-${group.ids[0]}`}>
                    <h2 id={`g-${group.ids[0]}`}>{group.name} <span className="muted small count">{group.ids.length}</span></h2>
                    <div className="search-grid">
                        {group.ids.map((id) => WORKFLOWS.find((row) => row.id === id)!).map((row) => <Card key={row.id} row={row} onRun={runNow} onOther={setChosen} />)}
                    </div>
                </section>
            ))}
            <SourcesTable />
            {chosen && <ActionModal def={chosen.id === 'rescore' ? RECHECK : chosen.id === 'recovery' ? RECOVER : RUN_SEARCH} ctx={{ company: '', workflow: chosen.id, workflowLabel: chosen.id === 'rescore' ? recheckCounts : chosen.label }} onDone={onStarted} onClose={() => setChosen(null)} />}
        </div>
    );
}
