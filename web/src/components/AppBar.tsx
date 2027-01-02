import { Autocomplete } from '@base-ui/react/autocomplete';
import { ModelsDialog } from './ModelsDialog';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { NavLink, Outlet, ScrollRestoration, useLocation, useNavigate } from 'react-router';
import { waiting } from '../../../lib/supplement.js';
import type { SupplementEntry } from '../model';
import { useActiveRuns, useActivity, useSeen, useSeenNew, isUnreadItem, useCompanies, useToken, useJobs, useKits, useNewQueue, usePassed, usePostings, useRuns, useSupplement, useReasons, useRefreshFailed, useUpdating } from '../data';
import { pageTitle } from '../pageTitle';
import { searchAll } from '../search';
import { githubTrouble } from '../api';
import { githubNotice, statusState, tokenNotice } from '../status';
import { useToast } from '../toast';
import { StatusBar } from './StatusBar';
import { UsageStrip } from './UsageStrip';
import { Kind } from './Tags';
import { Popup, Tip } from './ui';

type Hit = { key: string; to: string; about?: 'company' | 'job'; label: string; extra: string };
type HitGroup = { value: string; items: Hit[] };

const GO_TO = [['Status', '/status'], ['Directed', '/directed'], ['Runs', '/runs'], ['Activity', '/activity'], ['Kits', '/kits'], ['Ask', '/ask'], ['Master', '/master'], ['Settings', '/settings']];

// Search over companies, jobs and the pages behind More: Base UI Autocomplete, inline in the dialog.
// Arrow keys move the highlight, Enter opens it.
function SearchBox({ go }: { go: (to: string) => void }) {
    const { data: companies = [] } = useCompanies();
    const { data: postings = [] } = usePostings();
    const [q, setQ] = useState('');
    const found = searchAll(companies, postings, q);
    const needle = q.trim().toLowerCase();
    const groups: HitGroup[] = [
        { value: 'Companies', items: found.companies.map((c) => ({ key: `c-${c.key}`, to: `/companies/${c.key}`, about: 'company' as const, label: c.name, extra: c.stance })) },
        { value: 'Jobs', items: found.jobs.map(({ company, posting }) => ({ key: `j-${posting.id}`, to: `/jobs/${posting.id}`, about: 'job' as const, label: posting.role, extra: company.name })) },
        { value: 'Go to', items: needle ? GO_TO.filter(([label]) => label.toLowerCase().includes(needle)).map(([label, to]) => ({ key: `g-${to}`, to, label, extra: '' })) : [] },
    ].filter((g) => g.items.length);
    return (
        <Autocomplete.Root inline open items={groups} value={q} onValueChange={(v, d) => { if (d.reason !== 'item-press') setQ(v); }} filter={null} autoHighlight itemToStringValue={(h: Hit) => h.label}>
            <Autocomplete.Input type="search" className="search-input" placeholder="Search companies and jobs" aria-label="Search companies and jobs" />
            {needle && <Autocomplete.Empty><p className="muted small" style={{ margin: 8 }}>No matches</p></Autocomplete.Empty>}
            <Autocomplete.List className="results">
                {(g: HitGroup) => (
                    <Autocomplete.Group key={g.value} items={g.items}>
                        <Autocomplete.GroupLabel className="results-group">{g.value}</Autocomplete.GroupLabel>
                        <Autocomplete.Collection>
                            {(h: Hit) => (
                                <Autocomplete.Item key={h.key} value={h} className="menu-item result-item" onClick={() => go(h.to)}>
                                    <span>{h.about && <><Kind about={h.about} /> </>}{h.label}</span><span className="muted small">{h.extra}</span>
                                </Autocomplete.Item>
                            )}
                        </Autocomplete.Collection>
                    </Autocomplete.Group>
                )}
            </Autocomplete.List>
        </Autocomplete.Root>
    );
}

// The bar's Search button. It, `/` (outside a text field) or Ctrl/⌘-K opens the search dialog, unless another dialog is open.
function Search() {
    const [open, setOpen] = useState(false);
    const navigate = useNavigate();
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const el = e.target as HTMLElement;
            const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
            // Another dialog is open: leave the keys to it. Toasts are dialogs too, but non-modal ones.
            if (document.querySelector('[role="dialog"][data-open]:not([aria-modal="false"])')) return;
            if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
                e.preventDefault();
                setOpen(true);
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);
    return (
        <>
            <button type="button" className="search-btn" aria-label="Search" onClick={() => setOpen(true)}><svg className="search-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M11 11l3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg><span className="search-word">Search</span><kbd>/</kbd></button>
            <Popup open={open} onOpenChange={setOpen} title="Search" hideTitle className="search-dialog">
                <SearchBox go={(to) => { setOpen(false); navigate(to); }} />
            </Popup>
        </>
    );
}

