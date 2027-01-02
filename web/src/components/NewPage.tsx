import { Pay } from '../text';
import { CompanyLink, OutstandingMark } from './CompanyLink';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { notesOf } from '../../../lib/notes.js';
import { belowFloor, companyLine, dayText, FIT_LABEL, fitIndex, fingerprintScore, isOutstanding, shortPay, nextRunText } from '../format';
import { rescoreCount } from '../../../lib/newQueue.js';
import { JUDGE_ROLES, RULE_OUT, type ActionDef, type Ctx } from '../actions';
import { ActionModal } from './ActionModal';
import { decideDef, skipDone } from './Decide';
import { ContextMenu } from '@base-ui/react/context-menu';
import { OpenAction } from './OpenAction';
import { useAct, useActiveRuns, useCompanies, useFloor, useMarkRead, useNewQueue, usePostings, useSchedule, useSavedGroups, useSeen, useSeenNew, isUnreadItem } from '../data';
import type { Company, NewItem, Posting, SavedGroup } from '../model';
import { ActionButton } from '../toast';
import { CompanyPanel } from './CompanyPage';
import { FlagButton } from './FlagButton';
import { KitChip } from './ApplyButton';
import { JobPanel } from './JobPage';
import { TuneBox } from './TuneBox';
import { Button, Check, Loading, Tip } from './ui';
import { shortVertical, useVertical } from './CompanyFilters';
import { Popover } from '@base-ui/react/popover';
import { Tabs } from '@base-ui/react/tabs';
import { Collapsible } from '@base-ui/react/collapsible';

// Each group is a tab: [kind, tab name, what the group is].
const GROUPS: [NewItem['kind'], string, string][] = [
    ['flagged', 'Flagged', 'Jobs and companies you flagged. A flagged company is watched: every new role found there shows here, judged or not.'],
    ['applying', 'Applying', 'You picked Apply. Send it, then Mark applied.'],
    ['lead', 'Leads', ''],
    ['recovered', 'Recovered', 'Leads a search passed on that the recovery run checked again and brought back.'],
    ['updated', 'Updated', 'Saved jobs a search changed since you last looked: new pay, a new fit score or a new verdict. They stay saved.'],
    ['unjudged', 'Not reviewed', 'Found on boards, not reviewed. A script found these on companies\' own job boards and on remote-job boards, and title triage kept them. Judge roles judges exactly this list; a Tracked run also judges 30 a day, highest fit first. Judge one yourself any time.'],
    ['gone', 'Taken down', 'The daily check found these postings gone. They stay here until you mark them seen.'],
    ['proposal', 'Proposals', 'Changes a model proposed when you asked about a company.'],
];

// Keys that press the pane's button marked data-key: Apply, saVe, Skip, Open posting.
const PANE_KEYS = ['a', 'v', 's', 'o'];
const pickedRow = () => document.querySelector<HTMLElement>('.split-list [aria-current="true"]');
const focusPicked = () => { const el = pickedRow(); el?.focus({ preventScroll: true }); el?.scrollIntoView?.({ block: 'nearest' }); };

// Below the two-column breakpoint (.split in style.css) the list and the picked item are separate screens:
// picking pushes `open=1` (the item alone), and Back returns to the list where it was.
const isNarrow = () => Boolean(window.matchMedia?.('(max-width: 1199px)').matches);

type Found ={ item: NewItem; id: string; company: Company; posting?: Posting };

// New leads by the model's fit score, best first. Leads from before the score come last. Each bucket folds; the
// folded ones are remembered on this device, and their rows drop out of the keyboard and pick order.
const CLOSED_KEY = 'new-closed-fit';
const readClosed = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')); } catch { return new Set<string>(); } };
const fitRank = (found: Found) => fitIndex(found.posting?.fit);
// Unread only: remembered on this device. Leads tab only; other tabs ignore it.
const UNREAD_KEY = 'new-unread-only';
const UNREAD_KINDS: string[] = ['lead'];

