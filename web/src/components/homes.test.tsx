import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Company, Posting } from '../model';
import { company, lines, posting } from '../test-fixtures';
import { ToastProvider } from '../toast';
import { ApplicationsPage } from './ApplicationsPage';
import { CompaniesPage } from './CompaniesPage';
import { JobsPage } from './JobsPage';
import { NewPage } from './NewPage';
import { PassedPage } from './PassedPage';

let registry: unknown = {};
let tune: unknown[] = [];
let activeRuns: unknown[] = [];
let companies: Company[] = [];
let postings: Posting[] = [];
const posts: Record<string, unknown>[] = [];
const reads: string[][] = []; // markRead calls, kept out of `posts`
let passReasons: Record<string, string> = {};
let requested: string[] = [];
let seenNew: string[] = []; // the `seen` table's New marks, shared by every page load as on the server
beforeEach(() => {
    posts.length = 0;
    reads.length = 0;
    passReasons = {};
    requested = [];
    seenNew = ['older']; // not a first visit: no seeding marks in `posts`
    registry = {};
    tune = [];
    activeRuns = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        requested.push(url);
        if (url === '/api/pass-reasons') return new Response(JSON.stringify(passReasons));
        if (init?.method === 'POST') {
            const body = JSON.parse(String(init.body));
            if (body.type === 'markRead') { seenNew = [...seenNew, ...body.ids]; reads.push(body.ids); return new Response('{"ok":true}'); }
            posts.push(body);
            return new Response('{"ok":true}');
        }
        if (url === '/api/companies') return new Response(lines(companies));
        if (url === '/api/seen') return new Response(JSON.stringify({ new: seenNew, runs: [], statusAt: null }));
        if (url === '/api/postings') return new Response(lines(postings));
        if (url === '/api/tune') return new Response(lines(tune));
        if (url === '/api/status') return new Response(JSON.stringify({ runs: activeRuns }));
        if (url.startsWith('/api/history')) return new Response('');
        if (url.startsWith('/api/thread')) return new Response('{"messages":[]}');
        if (url.includes('models.json')) return new Response(JSON.stringify(registry));
        if (url.includes('index.json')) return new Response('[{"run":"r1"}]');
        if (url.includes('schedule.json')) return new Response('{"tracked":{"days":null,"hours":[10]}}');
        if (url.includes('profile.json')) return new Response('{"payFloor":170000,"currency":"USD"}');
        if (url.includes('verticals.json')) return new Response('[{"name":"Digital fabrication and CNC (CAD/CAM)","group":"Core"}]');
        if (url.includes('reasons.json')) return new Response(JSON.stringify({ skip: ['Pay too low', 'Not remote'], save: ['Great domain'] }));
        return new Response('[]');
    }));
});
afterEach(() => vi.unstubAllGlobals());

const wrap = (ui: React.ReactNode, at = '/') => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter></ToastProvider>
    </QueryClientProvider>,
);

const lead = (o: Partial<Posting>) => posting({ wasLead: true, ...o });
const fixture = () => {
    companies = [
        company({ name: 'Dispute Co', key: 'dispute' }),
        company({ name: 'Lead Co', key: 'lead' }),
        company({ name: 'Fresh Co', key: 'fresh', stance: '', facts: 'Makes widgets.', size: '200', founded: '2009' }),
        company({ name: 'Gone Co', key: 'gone', jobs: { g1: { state: 'saved', role: 'Old Role', leadKey: 'g', at: '' }, g2: { state: 'saved', role: 'Older Role', leadKey: 'g2', at: '' } } }),
        company({ name: 'Ask Co', key: 'ask', proposals: [{ id: 'pr-1', by: 'claude', at: '2026-11-16', text: 'why', base: { verdict: '' }, changes: { verdict: 'Strong' } }] }),
    ];
    postings = [
        lead({ id: 'd1', companyKey: 'dispute', leadKey: 'dk', role: 'Disputed Role', disputed: true }),
        lead({ id: 'l1', companyKey: 'lead', leadKey: 'lk', role: 'Lead Role', url: 'https://lead.example/1' }),
        posting({ id: 'u1', companyKey: 'lead', leadKey: 'uk', role: 'Unjudged Role', url: 'https://lead.example/u', modelSays: '', wasLead: false }),
        lead({ id: 'g1', companyKey: 'gone', leadKey: 'g', role: 'Old Role', posted: 'no', goneAt: '2026-11-15' }),
        lead({ id: 'g2', companyKey: 'gone', leadKey: 'g2', role: 'Older Role', posted: 'no', goneAt: '2026-11-14' }),
    ];
};
const row = async (name: RegExp) => (await screen.findAllByText(name))[0].closest('li') as HTMLElement;
// New's groups are tabs: the names in order, and opening one.
// A filter shows once added from + Filter.
const addFilter = async (word: string) => { await userEvent.click(screen.getByRole('button', { name: '+ Filter' })); fireEvent.click(await screen.findByRole('menuitem', { name: word })); };
const queueTabs = async () => within(await screen.findByRole('tablist', { name: 'Queue' })).getAllByRole('tab').map((t) => t.textContent);
const openTab = async (name: RegExp) => userEvent.click(within(await screen.findByRole('tablist', { name: 'Queue' })).getByRole('tab', { name }));

test('New shows its groups as tabs in order, each with a count and its unread', async () => {
    fixture();
    wrap(<NewPage />);
    expect(await queueTabs()).toEqual(['Leads2 (2)', 'Not reviewed1 (1)', 'Taken down2 (2)', 'Proposals1', 'Saved2']);
});

const savedFixture = () => {
    companies = [
        company({ name: 'Lead Co', key: 'lead' }),
        company({ name: 'Sav Co', key: 'sav', fingerprint: '4/5; medium confidence', culture: 'Calm, remote-first', domain: 'Payroll software', vertical: 'Digital fabrication and CNC (CAD/CAM)', size: '200', founded: '2009', jobs: {
            'greenhouse:101': { state: 'saved', role: 'Staff Engineer', leadKey: 'k1', at: '' },
            'key:s2': { state: 'saved', role: 'Platform Engineer', leadKey: 'k2', at: '' },
        } }),
    ];
    postings = [
        lead({ id: 'l1', companyKey: 'lead', leadKey: 'lk', role: 'Lead Role' }),
        lead({ id: 'greenhouse:101', companyKey: 'sav', leadKey: 'k1', role: 'Staff Engineer', fit: 5, rescore: { at: '', by: 'm', fitFrom: 4, fitTo: 5, why: '' } }),
        lead({ id: 'key:s2', companyKey: 'sav', leadKey: 'k2', role: 'Platform Engineer', fit: 3 }),
    ];
};

test('New shows Saved grouped by company after the other groups, not counted in the nav', async () => {
    savedFixture();
    wrap(<NewPage />);
    expect(await queueTabs()).toEqual(['Leads1 (1)', 'Saved2']);
    await openTab(/^Saved/);
    const block = (await screen.findByRole('button', { name: /Sav Co/ })).closest('.saved-co') as HTMLElement;
    expect(block).toHaveTextContent('fp 4/5');
    expect(block).toHaveTextContent('Calm, remote-first');
    expect(block).toHaveTextContent('Digital fabrication and CNC · ');
    expect(block).not.toHaveTextContent('CAD/CAM');
    const rows = within(block).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows[0]).toMatch(/Staff Engineer.*fit 5 ↑/);
    expect(rows[1]).toMatch(/Platform Engineer.*fit 3/);
    expect(rows[1]).not.toMatch(/[↑↓]/);
});

test('A job row links to the job page: a middle click marks it read and keeps the pick', async () => {
    fixture();
    wrap(<NewPage />);
    const link = (await row(/^Lead Role$/)).querySelector('a')!;
    expect(link).toHaveAttribute('href', '#/jobs/l1');
    const before = picked();
    fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    await waitFor(() => expect(reads).toContainEqual(['l1']));
    expect(picked()).toBe(before);
    expect(fireEvent.click(link)).toBe(false); // a plain click never follows the link
});