// Status: an amber dot while runs go, a red one for failures from the last day not yet seen on the Status page.
function useStatusState() {
    const active = useActiveRuns();
    const { data: activity } = useActivity(300000);
    const { data: runs } = useRuns();
    const onStatus = useLocation().pathname === '/status';
    const { data: seen } = useSeen();
    return statusState(active, activity, onStatus ? new Date().toISOString() : seen?.statusAt ?? null, runs, seen?.runs);
}

function StatusLink() {
    const s = useStatusState();
    const words = `${s.count} ${s.kind}`;
    return (
        <NavLink to="/status">
            Status
            {s.kind !== 'idle' && <span className="n bar-count"><span className={`bar-dot bar-dot-${s.kind}`} role="img" aria-label={words} /> {s.count}</span>}
        </NavLink>
    );
}

// Narrow screens stack list over detail, so a long page needs a way back up. Shown once scrolled past a screen; CSS hides it on wide screens.
function ToTop() {
    const [shown, setShown] = useState(false);
    useEffect(() => {
        const on = () => setShown(window.scrollY > window.innerHeight);
        on();
        window.addEventListener('scroll', on, { passive: true });
        return () => window.removeEventListener('scroll', on);
    }, []);
    if (!shown) return null;
    return <button type="button" className="to-top" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>↑ Top</button>;
}

// A line under the bar when the page's GitHub token has expired, can't reach the repo, or expires within 14 days.
function TokenNotice() {
    const trouble = useSyncExternalStore(githubTrouble.subscribe, githubTrouble.get);
    const token = useToken().data;
    const n = trouble ? { level: 'warn', text: githubNotice(trouble) } : tokenNotice(token);
    return n && <div role="status" className={`token-notice token-notice-${n.level}`}>{n.text}</div>;
}

const masterWaiting = (facts: SupplementEntry[]) => {
    const { proposals, answers } = waiting(facts) as { proposals: SupplementEntry[]; answers: SupplementEntry[] };
    return proposals.length + answers.filter((f) => f.status === 'open').length;
};

// Saved rows paint first; this says the counts may still move. Fixed, so it never pushes the page down.
function Updating() {
    const updating = useUpdating();
    const { failed, retry } = useRefreshFailed();
    if (updating) return <div role="status" className="updating">Updating…</div>;
    return failed ? <div role="status" className="updating refresh-failed">Couldn't refresh. Showing saved data. <button type="button" className="link" onClick={retry}>Retry</button></div> : null;
}

const icon = (d: string) => <svg className="tab-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const TAB_ICON = {
    new: icon('M4 13h4l2 3h4l2-3h4M6 5h12l2 8v6H4v-6z'),
    jobs: icon('M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2'),
    applications: icon('M5 4h14v16H5zM9 9h6M9 13h6M9 17h3'),
    more: icon('M4 7h16M4 12h16M4 17h16'),
};

// Phones: the three triage pages as a bottom bar; More opens the whole sidebar nav, with plan usage, as a sheet.
function TabBar({ newCount, menuOpen, setMenuOpen }: { newCount: number; menuOpen: boolean; setMenuOpen: (open: boolean) => void }) {
    const failed = useStatusState().kind === 'failed';
    return (
        <nav className="tabbar" aria-label="Sections">
            <NavLink to="/new">{TAB_ICON.new}New{newCount > 0 && <span className="tab-badge">{newCount}</span>}</NavLink>
            <NavLink to="/jobs">{TAB_ICON.jobs}Jobs</NavLink>
            <NavLink to="/applications">{TAB_ICON.applications}Applications</NavLink>
            <button type="button" aria-expanded={menuOpen} aria-controls="side-menu" onClick={() => setMenuOpen(!menuOpen)}>
                {TAB_ICON.more}More{failed && <span className="tab-dot" role="img" aria-label="a run failed" />}
            </button>
        </nav>
    );
}