const goneEntry = ({ company, posting }: Found) => ({ company: company.name, postingId: posting!.id, leadKey: posting!.leadKey, goneAt: posting!.goneAt });
const updateEntry = ({ company, posting }: Found) => ({ company: company.name, postingId: posting!.id, leadKey: posting!.leadKey, update: posting!.update!.run });

// A job's row. A real link, so a middle or Ctrl click opens the job's own page in a new tab; a plain click picks it
// for the pane, which is why it stays a button to screen readers.
function JobRow({ jobId, current, onPick, onOpenTab, children }: { jobId?: string; current: boolean; onPick: () => void; onOpenTab?: () => void; children: React.ReactNode }) {
    const row = { tabIndex: current ? 0 : -1, 'aria-current': current };
    if (!jobId) return <button type="button" {...row} onClick={onPick}>{children}</button>; // a company, not a job
    return (
        <a
            href={`#/jobs/${jobId}`} role="button" draggable={false} {...row}
            onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) { onOpenTab?.(); return; } e.preventDefault(); onPick(); }}
            onAuxClick={(e) => { if (e.button === 1) onOpenTab?.(); }}
            onKeyDown={(e) => { if (e.key === ' ') { e.preventDefault(); onPick(); } }}
        >{children}</a>
    );
}

function LeadBuckets({ group, row, closed, setOpen, isUnread }: { group: Found[]; row: (found: Found) => React.ReactNode; closed: Set<string>; setOpen: (name: string, open: boolean) => void; isUnread: (found: Found) => boolean }) {
    if (group.every((f) => f.posting?.fit == null)) return <ul className="queue">{group.map(row)}</ul>;
    return FIT_LABEL.map((name, i) => {
        const rows = group.filter((f) => fitRank(f) === i);
        if (!rows.length) return null;
        const unread = rows.filter(isUnread).length;
        return (
            <section key={name} className={`bucket bucket-${i}`} aria-label={name}>
                <Collapsible.Root open={!closed.has(name)} onOpenChange={(o) => setOpen(name, o)}>
                    <h3 className="bucket-head">
                        <Collapsible.Trigger className="bucket-toggle">{name}{i < 4 && <span className={`pips pips-${5 - i}`} aria-hidden="true">{[0, 1, 2, 3, 4].map((p) => <i key={p} className={p < 5 - i ? "on" : undefined} />)}</span>}<span className="bucket-n">{rows.length}{unread > 0 && <Tip text={`${unread} unread`}><span className="bucket-unread"> ({unread})</span></Tip>}</span></Collapsible.Trigger>
                    </h3>
                    <Collapsible.Panel><ul className="queue">{rows.map(row)}</ul></Collapsible.Panel>
                </Collapsible.Root>
            </section>
        );
    });
}

// The run title carries the chain (see run-name in search.yml): "search tracked (judge all board roles, part 2/3, 4 more batches after this)".
// The first batch has no count yet: the roles left are only known once a batch finishes.
function judgingText(run: { title?: string; status: string }) {
    const more = run.title?.match(/(\d+) more batches/)?.[1];
    const base = !run.title?.includes('judge all board roles') ? 'Judging roles…' : `Judging all in batches…${more == null ? '' : more === '0' ? ' (last batch)' : ` (${more} more after this)`}`;
    return run.status === 'queued' ? `${base} waiting for your PC` : base;
}

// The row's company line, led by the short vertical name.
const withVertical = (vertical: string, line: string) => [shortVertical(vertical), line].filter(Boolean).join(' · ');