test('Clicking a saved role opens its job pane; clicking the header opens the company pane', async () => {
    savedFixture();
    wrap(<NewPage />);
    await openTab(/^Saved/);
    const block = (await screen.findByRole('button', { name: /Sav Co/ })).closest('.saved-co') as HTMLElement;
    await userEvent.click(within(block).getByRole('button', { name: /Platform Engineer/ }));
    const detail = () => document.querySelector('.split-detail') as HTMLElement; // remounts on each pick
    expect(await within(detail()).findByRole('heading', { level: 2, name: 'Platform Engineer' })).toBeInTheDocument();
    expect(within(block).getByRole('button', { name: /Platform Engineer/ })).toHaveAttribute('aria-current', 'true');
    await userEvent.click(within(block).getByRole('button', { name: /Sav Co/ }));
    expect(await within(detail()).findByRole('heading', { level: 2, name: /^Sav Co/ })).toBeInTheDocument();
    expect(within(block).getByRole('button', { name: /Sav Co/ })).toHaveAttribute('aria-current', 'true');
});

test('switching between saved roles resets the pane to its Job tab', async () => {
    savedFixture();
    wrap(<NewPage />);
    await openTab(/^Saved/);
    const block = (await screen.findByRole('button', { name: /Sav Co/ })).closest('.saved-co') as HTMLElement;
    const detail = () => document.querySelector('.split-detail') as HTMLElement; // remounts on each pick
    await userEvent.click(within(block).getByRole('button', { name: /Staff Engineer/ }));
    await userEvent.click(await within(detail()).findByRole('tab', { name: 'Company' }));
    expect(within(detail()).getByRole('tab', { name: 'Company' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(within(block).getByRole('button', { name: /Platform Engineer/ }));
    expect(await within(detail()).findByRole('tab', { name: 'Job' })).toHaveAttribute('aria-selected', 'true');
});

test('a saved job with no posting row opens the company pane and shows no pay', async () => {
    savedFixture();
    postings = postings.filter((p) => p.id !== 'key:s2');
    wrap(<NewPage />);
    await openTab(/^Saved/);
    const block = (await screen.findByRole('button', { name: /Sav Co/ })).closest('.saved-co') as HTMLElement;
    await userEvent.click(within(block).getByRole('button', { name: /Platform Engineer/ }));
    const detail = () => document.querySelector('.split-detail') as HTMLElement; // remounts on each pick
    expect(await within(detail()).findByRole('heading', { level: 2, name: /^Sav Co/ })).toBeInTheDocument();
});

test('New lead rows hold no buttons; the detail pane has every action', async () => {
    fixture();
    wrap(<NewPage />);
    const li = await row(/Lead Co/);
    const job = { company: 'Lead Co', postingId: 'l1', leadKey: 'lk', role: 'Lead Role', url: 'https://lead.example/1' };
    expect(within(li).queryByRole('button', { name: 'Skip this role' })).toBeNull();
    expect(within(li).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(li).queryByRole('link')).toBeNull();
    expect(within(li).queryByText('Job', { selector: '.kind' })).toBeNull();
    await userEvent.click(within(li).getByRole('button', { name: /Lead Role/ }));
    const detail = document.querySelector('.split-detail') as HTMLElement;
    await userEvent.click(await within(detail).findByRole('button', { name: 'Save' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save job' }));
    await userEvent.click(within(detail).getByRole('button', { name: 'Skip this role' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Skip job' }));
    await userEvent.click(within(detail).getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark applied' }));
    await waitFor(() => expect(posts).toHaveLength(3));
    await userEvent.click(within(detail).getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rule out company…' }));
    await userEvent.type(await screen.findByRole('textbox', { name: /Why/ }), 'no remote');
    await userEvent.click(screen.getByRole('button', { name: 'Rule out company' }));
    await waitFor(() => expect(posts).toHaveLength(4));
    await userEvent.click(within(detail).getByRole('button', { name: 'Actions ▾' }));
    expect(await screen.findByRole('menuitem', { name: 'Make application kit…' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Open in its own tab' })).toBeNull();
    const own = within(detail).getByRole('link', { name: 'Lead Role' });
    expect(own).toHaveAttribute('href', '#/jobs/l1');
    expect(own).toHaveAttribute('target', '_blank');
    expect(within(detail).queryByRole('link', { name: 'Open job page' })).toBeNull();
    expect(posts).toEqual([
        { type: 'saveJob', ...job },
        { type: 'skipJob', ...job },
        { type: 'markApplied', applicationId: expect.any(String), ...job },
        { type: 'setStance', company: 'Lead Co', stance: 'Ruled out', ruleOutAsked: true, note: 'no remote' },
    ]);
});

test('New: a lead under the pay floor shows its pay in amber', async () => {
    companies = [company()];
    postings = [lead({ pay: '$140K - $165K' }), lead({ id: 'p2', leadKey: 'k2', role: 'Paid Role', pay: '$145,000–$195,000 base' })];
    wrap(<NewPage />);
    const list = await screen.findByRole('region', { name: 'Waiting for you' });
    expect(await within(list).findByText('$140K - $165K')).toHaveClass('low');
    expect(within(list).getByText('$145,000–$195,000')).not.toHaveClass('low');
});

test('New: an unjudged posting\'s pane has a Review button (and no Review… in Actions) that opens the modal and posts reviewJob', async () => {
    fixture();
    wrap(<NewPage />);
    await openTab(/^Not reviewed/);
    const li = await row(/Unjudged Role/);
    expect(within(li).queryByRole('button', { name: 'Review' })).toBeNull();
    await userEvent.click(within(li).getByRole('button'));
    const detail = document.querySelector('.split-detail') as HTMLElement;
    await within(detail).findByRole('button', { name: 'Review' });
    await userEvent.click(within(detail).getByRole('button', { name: 'Actions ▾' }));
    await screen.findByRole('menuitem', { name: /Make application kit/ });
    expect(screen.queryByRole('menuitem', { name: 'Review…' })).toBeNull(); // the button is enough
    await userEvent.keyboard('{Escape}');
    fireEvent.click(within(detail).getByRole('button', { name: 'Review' }));
    expect(await screen.findByRole('dialog', { name: /Review/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(posts[0]).toMatchObject({ type: 'reviewJob', company: 'Lead Co', role: 'Unjudged Role', url: 'https://lead.example/u' });
});

test('Proposals send the proposal id, not a position', async () => {
    fixture();
    wrap(<NewPage />, '/new?item=proposal:ask:pr-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(posts).toEqual([{ type: 'applyProposal', company: 'Ask Co', id: 'pr-1' }, { type: 'dismissProposal', company: 'Ask Co', id: 'pr-1' }]);
});

test('Mark all seen sends one markSeen with every posting', async () => {
    fixture();
    wrap(<NewPage />);
    await openTab(/^Taken down/);
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all seen' }));
    expect(posts).toEqual([{ type: 'markSeen', seen: [{ company: 'Gone Co', postingId: 'g1', leadKey: 'g', goneAt: '2026-11-15' }, { company: 'Gone Co', postingId: 'g2', leadKey: 'g2', goneAt: '2026-11-14' }] }]);
});

test('Mark seen in a gone posting\'s pane sends just that posting', async () => {
    fixture();
    wrap(<NewPage />);
    await openTab(/^Taken down/);
    const li = await row(/Older Role/);
    expect(within(li).queryByRole('button', { name: 'Mark seen' })).toBeNull();
    await userEvent.click(within(li).getByRole('button'));
    const detail = document.querySelector('.split-detail') as HTMLElement;
    await userEvent.click(await within(detail).findByRole('button', { name: 'Mark seen' }));
    expect(posts).toEqual([{ type: 'markSeen', seen: [{ company: 'Gone Co', postingId: 'g2', leadKey: 'g2', goneAt: '2026-11-14' }] }]);
});

test('New: empty, loading and error states differ', async () => {
    companies = [];
    postings = [];
    const { unmount } = wrap(<NewPage />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('Nothing is waiting for you. The next run is at 5am.')).toBeInTheDocument();
    unmount();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    wrap(<NewPage />);
    expect(await screen.findByText("Couldn't load this. Reload to try again.")).toBeInTheDocument();
});

test('New: on a phone, an item opens as its own screen and Back returns to the list', async () => {
    fixture();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { container } = wrap(<NewPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Lead Role/ }));
    await waitFor(() => expect(container.querySelector('.split')).toHaveClass('split-open'));
    await userEvent.click(screen.getByRole('button', { name: '← Back to the list' }));
    await waitFor(() => expect(container.querySelector('.split')).not.toHaveClass('split-open'));
});

test('New: on a phone, deciding on an open job goes back to the list', async () => {
    for (const [at, viaList] of [['/new?item=lead:x:p1&open=1', false], ['/new', true]] as const) {
        companies = [company(), company({ name: 'Y Corp', key: 'y' })];
        postings = [lead({}), lead({ id: 'p2', companyKey: 'y', role: 'Principal Engineer' })];
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const { container, unmount } = wrap(<NewPage />, at);
        if (viaList) await userEvent.click(await screen.findByRole('button', { name: /Staff Engineer/ }));
        const detail = await screen.findByRole('article', { name: 'Staff Engineer job' });
        expect(container.querySelector('.split')).toHaveClass('split-open');
        postings = [postings[1]]; // the refetch after Skip no longer has it
        await userEvent.click(within(detail).getByRole('button', { name: 'Skip this role' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Skip job' }));
        await waitFor(() => expect(container.querySelector('.split')).not.toHaveClass('split-open'));
        unmount();
    }
});

test('New: the selected item lives in ?item=and clicking another row changes it', async () => {
    companies = [company(), company({ name: 'Y Corp', key: 'y' })];
    postings = [lead({}), lead({ id: 'p2', companyKey: 'y', role: 'Principal Engineer' })];
    wrap(<NewPage />, '/new?item=lead:y:p2');
    expect(await screen.findByRole('article', { name: 'Principal Engineer job' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Staff Engineer/ }));
    expect(await screen.findByRole('article', { name: 'Staff Engineer job' })).toBeInTheDocument();
});

test('Jobs keeps ended applications and taken-down listings under the Closed chip', async () => {
    const app = (postingId: string, outcome: string) => ({ id: postingId, postingId, role: 'R', appliedOn: '2026-11-09', outcome });
    companies = [company({ name: 'Co', key: 'co', applications: [app('r', 'rejected'), app('n', 'no response'), app('p', 'passed'), app('o', 'applied')] as never })];
    postings = [
        ...['r', 'n', 'p', 'o'].map((id) => lead({ id, companyKey: 'co', role: `Role ${id}`, leadKey: id })),
        lead({ id: 'g', companyKey: 'co', role: 'Role g', leadKey: 'g', goneAt: '2026-12-01' }),
        lead({ id: 'r2', companyKey: 'co', role: 'Repost', leadKey: 'r' }),
    ];
    wrap(<JobsPage />);
    expect(await screen.findByText('Repost')).toBeInTheDocument();
    const roles = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('strong')!.textContent).sort();
    expect(roles()).toEqual(['Repost', 'Role o']);
    await userEvent.click(screen.getByRole('button', { name: /^Closed\s*4$/ }));
    expect(roles()).toEqual(['Role g', 'Role n', 'Role p', 'Role r']);
});

test('Jobs lists rows with the company under the role, and the Saved chips filter', async () => {
    companies = [
        company({ name: 'Open Co', key: 'open', website: 'https://open.example', fingerprint: '2/5; thin evidence' }),
        company({ name: 'Ruled Co', key: 'ruled', stance: 'Ruled out' }),
        company({ name: 'Gone Co', key: 'gone' }),
        company({ name: 'Saved Co', key: 'saved', jobs: { s: { state: 'saved', role: 'Saved Role', leadKey: 'k', at: '' } } }),
    ];
    postings = [
        lead({ id: 'a', companyKey: 'open', role: 'Open Role', pay: '$265,000–$300,000 base', fit: 4 }),
        lead({ id: 'b', companyKey: 'ruled', role: 'Passed Role' }),
        lead({ id: 'c', companyKey: 'gone', role: 'Gone Role', posted: 'no' }),
        lead({ id: 's', companyKey: 'saved', role: 'Saved Role' }),
    ];
    wrap(<JobsPage />);
    expect(await screen.findByText('Open Role')).toBeInTheDocument();
    expect(screen.queryByText('Passed Role')).toBeNull();
    expect(screen.queryByText('Gone Role')).toBeNull();
    expect(screen.getByText('$265,000–$300,000')).toBeInTheDocument();
    const openRow = within(screen.getByText('Open Role').closest('tr')!);
    expect(openRow.getByRole('img', { name: '4 of 5' }).querySelectorAll('.on')).toHaveLength(4); // fit as bars, with its bucket word
    expect(openRow.getByText('Good')).toBeInTheDocument();
    expect(openRow.getByRole('img', { name: '2 of 5' })).toHaveClass('sq'); // fingerprint as squares
    expect(openRow.getByLabelText('not solid evidence')).toHaveTextContent('*');
    const jobCell = screen.getByText('Open Role').closest('td')!;
    expect(within(jobCell).getByText('Open Co')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Co' })).toHaveAttribute('href', '/companies/open'); // company page with the hover card, not the website
    expect(screen.queryByText('Job', { selector: '.kind' })).toBeNull();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Job', 'Pay ↓', 'Fit', 'Fingerprint', 'Status', 'Added']); // rows carry no buttons: Skip is on the job page
    expect(screen.getByRole('button', { name: /^All\s*2$/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Jobs' })).toHaveClass('sr-only'); // the menu already shows the page's name
    expect(screen.queryByRole('button', { name: 'Both models liked' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Saved/ }));
    expect(screen.queryByText('Open Role')).toBeNull();
    expect(screen.getByText('Saved Role')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Not saved/ }));
    expect(screen.getByText('Open Role')).toBeInTheDocument();
    expect(screen.queryByText('Saved Role')).toBeNull();
});

test('Jobs: Applied shows on the job applied to, not on another job at the same company', async () => {
    companies = [company({ name: 'Apply Co', key: 'ap', applications: [{ id: 'a1', role: 'Role A', postingId: 'ja', appliedOn: '2026-11-01', outcome: 'applied' }] })];
    postings = [lead({ id: 'ja', companyKey: 'ap', leadKey: 'ka', role: 'Role A' }), lead({ id: 'jb', companyKey: 'ap', leadKey: 'kb', role: 'Role B' })];
    wrap(<JobsPage />);
    const rowA = (await screen.findByText('Role A')).closest('tr')!;
    const rowB = screen.getByText('Role B').closest('tr')!;
    expect(within(rowA).getByRole('link', { name: 'Applied' })).toBeInTheDocument();
    expect(within(rowB).queryByRole('link', { name: 'Applied' })).toBeNull();
});

test('Jobs: empty and error states differ', async () => {
    companies = [];
    postings = [];
    const { unmount } = wrap(<JobsPage />);
    expect(await screen.findByText('No open jobs yet. They appear after a search run finds a lead.')).toBeInTheDocument();
    unmount();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    wrap(<JobsPage />);
    expect(await screen.findByText("Couldn't load this. Reload to try again.")).toBeInTheDocument();
});

test('Applications: Closed counts each outcome, lists closed cards with Reopen, and Re-check sends recheck', async () => {
    companies = [
        company({ name: 'A Co', key: 'a', applications: [{ id: 'a1', postingId: 'pa', role: 'R', appliedOn: '2026-11-02', outcome: 'applied' }] }),
        company({ name: 'P Co', key: 'p', applications: [{ id: 'a2', role: 'R', appliedOn: '2026-11-02', outcome: 'passed', reason: 'too much on-call' }] }),
    ];
    postings = [posting({ id: 'pa', companyKey: 'a', pay: '$150k - $160k' })];
    wrap(<ApplicationsPage />, '/applications');
    expect(await screen.findByText('1 open, 1 closed')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('$150k - $160k')).toHaveClass('low'));
    expect(screen.queryByText(/too much on-call/)).toBeNull();
    const closed = screen.getByRole('button', { name: /Closed/ });
    expect(closed).toHaveTextContent('I passed 1');
    expect(closed).toHaveTextContent('Rejected 0');
    await userEvent.click(closed);
    const list = screen.getByRole('region', { name: 'Closed applications' });
    expect(within(list).getByText(/too much on-call/)).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Reopen' }));
    expect(posts).toEqual([{ type: 'setOutcome', company: 'P Co', applicationId: 'a2', outcome: 'applied' }]);
    await userEvent.click(screen.getAllByRole('button', { name: 'Actions ▾' })[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Re-check posting' }));
    await waitFor(() => expect(posts[1]).toEqual({ type: 'recheck', company: 'A Co' }));
    await userEvent.click(screen.getByRole('button', { name: 'Re-check all postings' }));
    expect(posts[2]).toEqual({ type: 'recheck' });
});

test('Companies: Show Ruled out shows only Ruled out, and held new companies are not listed', async () => {
    companies = [company({ name: 'W Co', key: 'w' }), company({ name: 'P Co', key: 'p', stance: 'Ruled out' }), company({ name: 'H Co', key: 'h', stance: '' })];
    wrap(<CompaniesPage />);
    expect(await screen.findByText('W Co')).toBeInTheDocument();
    expect(screen.queryByText('H Co')).toBeNull();
    expect(screen.queryByText('Company', { selector: '.kind' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'site' })).toBeNull();
    expect(screen.queryByRole('link', { name: /website/i })).toBeNull();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Company ↑', 'Stance', 'What they do', 'Best fit', 'Fingerprint', 'Postings', 'Board monitoring']);
    await userEvent.click(screen.getByRole('combobox', { name: 'Show' }));
    await userEvent.click(await screen.findByRole('option', { name: /^Ruled out/ }));
    expect(screen.queryByText('W Co')).toBeNull();
    expect(screen.getByText('P Co')).toBeInTheDocument();
});

test('Companies: extra columns start hidden; picked, Glassdoor shows and sorts', async () => {
    companies = [company({ name: 'A Co', key: 'a', culture: 'Glassdoor 3.1 out of 5 from 40 reviews' }), company({ name: 'B Co', key: 'b', culture: 'Glassdoor 4.4/5 overall' }), company({ name: 'C Co', key: 'c' })];
    wrap(<CompaniesPage />);
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('strong')?.textContent);
    expect(await screen.findByText('C Co')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Glassdoor' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Columns/ }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Glassdoor' }));
    expect(screen.getByText('4.4')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Glassdoor' }));
    expect(names()).toEqual(['B Co', 'A Co', 'C Co']);
    localStorage.removeItem('cols-companies');
});

test('Companies: filters on a minimum Glassdoor rating and on notes', async () => {
    companies = [company({ name: 'A Co', key: 'a', culture: 'Glassdoor 3.1 out of 5' }), company({ name: 'B Co', key: 'b', culture: 'Glassdoor 4.4/5 overall', notes: [{ at: '2026-11-01', text: 'liked' }] }), company({ name: 'C Co', key: 'c' })];
    wrap(<CompaniesPage />);
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('strong')?.textContent);
    expect(await screen.findByText('C Co')).toBeInTheDocument();
    await addFilter('Notes');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Notes' }));
    await userEvent.click(await screen.findByRole('option', { name: 'No notes' }));
    expect(names()).toEqual(['A Co', 'C Co']);
    await addFilter('Glassdoor');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Minimum Glassdoor rating' }));
    await userEvent.click(await screen.findByRole('option', { name: '3+' }));
    expect(names()).toEqual(['A Co']);
});

test('Companies: Postings filter tells a relevant job now from one in the past and none ever', async () => {
    companies = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => company({ name: `${key.toUpperCase()} Co`, key,
        ...(key === 'e' && { jobs: { pe: { state: 'skipped', role: 'x', leadKey: 'ke', at: '' } } }),
        ...(key === 'f' && { jobs: { old: { state: 'saved', role: 'x', leadKey: 'kf', at: '' } } }), // saved, posting row no longer stored
        ...(key === 'g' && { jobs: { never: { state: 'skipped', role: 'x', leadKey: 'kg', at: '' } } }) })); // skipped without ever being a lead
    postings = [lead({ id: 'pa', companyKey: 'a', leadKey: 'ka' }), lead({ id: 'pb', companyKey: 'b', leadKey: 'kb', modelSays: 'pass', wasLead: false }), lead({ id: 'pc', companyKey: 'c', leadKey: 'kc', posted: 'no' }),
        lead({ id: 'pd', companyKey: 'd', leadKey: 'kd', modelSays: 'pass', wasLead: true }), lead({ id: 'pe', companyKey: 'e', leadKey: 'ke' })];
    wrap(<CompaniesPage />);
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('strong')?.textContent);
    expect(await screen.findByText('D Co')).toBeInTheDocument();
    await addFilter('Postings');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Postings' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Current' }));
    expect(names()).toEqual(['A Co']);
    expect(screen.getAllByRole('row')[1].querySelector('[data-label="Postings"]')).toHaveTextContent('1');
    await userEvent.click(screen.getByRole('combobox', { name: 'Postings' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Past only' }));
    expect(names()).toEqual(['C Co', 'D Co', 'E Co', 'F Co']);
    await userEvent.click(screen.getByRole('combobox', { name: 'Postings' }));
    await userEvent.click(await screen.findByRole('option', { name: 'None' }));
    expect(names()).toEqual(['B Co', 'G Co']);
});

test('Companies: sorts by a number column and filters on a minimum fingerprint', async () => {
    companies = [company({ name: 'A Co', key: 'a', fingerprint: '2/5' }), company({ name: 'B Co', key: 'b', fingerprint: '4/5' }), company({ name: 'C Co', key: 'c' })];
    postings = [lead({ id: 'pa', companyKey: 'a', fit: 3 }), lead({ id: 'pb', companyKey: 'b', fit: 5 })];
    wrap(<CompaniesPage />);
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('strong')?.textContent);
    expect(await screen.findByText('C Co')).toBeInTheDocument();
    expect(names()).toEqual(['A Co', 'B Co', 'C Co']);
    await userEvent.click(screen.getByRole('button', { name: 'Best fit' }));
    expect(names()).toEqual(['B Co', 'A Co', 'C Co']);
    await userEvent.click(screen.getByRole('button', { name: 'Fingerprint' }));
    expect(names()).toEqual(['B Co', 'A Co', 'C Co']);
    await addFilter('Fingerprint');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Minimum fingerprint' }));
    await userEvent.click(await screen.findByRole('option', { name: '3+' }));
    expect(names()).toEqual(['B Co']);
});

test('Companies and Jobs: search, size and ownership filter on the company facts', async () => {
    companies = [company({ name: 'A Co', key: 'a', size: '20 people', funding: 'Bootstrapped', domain: 'CNC software', vertical: 'Digital fabrication and CNC (CAD/CAM)' }), company({ name: 'B Co', key: 'b', size: '500 employees', funding: '', vertical: 'Renamed one' })];
    postings = [lead({ id: 'pa', companyKey: 'a', role: 'Staff Engineer' }), lead({ id: 'pb', companyKey: 'b', leadKey: 'kb', role: 'Platform Engineer' })];
    const view = wrap(<CompaniesPage />);
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('strong')?.textContent);
    expect(await screen.findByText('B Co')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox'), 'cnc');
    expect(names()).toEqual(['A Co']);
    await userEvent.clear(screen.getByRole('searchbox'));
    await addFilter('Ownership');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Ownership' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Unknown' }));
    expect(names()).toEqual(['B Co']);
    await userEvent.click(screen.getByRole('combobox', { name: 'Ownership' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Any' }));
    await addFilter('Vertical');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Vertical' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Digital fabrication and CNC' }));
    expect(names()).toEqual(['A Co']);
    await userEvent.click(screen.getByRole('combobox', { name: 'Vertical' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Unknown' }));
    expect(names()).toEqual(['B Co']);
    view.unmount();
    wrap(<JobsPage />);
    expect(await screen.findByText('Staff Engineer')).toBeInTheDocument();
    await addFilter('Size');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Size' }));
    await userEvent.click(await screen.findByRole('option', { name: '200–1,000' }));
    expect(screen.queryByText('Staff Engineer')).toBeNull();
    expect(screen.getByText('Platform Engineer')).toBeInTheDocument();
});

test('Unread: first visit marks existing jobs read, a job added later is unread until opened, on every device', async () => {
    seenNew = [];
    companies = [company()];
    postings = [lead({ firstRun: '2026-11-18-tracked-142633' })];
    const view = wrap(<NewPage />);
    await waitFor(() => expect(document.querySelector('.queue li')).not.toBeNull());
    expect(document.querySelector('.queue li.unread')).toBeNull();
    view.unmount();
    postings = [...postings.map((p) => ({ ...p, fit: 4 })), lead({ id: 'p2', leadKey: 'k2', role: 'Fresh Role', firstRun: '2026-11-19-tracked-100000', fit: 4 })];
    wrap(<NewPage />);
    const fresh = await row(/Fresh Role/);
    expect(fresh).toHaveClass('unread');
    // The fit bucket's head counts its unread rows beside the total.
    const head = () => within(screen.getByRole('region', { name: 'Good fit' })).getByRole('button', { name: /^Good fit/ });
    expect(head()).toHaveTextContent('2 (1)');
    expect(screen.getByRole('tab', { name: /Leads/ })).toHaveTextContent('Leads2 (1)');
    await userEvent.click(within(fresh).getByRole('button', { name: /Fresh Role/ }));
    await waitFor(() => expect(fresh).not.toHaveClass('unread'));
    expect(head()).toHaveTextContent(/2$/);
    expect(screen.getByRole('tab', { name: /Leads/ })).toHaveTextContent(/Leads2$/);
    expect(reads).toEqual([['p1'], ['p2']]);
    // Another device (a fresh page load) reads the same marks.
    wrap(<NewPage />);
    await waitFor(() => expect(document.querySelectorAll('.queue li.unread')).toHaveLength(0));
});

test('Unread only hides read leads; a lead opened under it stays until the page is left', async () => {
    seenNew = [];
    companies = [company()];
    postings = [lead({ role: 'Old Role', firstRun: '2026-11-18-tracked-142633' })];
    const first = wrap(<NewPage />);
    await row(/Old Role/);
    first.unmount();
    postings = [...postings, lead({ id: 'p2', leadKey: 'k2', role: 'Fresh Role' }), lead({ id: 'p3', leadKey: 'k3', role: 'Other Fresh' })];
    const view = wrap(<NewPage />);
    await row(/Fresh Role/);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Unread only' }));
    const list = () => screen.getByRole('region', { name: 'Waiting for you' });
    expect(within(list()).queryByText('Old Role')).toBeNull();
    expect(screen.getByRole('tab', { name: /Leads/ })).toHaveTextContent(/Leads3 \(2\)$/); // the total stays, unread beside it
    await userEvent.click(within(await row(/Fresh Role/)).getByRole('button', { name: /Fresh Role/ }));
    await waitFor(() => expect(reads.at(-1)).toEqual(['p2']));
    expect(within(list()).getByText('Fresh Role')).toBeInTheDocument(); // still listed while here
    view.unmount();
    wrap(<NewPage />);
    await row(/Other Fresh/);
    expect(list().querySelectorAll('.queue li')).toHaveLength(1); // remembered on; Fresh Role is read now
    localStorage.removeItem('new-unread-only');
});

test('an Updated row says what the search changed and why', async () => {
    companies = [company({ name: 'Saved Co', key: 'saved', jobs: { s1: { state: 'saved', role: 'Saved Role', leadKey: 'sk', at: '' } } })];
    postings = [posting({ id: 's1', companyKey: 'saved', leadKey: 'sk', role: 'Saved Role', fit: 3, update: { run: '2026-12-17-tracked-134255', what: ['fit 5→3'], why: 'Tiny seed-stage team. Against: Not titled senior.' } })];
    wrap(<NewPage />);
    await openTab(/^Updated/);
    const r = await row(/Saved Role/);
    expect(r).toHaveTextContent('Saved · fit 5→3');
    expect(r).toHaveTextContent('Tiny seed-stage team. Against: Not titled senior.');
});

test('Unread only shows on Leads and nowhere else', async () => {
    fixture();
    wrap(<NewPage />);
    await openTab(/^Leads/);
    expect(screen.getByRole('checkbox', { name: 'Unread only' })).toBeInTheDocument();
    for (const tab of [/^Taken down/, /^Not reviewed/]) {
        await openTab(tab);
        expect(screen.queryByRole('checkbox', { name: 'Unread only' })).toBeNull();
    }
});

test('while a tracked run is active the Judge roles button gives way to a status line', async () => {
    fixture();
    activeRuns = [{ id: 1, workflow: 'search.yml', title: 'search tracked (judge all board roles, 4 more batches after this)', status: 'in_progress' }];
    wrap(<NewPage />);
    await openTab(/^Not reviewed/);
    expect(await screen.findByRole('button', { name: 'Judging all in batches… (4 more after this)' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Judge roles…' })).toBeNull();
});

test('the first judge-all batch, and a part, read their status from the title', async () => {
    fixture();
    activeRuns = [{ id: 1, workflow: 'search.yml', title: 'search tracked (judge all board roles)', status: 'in_progress' }];
    const view = wrap(<NewPage />);
    await openTab(/^Not reviewed/);
    expect(await screen.findByRole('button', { name: 'Judging all in batches…' })).toBeDisabled();
    view.unmount();
    activeRuns = [{ id: 1, workflow: 'search.yml', title: 'search tracked (judge all board roles, part 2/3, 1 more batches after this)', status: 'in_progress' }];
    wrap(<NewPage />);
    await openTab(/^Not reviewed/);
    expect(await screen.findByRole('button', { name: 'Judging all in batches… (1 more after this)' })).toBeDisabled();
});

test('Judge roles: a count posts sweepRoles, All also asks for the chain', async () => {
    fixture();
    wrap(<NewPage />);
    await openTab(/^Not reviewed/);
    await userEvent.click(await screen.findByRole('button', { name: 'Judge roles…' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ type: 'run', workflow: 'tracked', sweepRoles: 10 }));
    await userEvent.click(await screen.findByRole('button', { name: 'Judge roles…' }));
    await userEvent.click(await screen.findByRole('combobox', { name: /How many/ }));
    await userEvent.click(await screen.findByRole('option', { name: /^All/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ type: 'run', workflow: 'tracked', sweepRoles: 10, chain: true }));
});

test('New leads sort into open fit buckets across runs, low fit before not scored', async () => {
    companies = [company({ name: 'Acme', key: 'acme' })];
    const run1 = '2026-11-20-tracked-100000';
    const run2 = '2026-11-19-vertical-110000';
    postings = [
        lead({ id: 'a', companyKey: 'acme', leadKey: 'a', role: 'Strong Role', fit: 5, lastRun: run1, firstRun: run1 }),
        lead({ id: 'b', companyKey: 'acme', leadKey: 'b', role: 'Maybe Role', fit: 3, lastRun: run1, firstRun: run1 }),
        lead({ id: 'c', companyKey: 'acme', leadKey: 'c', role: 'Low Role', fit: 1, lastRun: run2, firstRun: run2 }),
        lead({ id: 'd', companyKey: 'acme', leadKey: 'd', role: 'Old Role', lastRun: run2, firstRun: run2 }),
    ];
    wrap(<NewPage />);
    await screen.findByRole('region', { name: 'Strong fit' });
    const buckets = ['Strong fit', 'Maybe', 'Low fit', 'Not scored'];
    buckets.forEach((name, i) => expect(within(screen.getByRole('region', { name })).getByText(['Strong Role', 'Maybe Role', 'Low Role', 'Old Role'][i])).toBeInTheDocument());
    expect(screen.queryByRole('group', { name: 'Run' })).toBeNull();
    expect(screen.queryByRole('button', { name: /untouched/ })).toBeNull();
    // A bucket folds, stays folded on the next visit, and its rows leave the pick order.
    fireEvent.click(within(screen.getByRole('region', { name: 'Maybe' })).getByRole('button', { name: /^Maybe(?! Role)/ }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Maybe' })).queryByText('Maybe Role')).toBeNull());
    expect(JSON.parse(localStorage.getItem('new-closed-fit') ?? '[]')).toEqual(['Maybe']);
    cleanup();
    wrap(<NewPage />);
    await screen.findByRole('region', { name: 'Strong fit' });
    expect(within(screen.getByRole('region', { name: 'Maybe' })).queryByText('Maybe Role')).toBeNull();
    localStorage.removeItem('new-closed-fit');
});

test('a lead row reads title, company, pay, what the company does, then its size', async () => {
    companies = [company({ domain: 'Payroll software', size: '200' })];
    postings = [lead({ role: 'Lead Role', pay: '$180k - $200k' }), lead({ id: 'p2', leadKey: 'k2', role: 'Quiet Role', pay: '' })];
    wrap(<NewPage />);
    const li = await row(/Lead Role/);
    expect([...li.querySelectorAll('.q-role, .q-co, .q-pay, .saved-line')].map((e) => e.textContent)).toEqual(['Lead Role', companies[0].name, '$180k - $200k', 'Payroll software', '~200 ppl']);
    expect((await row(/Quiet Role/)).querySelector('.q-pay')).toHaveClass('none');
});

test('Skip in its dialog is a plain button; Save is the violet one', async () => {
    fixture();
    wrap(<NewPage />, '/new?item=lead:lead:l1');
    const detail = await screen.findByRole('article', { name: 'Lead Role job' });
    await userEvent.click(within(detail).getByRole('button', { name: 'Skip this role' }));
    expect(await screen.findByRole('button', { name: 'Skip job' })).not.toHaveClass('primary');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(detail).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Save job' })).toHaveClass('primary');
});

test('a reason chip skips with that reason; the Why box takes your own words', async () => {
    fixture();
    wrap(<NewPage />, '/new?item=lead:lead:l1');
    const detail = await screen.findByRole('article', { name: 'Lead Role job' });
    const job = { company: 'Lead Co', postingId: 'l1', leadKey: 'lk', role: 'Lead Role', url: 'https://lead.example/1' };
    await userEvent.click(within(detail).getByRole('button', { name: 'Skip this role' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Skip Lead Role' })).getByRole('button', { name: 'Not remote' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'skipJob', ...job, reason: 'Not remote' }]));
    await userEvent.click(within(detail).getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save Lead Role' });
    await userEvent.type(within(dialog).getByLabelText('Why? (optional)'), 'Love the team');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save job' }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ type: 'saveJob', ...job, reason: 'Love the team' }));
});

test('a former lead the models now pass on shows why, with a link to the run that said so', async () => {
    companies = [company({ name: 'Pass Co', key: 'pass' })];
    postings = [posting({ id: 'n1', companyKey: 'pass', leadKey: 'nk', role: 'GIS Role', wasLead: true, modelSays: 'pass', lastRun: '2026-12-18-tracked-100519' })];
    passReasons = { n1: 'Main work is GIS, off the stack.' };
    wrap(<NewPage />, '/new?item=lead:pass:n1');
    const detail = await screen.findByRole('article', { name: 'GIS Role job' });
    expect(await within(detail).findByText('Main work is GIS, off the stack.', { exact: false })).toBeInTheDocument();
    expect(within(detail).getByRole('link', { name: 'See the run' })).toHaveAttribute('href', '/runs/2026-12-18-tracked-100519');
});

test('tune proposals show on New with the edit and why; Apply sends applyTune', async () => {
    tune = [
        { id: 'tune:T:1', file: 'instructions.md', find: 'Skip on-site roles.', replace: 'Skip on-site and hybrid roles.', why: 'You skipped 3 hybrid roles.', at: 'T', status: 'open' },
        { id: 'tune:T:2', file: 'instructions.md', find: 'x', replace: 'y', why: 'Old.', at: 'T', status: 'dismissed' },
    ];
    companies = [];
    postings = [];
    wrap(<NewPage />);
    const box = await screen.findByLabelText('Search rule changes');
    expect(within(box).getByText('Skip on-site and hybrid roles.')).toBeInTheDocument();
    expect(within(box).queryByText('Old.')).toBeNull();
    await userEvent.click(within(box).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'applyTune', id: 'tune:T:1' }]));
});

test('Passed companies: a suggested rule-out asks Rule out or Keep, and Keep sends keepCompany', async () => {
    companies = [company({ name: 'Defense Co', key: 'defense', stance: '', ruleOutSuggested: { by: 'claude', reason: 'Builds weapons targeting.' } })];
    postings = [];
    wrap(<PassedPage />, '/passed?show=companies');
    expect(await screen.findByText('Builds weapons targeting.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'keepCompany', company: 'Defense Co' }]));
    await userEvent.click(screen.getByRole('button', { name: 'Rule out' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ type: 'setStance', company: 'Defense Co', stance: 'Ruled out', ruleOutAsked: true }));
});

test('Passed lists jobs dropped from Saved with a Save button', async () => {
    companies = [company({ name: 'Drop Co', key: 'drop', jobs: { 'key:d1': { state: 'skipped', role: 'Drop Role', url: 'https://drop.example/1', leadKey: 'dlk', at: '2026-11-20', fromSaved: '2026-11-22', reasons: [{ state: 'skipped', reason: 'Too big', at: '2026-11-22' }] } } })];
    postings = [];
    wrap(<PassedPage />, '/passed');
    await userEvent.click(await screen.findByRole('button', { name: 'Dropped from Saved (1)' }));
    const row = (await screen.findByText('Drop Role')).closest('tr')!;
    expect(within(row).getByText('Too big')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark all read' })).toBeNull();
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save job' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'saveJob', company: 'Drop Co', postingId: 'key:d1', leadKey: 'dlk', role: 'Drop Role', url: 'https://drop.example/1' }]));
});

test('Dropped from Saved shows only the reason of the skip that dropped it', async () => {
    companies = [company({ name: 'Drop Co', key: 'drop', jobs: { 'key:d1': { state: 'skipped', role: 'Drop Role', leadKey: 'dlk', at: '2026-11-22', fromSaved: '2026-11-22', reasons: [
        { state: 'saved', reason: 'Great team', at: '2026-11-10' },
        { state: 'skipped', reason: 'Old skip', at: '2026-11-15' },
        { state: 'skipped', reason: 'Too big', at: '2026-11-22' },
    ] } } })];
    postings = [];
    wrap(<PassedPage />, '/passed?show=dropped');
    const row = (await screen.findByText('Drop Role')).closest('tr')!;
    expect(within(row).getByText('Too big')).toBeInTheDocument();
    expect(within(row).queryByText(/Great team|Old skip/)).toBeNull();
});

test('Jobs: headers sort by pay, fit, fingerprint, status and added, blanks last', async () => {
    companies = [
        company({ name: 'A Co', key: 'a', fingerprint: '5/5 solid' }),
        company({ name: 'B Co', key: 'b', fingerprint: '', jobs: { pb: { state: 'saved', role: 'B Role', leadKey: 'kb', at: '' } } }),
        company({ name: 'C Co', key: 'c', fingerprint: '3/5' }),
    ];
    postings = [
        lead({ id: 'pa', companyKey: 'a', leadKey: 'ka', role: 'A Role', pay: '$200k', fit: 2, firstRun: '2026-11-01' }),
        lead({ id: 'pb', companyKey: 'b', leadKey: 'kb', role: 'B Role', pay: '$300k', fit: 5, firstRun: '2026-11-03' }),
        lead({ id: 'pc', companyKey: 'c', leadKey: 'kc', role: 'C Role', pay: '', fit: undefined, firstRun: '2026-11-02' }),
    ];
    wrap(<JobsPage />);
    await screen.findByText('A Role');
    const order = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('strong')!.textContent);
    expect(order()).toEqual(['B Role', 'A Role', 'C Role']);
    expect(screen.getByRole('columnheader', { name: 'Pay ↓' })).toHaveAttribute('aria-sort', 'descending');
    await userEvent.click(screen.getByRole('button', { name: 'Fit' }));
    expect(order()).toEqual(['B Role', 'A Role', 'C Role']);
    await userEvent.click(screen.getByRole('button', { name: 'Fingerprint' }));
    expect(order()).toEqual(['A Role', 'C Role', 'B Role']);
    await userEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(order()[0]).toBe('B Role');
    await userEvent.click(screen.getByRole('button', { name: 'Added' }));
    expect(order()).toEqual(['B Role', 'C Role', 'A Role']);
    await userEvent.click(screen.getByRole('button', { name: 'Added ↓' })); // a second click flips it
    expect(order()).toEqual(['A Role', 'C Role', 'B Role']);
    expect(screen.getByRole('columnheader', { name: 'Added ↑' })).toHaveAttribute('aria-sort', 'ascending');
    await userEvent.click(screen.getByRole('button', { name: 'Fit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Fit ↓' })); // flipped, a blank still sorts last
    expect(order()).toEqual(['A Role', 'B Role', 'C Role']);
    await userEvent.click(screen.getByRole('button', { name: 'Job' }));
    expect(order()).toEqual(['A Role', 'B Role', 'C Role']);
    expect(screen.getByRole('columnheader', { name: 'Job ↑' })).toBeInTheDocument();
});

test('Jobs and Companies: the column picker hides a column and remembers it', async () => {
    companies = [company({ name: 'A Co', key: 'a' })];
    postings = [lead({ id: 'pa', companyKey: 'a', leadKey: 'ka', role: 'A Role' })];
    const view = wrap(<JobsPage />);
    await screen.findByText('A Role');
    await userEvent.click(screen.getByRole('button', { name: /Columns/ }));
    expect(screen.queryByRole('checkbox', { name: 'Job' })).toBeNull(); // the link column always shows
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Fit' }));
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Job', 'Pay ↓', 'Fingerprint', 'Status', 'Added']);
    view.unmount();
    wrap(<JobsPage />);
    await screen.findByText('A Role');
    expect(screen.queryByRole('columnheader', { name: 'Fit' })).toBeNull();
    localStorage.removeItem('cols-jobs');
});

test('Jobs: each cell carries its column name, for the phone card rows', async () => {
    companies = [company({ name: 'A Co', key: 'a' })];
    postings = [lead({ id: 'pa', companyKey: 'a', leadKey: 'ka', role: 'A Role' })];
    wrap(<JobsPage />);
    const row = (await screen.findByText('A Role')).closest('tr')!;
    expect([...row.querySelectorAll('td')].map((td) => td.dataset.label)).toEqual(['Job', 'Pay', 'Fit', 'Fingerprint', 'Status', 'Added']);
});

test('Jobs: pay under the floor is amber', async () => {
    companies = [company({ name: 'Low Co', key: 'low' })];
    postings = [lead({ id: 'l', companyKey: 'low', role: 'Low Role', pay: '$140K - $165K' })];
    wrap(<JobsPage />);
    expect(await screen.findByText('$140K - $165K')).toHaveClass('low');
});

test('Passed jobs: role link, Posting, the company under it, amber pay under the floor, no Kind pill', async () => {
    companies = [company({ name: 'Pass Co', key: 'pass', stance: '' })];
    postings = [posting({ id: 'pp', companyKey: 'pass', role: 'Passed Role', modelSays: 'pass', wasLead: false, pay: '$140K - $165K', url: 'https://pass.example/j' })];
    wrap(<PassedPage />, '/passed');
    const cell = (await screen.findByText('Passed Role')).closest('td')!;
    expect(within(cell).getByRole('link', { name: 'Passed Role' })).toHaveAttribute('href', '/jobs/pp');
    expect(within(cell).getByRole('link', { name: /Posting/ })).toHaveAttribute('href', 'https://pass.example/j');
    expect(within(cell.querySelector('.co') as HTMLElement).getByRole('link', { name: 'Pass Co' })).toHaveAttribute('href', '/companies/pass');
    expect(cell.querySelector('.kind')).toBeNull();
    expect(screen.getByText('$140K - $165K')).toHaveClass('low');
});

test('Passed shows the reason from /api/pass-reasons and fetches no report', async () => {
    companies = [company({ name: 'Pass Co', key: 'pass', stance: '' })];
    postings = [
        posting({ id: 'pp', companyKey: 'pass', role: 'Passed Role', modelSays: 'pass', wasLead: false, lastRun: '2026-11-10-daily', runs: ['2026-11-10-daily'] }),
        posting({ id: 'pq', companyKey: 'pass', leadKey: 'other', role: 'Other Role', modelSays: 'pass', wasLead: false }),
    ];
    passReasons = { pp: 'Pay is far under the floor.' };
    wrap(<PassedPage />, '/passed');
    expect(await screen.findByText('Pay is far under the floor.')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(1);
    expect(requested.filter((u) => u.includes('runs/'))).toEqual([]);
});

test('New lists Flagged first with the latest note', async () => {
    companies = [
        company({ name: 'Lead Co', key: 'lead' }),
        company({ name: 'Flag Co', key: 'flag', jobFlags: { p1: { at: '2026-11-20', role: 'Flag Role', leadKey: 'fk' } }, jobNotes: { p1: [{ at: '2026-11-19', text: 'first' }, { at: '2026-11-20', text: 'latest' }] } }),
    ];
    postings = [lead({ id: 'l1', companyKey: 'lead', leadKey: 'lk', role: 'Lead Role' }), lead({ id: 'p1', companyKey: 'flag', leadKey: 'fk', role: 'Flag Role' })];
    wrap(<NewPage />);
    expect((await queueTabs())[0]).toBe('Flagged1');
    const li = await row(/Flag Co/);
    expect(within(li).getByText('latest')).toBeInTheDocument();
    expect(within(li).queryByText('first')).toBeNull();
    expect(within(li).getByText('Flag Role')).toBeInTheDocument();
});

test('New: a job flag with no posting row can still be unflagged', async () => {
    companies = [company({ name: 'Flag Co', key: 'flag', jobFlags: { p9: { at: '2026-11-20', role: 'Gone Role', leadKey: 'gk' } } })];
    postings = [];
    wrap(<NewPage />);
    await screen.findByText(/no longer listed/);
    await userEvent.click(await screen.findByRole('button', { name: /Flagged ⚑/ }));
    await waitFor(() => expect(posts).toEqual([{ type: 'setFlag', company: 'Flag Co', postingId: 'p9', role: 'Gone Role', leadKey: 'gk', on: false }]));
});

test('Re-check asks first, then dispatches saved or all', async () => {
    savedFixture();
    wrap(<NewPage />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Re-check…' }))[0]);
    expect(await screen.findByText(/your 2 saved, applying and flagged jobs/)).toBeInTheDocument();
    expect(posts.some((b) => b.workflow === 'rescore')).toBe(false);
    await userEvent.click(await screen.findByRole('button', { name: 'Re-check saved (2)' }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ type: 'run', workflow: 'rescore' }));
    await userEvent.click((await screen.findAllByRole('button', { name: 'Re-check…' }))[0]);
    await userEvent.click(await screen.findByRole('button', { name: /^Re-check all \(\d+\)$/ }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ type: 'run', workflow: 'rescore', scope: 'wide' }));
});

test('Re-check button is disabled while a rescore runs', async () => {
    savedFixture();
    activeRuns = [{ id: 2, workflow: 'rescore.yml', title: 'rescore', status: 'in_progress' }];
    wrap(<NewPage />);
    for (const b of await screen.findAllByRole('button', { name: 'Re-checking…' })) expect(b).toBeDisabled();
});

test('New lists Applying after Flagged with the kit status', async () => {
    companies = [
        company({ name: 'Flag Co', key: 'flag', jobFlags: { f1: { at: '2026-11-20', role: 'Flag Role', leadKey: 'fk' } } }),
        company({ name: 'Apply Co', key: 'apply', jobs: { a1: { state: 'applying', role: 'Apply Role', leadKey: 'ak', at: '2026-11-22' } } }),
    ];
    postings = [lead({ id: 'f1', companyKey: 'flag', leadKey: 'fk', role: 'Flag Role' }), lead({ id: 'a1', companyKey: 'apply', leadKey: 'ak', role: 'Apply Role' })];
    wrap(<NewPage />);
    expect((await queueTabs()).slice(0, 2)).toEqual(['Flagged1', 'Applying1']);
    await openTab(/^Applying/);
    const li = await row(/Apply Co/);
    expect(within(li).getByText('Apply Role')).toBeInTheDocument();
    expect(await within(li).findByText('No kit yet')).toBeInTheDocument();
});


test('Passed highlights borderline roles without reversing an owner skip', async () => {
    companies = [company({ key: 'x', jobs: { skipped: { state: 'skipped', role: 'Skipped job', leadKey: 'skip', at: '2026-12-01' } } })];
    postings = [
        posting({ id: 'maybe', role: 'Maybe role', modelSays: 'pass', fit: 2, verdicts: { claude: 'Near misses' } }),
        posting({ id: 'no', role: 'Hard failure', leadKey: 'no', modelSays: 'pass', fit: 1, verdicts: { claude: 'Skip' } }),
        posting({ id: 'skipped', role: 'Skipped job', leadKey: 'skip', modelSays: 'pass', fit: 4, verdicts: { claude: 'Near misses' } }),
    ];
    wrap(<PassedPage />, '/passed?show=review');
    expect(await screen.findByText('Maybe role')).toBeInTheDocument();
    expect(screen.queryByText('Hard failure')).not.toBeInTheDocument();
    expect(screen.queryByText('Skipped job')).not.toBeInTheDocument();
    expect(posts).toEqual([]);
});

// Five leads at five companies; a POST answers with the rows it wrote, as the server does.
const five = (twin = false) => {
    const names = ['Aa', 'Bb', 'Cc', 'Dd', 'Ee'];
    companies = names.map((n) => company({ name: `${n} Co`, key: n.toLowerCase() }));
    postings = names.map((n) => lead({ id: `p-${n}`, companyKey: n.toLowerCase(), leadKey: n, role: `${n} Role`, url: `https://x.example/${n}` }));
    if (twin) postings.push(lead({ id: 'p-Cc2', companyKey: 'cc', leadKey: 'Cc', role: 'Cc Role', url: 'https://x.example/Cc2' }));
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        const body = init?.method === 'POST' ? JSON.parse(String(init.body)) : null;
        if (!['skipJob', 'undoJob'].includes(body?.type)) return base(url, init);
        posts.push(body);
        companies = companies.map((c) => c.name !== body.company ? c : { ...c, jobs: body.type === 'undoJob' ? {} : { [body.postingId]: { state: 'skipped', role: body.role, leadKey: body.leadKey, at: '' } } });
        const record = companies.find((c) => c.name === body.company)!;
        return new Response(JSON.stringify({ ok: true, written: [{ table: 'companies', id: record.key, record }] }));
    }));
};
const picked = () => document.querySelector('.split-list [aria-current="true"]')?.textContent ?? '';
const skipPicked = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Skip this role' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Not remote' }));
};

test('New: after a skip the next lead is picked and focused, not the first', async () => {
    five();
    wrap(<NewPage />, '/new?item=lead:cc:p-Cc');
    await screen.findByRole('article', { name: 'Cc Role job' });
    await skipPicked();
    await waitFor(() => expect(picked()).toMatch(/Dd Role/));
    await new Promise((r) => setTimeout(r, 100)); // later renders must not move it
    expect(picked()).toMatch(/Dd Role/);
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Dd Role'));
});

test('New: skipping the last lead picks the one before it', async () => {
    five();
    wrap(<NewPage />, '/new?item=lead:ee:p-Ee');
    await screen.findByRole('article', { name: 'Ee Role job' });
    await skipPicked();
    await waitFor(() => expect(picked()).toMatch(/Dd Role/));
});

test('New: a skip that takes a second posting with it says so', async () => {
    five(true);
    wrap(<NewPage />, '/new?item=lead:cc:p-Cc');
    await screen.findByRole('article', { name: 'Cc Role job' });
    await skipPicked();
    expect(await screen.findByText('Skipped Cc Role at Cc Co (2 postings).')).toBeInTheDocument();
    await waitFor(() => expect(picked()).toMatch(/Dd Role/));
});

test('New: Undo on the skip toast brings the lead back and picks it', async () => {
    five();
    wrap(<NewPage />, '/new?item=lead:cc:p-Cc');
    await screen.findByRole('article', { name: 'Cc Role job' });
    await skipPicked();
    await waitFor(() => expect(picked()).toMatch(/Dd Role/));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ type: 'undoJob', company: 'Cc Co', postingId: 'p-Cc', state: 'skipped' }));
    await waitFor(() => expect(picked()).toMatch(/Cc Role/));
    expect(await screen.findByText('Undone. Cc Role is back.')).toBeInTheDocument();
});

test('New: J and K move the pick, S, V and A open the pane\'s dialogs, and typing is left alone', async () => {
    five();
    wrap(<NewPage />);
    await screen.findByRole('article', { name: 'Aa Role job' });
    await userEvent.keyboard('j');
    await waitFor(() => expect(picked()).toMatch(/Bb Role/));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(picked()).toMatch(/Cc Role/));
    await userEvent.keyboard('k');
    await waitFor(() => expect(picked()).toMatch(/Bb Role/));
    expect(document.querySelectorAll('.queue li > :is(a, button)[tabindex="0"]')).toHaveLength(1);
    await userEvent.keyboard('s');
    const skip = await screen.findByRole('dialog', { name: 'Skip Bb Role' });
    await userEvent.type(within(skip).getByLabelText('Why? (optional)'), 'jks');
    expect(within(skip).getByLabelText('Why? (optional)')).toHaveValue('jks');
    expect(picked()).toMatch(/Bb Role/);
    fireEvent.click(within(skip).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Skip Bb Role' })).toBeNull());
    await userEvent.keyboard('v');
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Save Bb Role' })).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save Bb Role' })).toBeNull());
    await userEvent.keyboard('a');
    expect(await screen.findByRole('dialog', { name: 'Apply' })).toBeInTheDocument();
});

test('New: Enter on the picked row moves focus to the pane', async () => {
    five();
    wrap(<NewPage />);
    const el = await screen.findByRole('button', { name: /Aa Role/ });
    el.focus();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toHaveClass('split-detail');
});

test('Passed draws 100 jobs at a time, and Mark all read still covers every one', async () => {
    companies = [company({ name: 'Pass Co', key: 'pass', stance: '' })];
    postings = Array.from({ length: 230 }, (_, i) => posting({ id: `p${i}`, companyKey: 'pass', leadKey: `k${i}`, role: `Role ${i}`, modelSays: 'pass', wasLead: false }));
    wrap(<PassedPage />, '/passed');
    const rows = () => document.querySelectorAll('tbody tr').length;
    await screen.findByText('100 of 230');
    expect(rows()).toBe(100);
    await userEvent.click(screen.getByRole('button', { name: 'Show 100 more' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show 30 more' }));
    expect(rows()).toBe(230);
    expect(screen.queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Jobs \(/ }));
    expect(rows()).toBe(100);
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(await screen.findByText('Mark all 230 as read, including the ones not shown?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect((posts[0] as { read: { jobs: unknown[] }[] }).read[0].jobs).toHaveLength(230);
});

test('Passed companies draw 100 at a time too', async () => {
    companies = Array.from({ length: 130 }, (_, i) => company({ name: `Co ${i}`, key: `c${i}`, stance: '', verdict: 'Skip' }));
    postings = [];
    wrap(<PassedPage />, '/passed?show=companies');
    await screen.findByText('100 of 130');
    await userEvent.click(screen.getByRole('button', { name: 'Show 30 more' }));
    expect(document.querySelectorAll('tbody tr')).toHaveLength(130);
});
