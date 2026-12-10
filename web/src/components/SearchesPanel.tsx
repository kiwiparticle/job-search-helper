import { Menu } from '@base-ui/react/menu';
import { Popover } from '@base-ui/react/popover';
import { Fragment, useMemo, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router';
import { rescoreCount } from '../../../lib/newQueue.js';
import { RECHECK, RECOVER, RUN_SEARCH } from '../actions';
import { useAct, useActivity, useCompanies, usePostings, useRuns, useSchedule, useRecoveryStatus } from '../data';
import { runWhen, scheduleText, whenText } from '../format';
import { searchSummary, useModels } from '../models';
import { ActionModal } from './ActionModal';
import { Tip } from './ui';

// id, name, whether models run. When each starts on its own comes from data/schedule.json (UTC), shown in the browser's time zone (scheduleText).
export const WORKFLOWS: { id: string; label: string; models: boolean }[] = [
    { id: 'daily', label: 'Daily role discovery', models: true },
    { id: 'tracked', label: 'Tracked companies check', models: true },
    { id: 'links', label: 'Find careers links', models: true },
    { id: 'culture', label: 'Weekly culture discovery', models: true },
    { id: 'vertical', label: 'Vertical sweep', models: true },
    { id: 'vertical-preferred', label: 'Vertical sweep, Preferred', models: true },
    { id: 'reconcile', label: 'Weekly ledger reconcile', models: true },
    { id: 'sweep', label: 'Sweep job boards', models: false },
    { id: 'resolve', label: 'Find boards on careers pages', models: false },
    { id: 'find-boards', label: 'Find boards with a browser', models: false },
    { id: 'tune', label: 'Tune the search from your reasons', models: false },
    { id: 'triage', label: 'Triage swept roles (after each sweep)', models: false },
    { id: 'rescore', label: 'Re-check jobs', models: false },
    { id: 'recovery', label: 'Recover overlooked jobs', models: false },
];
type Row = (typeof WORKFLOWS)[number];

// The workflow name /api/activity reports for the script rows (the workflow file's `name:`).
const ACTIVITY_NAME: Record<string, string> = { sweep: 'sweep', resolve: 'resolve-links', tune: 'tune', triage: 'triage', rescore: 'rescore', 'find-boards': 'find-boards', recovery: 'recovery' };

const SEARCH_GROUPS = [
    { name: 'Find new opportunities', ids: ['daily', 'culture', 'vertical', 'vertical-preferred'] },
    { name: 'Review and recover', ids: ['recovery', 'tracked', 'triage', 'rescore'] },
    { name: 'Maintain sources', ids: ['sweep', 'links', 'resolve', 'find-boards', 'reconcile', 'tune'] },
];

// The rows live inside the popup so the activity poll only runs while the panel is open.
function Rows({ onRun, onOther, onNav }: { onRun: (row: Row) => void; onOther: (row: Row) => void; onNav: () => void }) {
    const { data: runs = [] } = useRuns();
    const { data: activity = [] } = useActivity();
    const { defaults, label } = useModels();
    const schedule = useSchedule();
    const recovery = useRecoveryStatus();
    const progress = recovery.data?.progress;
    const recoveryBusy = recovery.active || ['reviewing', 'continuing'].includes(progress?.phase ?? '');
    return (
        <ul className="searches-list">
            {SEARCH_GROUPS.map(group => <Fragment key={group.name}>
            <li className="searches-group"><h3>{group.name}</h3></li>
            {group.ids.map(id => WORKFLOWS.find(row => row.id === id)!).map((row) => {
                const summary = searchSummary(defaults, row.id === 'vertical-preferred' ? 'vertical' : row.id, label);
                // Both vertical rows run workflow `vertical`; the Preferred one is told apart by its `group`.
                const lastRun = row.models ? runs.find((r) => (row.id === 'vertical-preferred' ? r.workflow === 'vertical' && r.group === 'Preferred'
                    : r.workflow === row.id && !(row.id === 'vertical' && r.group === 'Preferred')))?.run : undefined;
                const last = row.models ? runWhen(lastRun) : (() => {
                    const a = activity.find((r) => r.workflow === ACTIVITY_NAME[row.id]);
                    return a ? whenText(new Date(a.createdAt)) : '';
                })();
                // Triage runs after each sweep, so it shows the sweep's times.
                const when = schedule[row.id === 'triage' ? 'sweep' : row.id];
                return (
                    <li key={row.id} className="searches-row">
                        <div className="searches-text">
                            <strong>{row.label}</strong>
                            <span className="muted small">{when ? `Runs ${scheduleText(when.days, when.hours)}` : 'Runs only when you start it'}</span>
                            <span className="muted small">Last run {last || '—'}</span>
                            {row.id === 'recovery' && <span className="muted small">{progress ? `${progress.checked}/${progress.total} checked · ${progress.inProgress} in progress · ${progress.left} left` : 'Revisit old passes in batches of ten'}</span>}
                            {row.models && <Tip text={`Uses ${summary}.`}><span className="muted small">{summary}</span></Tip>}
                        </div>
                        <Menu.Root>
                            <Menu.Trigger className="menu-trigger" aria-label={`Actions for ${row.label}`} disabled={row.id === 'recovery' && recoveryBusy}>⋯</Menu.Trigger>
                            <Menu.Portal>
                                <Menu.Positioner className="pop-pos" sideOffset={6} align="end">
                                    <Menu.Popup className="menu">
                                        <Menu.Item className="menu-item" onClick={() => onRun(row)}>Run now</Menu.Item>
                                        {row.models && <Menu.Item className="menu-item" onClick={() => onOther(row)}>Run with other models…</Menu.Item>}
                                        {row.id === 'recovery' && <Menu.Item className="menu-item" render={<Link to="/status#recovery" onClick={onNav} />}>View recovery progress</Menu.Item>}
                                        {lastRun && <Menu.Item className="menu-item" render={<Link to={`/runs/${lastRun}`} onClick={onNav} />}>View last report</Menu.Item>}
                                    </Menu.Popup>
                                </Menu.Positioner>
                            </Menu.Portal>
                        </Menu.Root>
                    </li>
                );
            })}
            </Fragment>)}
        </ul>
    );
}

// Header panel: each search with its schedule, last run and models, and a menu to start it. `onStarted` lets the status line check right away.
// The bar owns `open` so More ▾ can open it on narrow screens, where `anchor` (the More trigger) stands in for the hidden trigger,
// for placement and for where focus goes back on close.
export function SearchesPanel({ onStarted, open, setOpen, anchor }: {
    onStarted: () => void; open: boolean; setOpen: (open: boolean) => void; anchor?: RefObject<HTMLElement | null>;
}) {
    const [chosen, setChosen] = useState<Row | null>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const act = useAct();
    const { data: companies = [] } = useCompanies();
    const { data: postings = [] } = usePostings();
    const recheckCounts = useMemo(() => (chosen?.id === 'rescore' ? `${rescoreCount(companies, postings)} saved · ${rescoreCount(companies, postings, { wide: true })} in all` : ''), [chosen, companies, postings]);
    const runNow = async (row: Row) => {
        setOpen(false);
        // Re-check spends a Claude run: it confirms with the job count first.
        if (row.id === 'rescore' || row.id === 'recovery') { setChosen(row); return; }
        const body = row.id === 'vertical-preferred' ? { type: 'run', workflow: 'vertical', topic: '@Preferred' } : { type: 'run', workflow: row.id };
        if (await act(body, 'Run started. Progress shows in the bar.')) onStarted();
    };
    return (
        <>
            <Popover.Root open={open} onOpenChange={setOpen}>
                <Tip text="Start and schedule searches"><Popover.Trigger ref={trigger} className="menu-trigger searches-trigger">Searches ▾</Popover.Trigger></Tip>
                <Popover.Portal>
                    <Popover.Positioner className="pop-pos" sideOffset={6} align="end" anchor={anchor}>
                        <Popover.Popup className="menu searches-panel" aria-label="Searches" finalFocus={anchor ?? trigger}>
                            <Rows onNav={() => setOpen(false)} onRun={runNow} onOther={(row) => { setOpen(false); setChosen(row); }} />
                        </Popover.Popup>
                    </Popover.Positioner>
                </Popover.Portal>
            </Popover.Root>
            {chosen && <ActionModal def={chosen.id === 'rescore' ? RECHECK : chosen.id === 'recovery' ? RECOVER : RUN_SEARCH} ctx={{ company: '', workflow: chosen.id, workflowLabel: chosen.id === 'rescore' ? recheckCounts : chosen.label }} finalFocus={anchor ?? trigger} onDone={onStarted} onClose={() => setChosen(null)} />}
        </>
    );
}