// One company with its saved roles. Rows hold no buttons: the pane has Apply, Flag and Skip.
function SavedBlock({ group, company, byId, selId, select }: { group: SavedGroup; company: Company; byId: Map<string, Posting>; selId?: string; select: (id: string) => void }) {
    const floor = useFloor();
    const score = fingerprintScore(company.fingerprint);
    const head = `savedco:${group.key}`;
    const line = withVertical(useVertical().of(company), companyLine(company));
    return (
        <section className="saved-co" aria-label={group.company}>
            <button type="button" className="saved-head" tabIndex={head === selId ? 0 : -1} aria-current={head === selId} onClick={() => select(head)}>
                <span className="q-line"><span className="q-co">{group.company}{isOutstanding(company) && <OutstandingMark />}</span><span className="muted small nowrap">fp {score === null ? '—' : `${score}/5`}</span></span>
                {company.culture && <span className="saved-line">{company.culture}</span>}
                {company.domain && <span className="saved-line">{company.domain}</span>}
                {line && <span className="saved-line">{line}</span>}
            </button>
            <ul className="queue">
                {group.roles.map((r) => {
                    const id = `saved:${group.key}:${r.postingId}`;
                    const posting = r.postingRowId ? byId.get(r.postingRowId) : undefined;
                    return (
                        <li key={id}>
                            <JobRow jobId={r.postingRowId ?? r.postingId} current={id === selId} onPick={() => select(id)}>
                                <span className="q-line">
                                    <span className="q-role">{r.role}{r.flagged && ' ⚑'}</span>
                                    <span className={`small nowrap ${r.move === 'up' ? 'saved-up' : r.move === 'down' ? 'saved-down' : 'saved-fit'}`}>{r.fit == null ? 'fit —' : `fit ${r.fit}`}{r.move === 'up' ? ' ↑' : r.move === 'down' ? ' ↓' : ''}</span>
                                    <span className={posting && belowFloor(posting, floor) ? 'small num nowrap low' : 'muted small num nowrap'}>{r.gone ? 'taken down' : posting ? <Pay posting={posting} suffix /> : '—'}</span>
                                </span>
                            </JobRow>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

// Confirms first: a re-check spends Claude runs. All also covers open leads and near misses, 100 a run.
function RecheckButton({ count, wideCount, running }: { count: number; wideCount: number; running: boolean }) {
    const act = useAct();
    const [open, setOpen] = useState(false);
    if (running) return <Button disabled>Re-checking…</Button>;
    return (
        <Popover.Root open={open} onOpenChange={setOpen}>
            <Popover.Trigger className="menu-trigger">Re-check…</Popover.Trigger>
            <Popover.Portal>
                <Popover.Positioner className="pop-pos" sideOffset={6} align="end">
                    <Popover.Popup className="menu rescore-confirm" aria-label="Re-check jobs">
                        <span className="small">Re-score jobs against today's rules, with no web searches. Saved: your {count} saved, applying and flagged jobs, one Claude run. All: also {wideCount - count} open leads and near misses, one run per 100; a near miss that now scores 4+ shows up in New.</span>
                        <div className="row">
                            <ActionButton action={() => act({ type: 'run', workflow: 'rescore' }, 'Re-check started. Scores update when it finishes.').then((ok) => { if (ok) setOpen(false); })}>Re-check saved ({count})</ActionButton>
                            <ActionButton action={() => act({ type: 'run', workflow: 'rescore', scope: 'wide' }, 'Re-checking all jobs, 100 at a time. Scores update as each batch finishes.').then((ok) => { if (ok) setOpen(false); })}>Re-check all ({wideCount})</ActionButton>
                            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
                        </div>
                    </Popover.Popup>
                </Popover.Positioner>
            </Popover.Portal>
        </Popover.Root>
    );
}

export function NewPage() {
    const floor = useFloor();
    const tracked = useSchedule().tracked;
    const { items, isPending, isError } = useNewQueue();
    const { groups: saved } = useSavedGroups();
    const { data: companies = [] } = useCompanies();
    const { data: postings = [] } = usePostings();
    const byId = useMemo(() => new Map(postings.map((p) => [p.id, p])), [postings]);
    const byName = useMemo(() => new Map(companies.map((c) => [c.name, c])), [companies]);
    const vertical = useVertical();
    // Each saved group with its company record; a group whose company isn't loaded is left out of the list and the ids alike.
    const shown = useMemo(() => {
        const byKey = new Map(companies.map((c) => [c.key, c]));
        return saved.flatMap((group) => { const company = byKey.get(group.key); return company ? [{ group, company }] : []; });
    }, [saved, companies]);
    const act = useAct();
    const active = useActiveRuns();
    const judging = active.find((r) => r.title?.startsWith('search tracked'));
    const rechecking = active.some((r) => r.title === 'rescore');
    const recheckCount = useMemo(() => rescoreCount(companies, postings), [companies, postings]);
    const recheckAll = useMemo(() => rescoreCount(companies, postings, { wide: true }), [companies, postings]);
    const [params, setParams] = useSearchParams();
    // Which postings the owner has opened, shared by every device (useSeen). With none on file (first use, or
    // everything pruned) the postings already here are marked seen, so only jobs added later show as unread.
    const seenData = useSeen().data;
    const seen = useSeenNew();
    const markReadAll = useMarkRead();
    const isUnread = ({ item, posting }: Found) => Boolean(posting) && isUnreadItem(item, seen);
    const [unreadOnly, setUnreadOnlyState] = useState(() => { try { return localStorage.getItem(UNREAD_KEY) === '1'; } catch { return false; } });
    // Rows opened while Unread only is on stay listed until the owner leaves the page, so the list doesn't jump.
    const [kept, setKept] = useState<Set<string>>(() => new Set());
    const setUnreadOnly = (on: boolean) => {
        setUnreadOnlyState(on);
        setKept(new Set());
        try { localStorage.setItem(UNREAD_KEY, on ? '1' : '0'); } catch { /* private window */ }
    };
    const shows = (r: Found) => !unreadOnly || !UNREAD_KINDS.includes(r.item.kind) || isUnread(r) || kept.has(r.id);
    const seeded = useRef(false);
    const item = params.get('item');
    const open = params.get('open') === '1';
    const navigate = useNavigate();
    // Back returns to the list entry this page pushed; opened straight from a link there is none, so drop `open` instead.
    const pushed = useRef(false);
    const leaving = useRef(false);
    const backToList = () => {
        if (pushed.current) { pushed.current = false; navigate(-1); }
        else setParams(item ? { item } : {}, { replace: true });
    };

    // Each item gets a URL-safe id: kind, company key, then the posting id (or proposal id).
    const groupRank = (kind: string) => GROUPS.findIndex(([k]) => k === kind);
    const rows: Found[] = items.flatMap((item) => {
        const company = byName.get(item.company);
        if (!company) return [];
        const id = [item.kind, company.key, item.postingId ?? item.proposalId].filter((x) => x !== undefined).join(':');
        return [{ item, id, company, posting: item.postingId ? byId.get(item.postingId) : undefined }];
    }).sort((a, b) => groupRank(a.item.kind) - groupRank(b.item.kind) || (['lead', 'recovered'].includes(a.item.kind) ? fitRank(a) - fitRank(b) : 0)); // same order as the list on screen
    // Saved rows: each company header, then its roles, in the order on screen.
    const savedIds = shown.flatMap(({ group: g }) => [`savedco:${g.key}`, ...g.roles.map((r) => `saved:${g.key}:${r.postingId}`)]);
    // One tab per group with rows, then Saved. The picked item says which tab is open; with none, ?tab= or the first.
    const tabs = [...GROUPS.filter(([kind]) => rows.some((r) => r.item.kind === kind)).map(([kind]) => kind as string), ...(savedIds.length ? ['saved'] : [])];
    const [closedFit, setClosedFit] = useState(readClosed);
    const setFitOpen = (name: string, isOpen: boolean) => setClosedFit((prev) => {
        const next = new Set(prev);
        if (isOpen) next.delete(name); else next.add(name);
        try { localStorage.setItem(CLOSED_KEY, JSON.stringify([...next])); } catch { /* private window */ }
        return next;
    });
    // Rows in a folded fit bucket are off screen: not picked, not stepped through.
    const bucketed = (t: string) => ['lead', 'recovered'].includes(t) && rows.some((r) => r.item.kind === t && r.posting?.fit != null);
    const inTab = (t: string, r: Found) => r.item.kind === t && !(bucketed(t) && closedFit.has(FIT_LABEL[fitRank(r)]));
    const tabIds = (t: string) => (t === 'saved' ? savedIds : rows.filter((r) => inTab(t, r) && shows(r)).map((r) => r.id));
    const tabOf = (id: string | null) => (id ? tabs.find((t) => tabIds(t).includes(id)) : undefined);
    const lastTab = useRef('');
    const tab = tabOf(item) ?? (params.get('tab') && tabs.includes(params.get('tab')!) ? params.get('tab')! : tabs.includes(lastTab.current) ? lastTab.current : tabs[0] ?? '');
    const ids = tabIds(tab);
    // When the picked item leaves the queue (dismissed, saved...), land on the one that took its place in its tab, not the first.
    const lastIds = useRef<string[]>([]);
    const moved = useRef(false); // the pick changed by itself or by key: focus its row once it is drawn
    const gone = item && !ids.includes(item) ? lastIds.current.indexOf(item) : -1;
    // A decision can take a second posting of the same role with it, so look for the nearest row still here.
    const next = gone >= 0 ? lastIds.current.slice(gone + 1).find((id) => ids.includes(id)) ?? lastIds.current.slice(0, gone).findLast((id) => ids.includes(id)) : undefined;
    // Undo put the last decided item back: pick it again.
    const decided = useRef('');
    const back = decided.current && item !== decided.current && ids.includes(decided.current) ? decided.current : undefined;
    const selId = back ?? (item && ids.includes(item) ? item : next ?? ids[0]);
    const selected = rows.find((r) => r.id === selId);
    useEffect(() => {
        // Keep the last list that held the item until the URL moves on: more renders can land before it does,
        // and a list without the item would send the pick to the top.
        if (!item || ids.includes(item)) { lastIds.current = ids; lastTab.current = tab; }
        // On a phone, deciding on the open item (skip, save…) goes back to the list where it was. Once only: renders
        // before the navigation lands would otherwise pick a neighbour and undo it.
        if (open && item && !ids.includes(item) && (leaving.current || gone >= 0)) {
            if (!leaving.current) { leaving.current = true; backToList(); }
            return;
        }
        leaving.current = false;
        if (back) decided.current = '';
        else if (gone >= 0) decided.current = item!;
        if (item && selId && selId !== item) {
            setParams({ item: selId, ...(open && { open: '1' }) }, { replace: true }); // keep the URL on the new pick
            if (!isNarrow()) moved.current = true;
        }
    });
    useEffect(() => {
        if (isPending || !seenData || seen || seeded.current) return;
        const all = [...new Set(rows.flatMap((r) => (r.posting ? [r.posting.id] : [])))];
        if (!all.length) return;
        seeded.current = true;
        markReadAll('new', all.slice(0, 3000));
    });
    useEffect(() => {
        if (!moved.current || item !== selId) return;
        moved.current = false;
        focusPicked();
    });
    // J/K (or arrows in the list) move the pick; A, V, S and O press the pane's button. Wide only: on a phone a pick opens a screen.
    const step = useRef<(by: number) => void>(() => {});
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const el = e.target as HTMLElement;
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isNarrow()) return;
            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
            // An open dialog, popover or menu keeps its keys. Toasts are dialogs too, but non-modal ones.
            if (document.querySelector('[role="dialog"][data-open]:not([aria-modal="false"]), [role="menu"][data-open], [role="listbox"][data-open]')) return;
            const key = e.key.toLowerCase();
            const inRows = el === document.body || Boolean(el.closest('.split-list .queue, .split-list .saved-co'));
            const by = key === 'j' || (inRows && key === 'arrowdown') ? 1 : key === 'k' || (inRows && key === 'arrowup') ? -1 : 0;
            if (by) { e.preventDefault(); step.current(by); return; }
            if (key === 'enter' && inRows && el !== document.body && el.getAttribute('aria-current') === 'true') {
                e.preventDefault();
                document.querySelector<HTMLElement>('.split-detail')?.focus();
                return;
            }
            const target = PANE_KEYS.includes(key) && document.querySelector<HTMLElement>(`.split-detail [data-key="${key}"]`);
            if (target) { e.preventDefault(); target.click(); }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);
    // The dialog a row's right-click menu opened: Skip this role or Rule out its company.
    const [rowAct, setRowAct] = useState<{ def: ActionDef; ctx: Ctx } | null>(null);
    const markRead = (id?: string) => {
        if (!id || !seen || seen.has(id)) return;
        markReadAll('new', [id]);
    };
    if (isPending) return <Loading />;
    if (isError) return <p className="empty" role="alert">Couldn't load this. Reload to try again.</p>;

    const select = (id: string, postingId?: string) => {
        markRead(postingId);
        if (unreadOnly) setKept((prev) => new Set(prev).add(id));
        // Narrow: the item opens as its own screen, a new history entry, so Back returns to the list.
        if (isNarrow()) { pushed.current = true; setParams({ item: id, open: '1' }); }
        else setParams({ item: id }, { replace: true });
    };
    // Opened in a new tab: read, but the pick here stays put.
    const openedInTab = (id: string, postingId?: string) => {
        markRead(postingId);
        if (unreadOnly) setKept((prev) => new Set(prev).add(id));
    };
    step.current = (by) => {
        const id = ids[Math.min(Math.max(ids.indexOf(selId) + by, 0), ids.length - 1)];
        if (!id || id === selId) return;
        select(id, rows.find((r) => r.id === id)?.posting?.id);
        moved.current = true;
    };
    const markSeen = (found: Found[]) => act({ type: 'markSeen', seen: found.map(goneEntry) }, found.length === 1 ? 'Marked seen.' : `Marked ${found.length} postings seen.`);
    const markUpdatesSeen = (found: Found[]) => act({ type: 'markSeen', seen: found.map(updateEntry) }, found.length === 1 ? 'Marked seen.' : `Marked ${found.length} updates seen.`);

    // One row of the queue, two lines: company and time, then role and pay (a new company shows what it does).
    const queueRow = (found: Found) => {
        const { id, company, posting } = found;
        if (found.item.kind === 'flagged' && !found.item.watched) {
            const note = (notesOf(company, found.item.postingId) as { text: string }[]).at(-1)?.text;
            return (
                <li key={id}>
                    <JobRow jobId={posting?.id} current={id === selId} onPick={() => select(id)}>
                        {found.item.postingId && <span className="q-role">{company.jobFlags?.[found.item.postingId]?.role}</span>}
                        <span className="q-line"><CompanyLink plain className={found.item.postingId ? 'q-co' : 'q-role'} company={company} /><span className="muted small nowrap">{dayText((found.item.at ?? '').slice(0, 10))}</span></span>
                        {note && <span className="q-note">{note}</span>}
                    </JobRow>
                </li>
            );
        }
        if (found.item.kind === 'applying') {
            const role = company.jobs[found.item.postingId ?? '']?.role ?? posting?.role ?? '';
            return (
                <li key={id}>
                    <JobRow jobId={found.item.postingId} current={id === selId} onPick={() => select(id)}>
                        <span className="q-role">{role}</span>
                        <span className="q-line"><CompanyLink plain className="q-co" company={company} /><KitChip company={company.name} role={role} postingId={found.item.postingId ?? ''} kitStartedAt={company.jobs[found.item.postingId ?? '']?.kitStartedAt} /></span>
                    </JobRow>
                </li>
            );
        }
        const unread = isUnread(found);
        const skip = posting && decideDef('skip', { company: company.name, postingId: posting.id, leadKey: posting.leadKey, role: posting.role, url: posting.url }, skipDone(company, posting, postings), 'Hide this one role. The company stays tracked.');
        return (
            <ContextMenu.Root key={id}>
            <ContextMenu.Trigger className={unread ? 'unread ctx-row' : 'ctx-row'} render={<li />}>
                <JobRow jobId={posting?.id} current={id === selId} onPick={() => select(id, posting?.id)} onOpenTab={() => openedInTab(id, posting?.id)}>
                    {posting && <span className="q-role">{posting.role}</span>}
                    <span className="q-line">
                        <CompanyLink plain className={posting ? 'q-co' : 'q-role'} company={company} />
                        {posting?.travel && <Tip text={posting.travel}><span className="tag travel">Travel</span></Tip>}
                        {posting?.solo && <span className="tag solo">Solo</span>}
                        {posting && <span className={`q-pay small num${belowFloor(posting, floor) ? ' low' : /\d/.test(shortPay(posting)) ? '' : ' none'}`}><Pay posting={posting} suffix /></span>}
                    </span>
                    {posting && company.domain && <span className="saved-line">{company.domain}</span>}
                    {posting && withVertical(vertical.of(company), companyLine(company)) && <span className="saved-line">{withVertical(vertical.of(company), companyLine(company))}</span>}
                    {!posting && <span className="q-note">{company.domain || company.facts.match(/^.*?[.!?](?=\s|$)/)?.[0] || company.facts || 'New company'}</span>}
                    {posting?.recovery?.state === 'recovered' && <span className="q-note">{posting.recovery.reason}</span>}
                    {found.item.watched && <span className="q-note">New at a flagged company{posting?.modelSays === 'lead' ? ': lead' : posting?.modelSays === 'pass' ? ': passed' : ': not judged yet'}</span>}
                    {found.item.kind === 'updated' && posting?.update && <span className="q-note">Saved · {posting.update.what.join(', ')}</span>}
                    {found.item.kind === 'updated' && posting?.update?.why && <span className="q-note">{posting.update.why}</span>}
                    {found.item.kind === 'unjudged' && posting?.triage?.keep && <span className="q-note">{posting.feed ? `via ${posting.feed} · ` : ''}Triage: fit {posting.triage.fit ?? '?'}{posting.triage.reason ? `, ${posting.triage.reason}` : ''}</span>}
                </JobRow>
            </ContextMenu.Trigger>
            <ContextMenu.Portal>
                <ContextMenu.Positioner className="pop-pos">
                    <ContextMenu.Popup className="menu">
                        {skip && <ContextMenu.Item className="menu-item" onClick={() => setRowAct({ def: skip, ctx: { company: company.name } })}>Skip this role…</ContextMenu.Item>}
                        {skip && <ContextMenu.Item className="menu-item" onClick={() => act(skip.body({ company: company.name }, {}, {}), skip.done({ company: company.name }, {}, String))}>Skip, no reason</ContextMenu.Item>}
                        {company.stance !== 'Ruled out' && <ContextMenu.Item className="menu-item danger" onClick={() => setRowAct({ def: RULE_OUT, ctx: { company: company.name } })}>Rule out {company.name}…</ContextMenu.Item>}
                    </ContextMenu.Popup>
                </ContextMenu.Positioner>
            </ContextMenu.Portal>
            </ContextMenu.Root>
        );
    };

    const savedPanel = () => {
        const [kind, key, ...rest] = selId.split(':');
        const postingId = rest.join(':'); // posting ids hold colons (greenhouse:123)
        const found = shown.find(({ group }) => group.key === key);
        if (!found) return null;
        const { group, company } = found;
        const role = kind === 'saved' ? group.roles.find((r) => r.postingId === postingId) : undefined;
        const posting = role?.postingRowId ? byId.get(role.postingRowId) : undefined;
        return posting ? <JobPanel company={company} posting={posting} openLink /> : <CompanyPanel company={company} openLink />;
    };

    const panel = () => {
        if (!selected) return selId ? savedPanel() : null;
        const { item, company, posting } = selected;
        if (posting) return <JobPanel company={company} posting={posting} openLink unjudged={item.kind === 'unjudged' || (item.watched && posting.modelSays === '')} />;
        if (item.kind === 'applying' && item.postingId && company.jobs[item.postingId]) return <JobPanel company={company} id={item.postingId} entry={company.jobs[item.postingId]} openLink />;
        const f = item.postingId ? company.jobFlags?.[item.postingId] : undefined;
        if (item.kind === 'flagged' && item.postingId && f) {
            return (
                <>
                    <div className="actions row-actions"><FlagButton company={company} job={{ id: item.postingId, role: f.role, leadKey: f.leadKey, url: f.url }} /></div>
                    <p className="muted small">{f.role}: this posting is no longer listed.</p>
                    <CompanyPanel company={company} openLink />
                </>
            );
        }
        return <CompanyPanel company={company} openLink />;
    };

    return (
        <>
            <h1 className="sr-only">New</h1>
            {tabs.length === 0 ? <><TuneBox /><p className="empty">{`Nothing is waiting for you.${tracked ? ` The next run is ${nextRunText(tracked)}.` : ''}`}</p></> : (
                <div className={`split fill${open ? ' split-open' : ''}`}>
                    <div className="split-list" role="region" aria-label="Waiting for you">
                        <TuneBox />
                        <Tabs.Root value={tab} onValueChange={(t) => setParams({ tab: String(t) }, { replace: true })}>
                            <Tabs.List className="seg" aria-label="Queue">
                                {tabs.map((t) => {
                                    const label = t === 'saved' ? 'Saved' : GROUPS.find(([k]) => k === t)![1];
                                    // The total ignores Unread only, so a tab with nothing unread still says how many it holds.
                                    const n = t === 'saved' ? shown.reduce((n, { group }) => n + group.roles.length, 0) : rows.filter((r) => inTab(t, r)).length;
                                    const unread = rows.filter((r) => r.item.kind === t && isUnread(r)).length;
                                    return <Tabs.Tab key={t} value={t} className="seg-tab">{label}<span className="n">{n}{unread > 0 && <Tip text={`${unread} unread`}><span className="bucket-unread"> ({unread})</span></Tip>}</span></Tabs.Tab>;
                                })}
                            </Tabs.List>
                            {tabs.map((t) => {
                                const [kind, , why] = GROUPS.find(([k]) => k === t) ?? ['saved', 'Saved', 'Companies by their best saved role.'];
                                const group = rows.filter((r) => r.item.kind === kind && shows(r));
                                const unreadToggle = UNREAD_KINDS.includes(kind) && <Check checked={unreadOnly} onChange={setUnreadOnly}>Unread only</Check>;
                                const aside = kind === 'unjudged' ? (judging ? <Button disabled>{judgingText(judging)}</Button> : <OpenAction def={JUDGE_ROLES} ctx={{ company: '', workflow: 'tracked' }}>Judge roles…</OpenAction>)
                                    : kind === 'lead' || kind === 'saved' ? <RecheckButton count={recheckCount} wideCount={recheckAll} running={rechecking} />
                                    : kind === 'gone' ? <ActionButton title="Acknowledge every taken-down posting in this list." action={() => markSeen(group)}>Mark all seen</ActionButton>
                                    : kind === 'updated' ? <ActionButton title="Clear every update in this list. The jobs stay saved." action={() => markUpdatesSeen(group)}>Mark all seen</ActionButton> : null;
                                return (
                                    <Tabs.Panel key={t} value={t} className="seg-panel">
                                        {(why || aside || unreadToggle) && <div className="group-top">{why && <p className="small muted group-why">{why}</p>}{(aside || unreadToggle) && <div className="row">{unreadToggle}{aside}</div>}</div>}
                                        {unreadOnly && UNREAD_KINDS.includes(kind) && !group.length && <p className="empty small">Nothing unread here.</p>}
                                        {kind === 'saved' ? shown.map(({ group: g, company }) => <SavedBlock key={g.key} group={g} company={company} byId={byId} selId={selId} select={select} />)
                                            : kind === 'lead' || kind === 'recovered' ? <LeadBuckets group={group} row={queueRow} closed={closedFit} setOpen={setFitOpen} isUnread={isUnread} />
                                            : <ul className="queue">{group.map(queueRow)}</ul>}
                                    </Tabs.Panel>
                                );
                            })}
                        </Tabs.Root>
                    </div>
                    {rowAct && <ActionModal def={rowAct.def} ctx={rowAct.ctx} onClose={() => setRowAct(null)} />}
                    <div className="split-detail" key={selId} tabIndex={-1} role="region" aria-label="Picked item">
                        <button type="button" className="link link-action back-to-list" onClick={backToList}>← Back to the list</button>
                        {panel()}
                    </div>
                </div>
            )}
        </>
    );
}