// The shell around every page: a sidebar with search, the nav in three groups with counts, and plan usage; the page beside it.
export function AppShell() {
    const { data: companyRows } = useCompanies();
    const companies = companyRows ?? [];
    const { items: queue, isPending, isError } = useNewQueue();
    const { rows: jobRows } = useJobs();
    const passed = usePassed();
    const seen = useSeenNew();
    const newUnread = queue.filter((i) => isUnreadItem(i, seen)).length;
    const { data: kits } = useKits();
    const { data: facts = [] } = useSupplement();
    // No count until the rows are in: 0 would claim there is nothing.
    const loaded = <T,>(n: T) => (isPending || isError ? undefined : n);
    const counts = {
        new: loaded(queue.length),
        jobs: loaded(jobRows.filter((r) => !r.closed).length),
        applications: loaded(companies.reduce((n, c) => n + c.applications.length, 0)),
        companies: loaded(companies.filter((c) => c.stance).length),
        passed: loaded(passed.jobs.length + passed.dismissed.length + passed.reviewSuggested.filter(({ p }) => p.filteredBy != null || p.triage?.keep === false).length),
        // What waits on the Master page: tidy proposals, and open answers none of them covers. None shows no count.
        master: masterWaiting(facts) || undefined,
    };
    useReasons(); // loaded ahead, so Skip opens with its first reason focused
    const [modelsOpen, setModelsOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const client = useQueryClient();
    const toast = useToast();
    const [poke, setPoke] = useState(0);
    // Searches calls this after starting a run, so the bar checks for it soon.
    const onStarted = () => setTimeout(() => setPoke((x) => x + 1), 4000);
    // Tab title follows the page. Kit pages set their own, so this leaves them alone.
    const { pathname } = useLocation();
    const { data: allPostings = [] } = usePostings();
    const title = pageTitle(pathname, { newCount: queue.length, companies, postings: allPostings });
    useEffect(() => { if (title) document.title = title; }, [title]);
    useEffect(() => setMenuOpen(false), [pathname]);
    useEffect(() => {
        if (!menuOpen) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [menuOpen]);
    const item = (to: string, label: string, n?: number, hot = false, unread = 0) => (
        <NavLink to={to}>{label}{n != null && <Tip text={unread ? `${unread} unread` : undefined}><span className={hot && n > 0 ? 'n hot' : 'n'}>{n}{unread > 0 && ` (${unread})`}</span></Tip>}</NavLink>
    );
    return (
        <div className="app">
            <aside className="side">
                <div className="side-top">
                    <NavLink to="/new" className="brand">Job search</NavLink>
                    <Search />
                </div>
                {menuOpen && <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />}
                <div className="side-menu" id="side-menu" data-open={menuOpen || undefined}>
                    {menuOpen && <div className="menu-head"><strong>More</strong><button type="button" className="menu-close" aria-label="Hide menu" autoFocus onClick={() => setMenuOpen(false)}>✕</button></div>}
                    <nav className="nav" aria-label="Main">
                        <div className="nav-group" role="group" aria-labelledby="nav-triage">
                            <span className="nav-label" id="nav-triage">Triage</span>
                            {item('/new', 'New', counts.new, true, newUnread)}
                            {item('/jobs', 'Jobs', counts.jobs)}
                            {item('/applications', 'Applications', counts.applications)}
                            {item('/kits', 'Kits', kits?.length)}
                        </div>
                        <div className="nav-group" role="group" aria-labelledby="nav-research">
                            <span className="nav-label" id="nav-research">Research</span>
                            {item('/companies', 'Companies', counts.companies)}
                            {item('/passed', 'Passed', counts.passed)}
                            {item('/directed', 'Directed')}
                            {item('/ask', 'Ask')}
                        </div>
                        <div className="nav-group" role="group" aria-labelledby="nav-setup">
                            <span className="nav-label" id="nav-setup">Setup</span>
                            {item('/searches', 'Searches')}
                            {item('/runs', 'Runs')}
                            <StatusLink />
                            {item('/activity', 'Activity')}
                            {item('/master', 'Master resume', counts.master, true)}
                            {item('/settings', 'Settings')}
                            <button type="button" className="nav-button" onClick={() => { setMenuOpen(false); setModelsOpen(true); }}>Models…</button>
                        </div>
                    </nav>
                    <UsageStrip />
                </div>
                <ModelsDialog open={modelsOpen} onOpenChange={setModelsOpen} />
                <StatusBar
                    poke={poke}
                    onDone={() => { toast('Run finished. Showing the newest results.'); client.invalidateQueries(); }}
                />
            </aside>
            <div className="app-main">
                <TokenNotice />
                <main className="shell"><Outlet context={{ onStarted }} /></main>
            </div>
            <TabBar newCount={queue.length} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
            <Updating />
            <ToTop />
            <ScrollRestoration />
        </div>
    );
}
