import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Company, Posting } from '../model';
import { apiAnswer, company, lines, posting } from '../test-fixtures';
import { ToastProvider } from '../toast';
import { ActivityPage } from './ActivityPage';
import { ApplicationsPage } from './ApplicationsPage';
import { CompanyPanel } from './CompanyPage';
import { JobPage, JobPanel } from './JobPage';
import { KitPage, KitsPage, splitNotes } from './Kits';
import { SourcesTable } from './SourcesTable';
import { StatusBar } from './StatusBar';

let companies: Company[] = [];
let postings: Posting[] = [];
let report: unknown = { leads: [] };
let history = '';
let guardPosts = false;
const posts: Record<string, unknown>[] = [];
const path = (url: string) => decodeURIComponent(url.split('path=')[1] ?? '');
let registry: unknown = null;
let kitQuestions: { question: string; kind?: string; options?: unknown; followUps?: unknown }[] = [];
let supplement: unknown[] = [];
let activity: unknown[] = [];
let intake: unknown = { runs: [] };
let status: { workflow: string; title: string; status: string; startedAt: string; url: string }[] = [];
beforeEach(() => {
    acmeFiles = files('draft-1.md', 'resume.docx');
    acmeRow.startedAt = undefined;
    posts.length = 0;
    companies = [];
    postings = [];
    report = { leads: [] };
    history = '';
    guardPosts = false;
    status = [];
    intake = { runs: [] };
    activity = [];
    registry = null;
    kitQuestions = [];
    supplement = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
            const body = JSON.parse(String(init.body));
            posts.push(body);
            if (guardPosts && !body.confirmed && !body.ruleOutAsked) return new Response(JSON.stringify({ error: 'Rule out X Corp?', needsConfirm: true }), { status: 409 });
            return new Response('{"ok":true}');
        }
        if (url === '/api/intake') return new Response(JSON.stringify(intake));
        if (url.startsWith('/api/history')) return new Response(history);
        if (url.startsWith('/api/thread')) return new Response('{"messages":[]}');
        if (path(url).endsWith('report.json')) return new Response(JSON.stringify(typeof report === 'function' ? report(path(url)) : report));
        if (url === '/api/followup?id=x-staff-engineer-a1') return new Response(JSON.stringify({ text: 'Subject: Checking in\n\nHi Dana, still keen.' }));
        if (url.startsWith('/api/followup')) return new Response('{"text":null}');
        if (url === '/api/kits') return new Response(JSON.stringify([gammaRow, acmeRow]));
        if (url === '/api/kit?key=acme-staff') return new Response(JSON.stringify({ kit: { ...acmeRow, state: { open: [{ issue: 'Title', drafter: 'a', reviewer: 'b' }], questions: kitQuestions } }, files: acmeFiles }));
        if (url.startsWith('/api/kit?')) return new Response('{"error":"No such kit."}', { status: 404 });
        return apiAnswer(url, { companies, postings, supplement, activity, status, files: { 'profile.json': { payFloor: 170000, currency: 'USD' }, ...(registry ? { 'models.json': registry } : {}) } });
    }));
});
afterEach(() => vi.unstubAllGlobals());

const gammaRow = { key: 'gamma-principal', company: 'Gamma', role: 'Principal', startedAt: '2026-11-10T12:00:00Z', updatedAt: '2026-11-25T12:00:00Z' };
const acmeRow = { key: 'acme-staff', company: 'Acme', role: 'Staff Engineer', url: 'https://acme.example/j', postingId: 'pa1', pieces: 'resume', drafter: 'claude', startedAt: undefined as string | undefined, updatedAt: '2026-11-21T12:00:00Z' };
const at = '2026-11-21T12:00:00Z';
const files = (...names: string[]) => names.map((name) => ({ name, at }));
let acmeFiles = files('draft-1.md', 'resume.docx');

let client: QueryClient;
const wrap = (ui: React.ReactNode, at = '/') => render(
    <QueryClientProvider client={(client = new QueryClient({ defaultOptions: { queries: { retry: false } } }))}>
        <ToastProvider><MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter></ToastProvider>
    </QueryClientProvider>,
);

test('the bare company view (job pane Company tab) shows company notes', () => {
    wrap(<CompanyPanel bare company={company({ notes: [{ at: '2026-11-20', text: 'ask about equity' }] })} />);
    expect(screen.getByText('ask about equity')).toBeInTheDocument();
});

test('the header: crumb, plain name, facts line with checked date, domain, Website link and + note', () => {
    const { unmount } = wrap(<CompanyPanel company={company()} />);
    expect(screen.queryByRole('link', { name: /Website/ })).toBeNull();
    unmount();
    wrap(<CompanyPanel company={company({ website: 'https://x.example', size: '200 (unverified)', funding: 'Series B', lastChecked: '2026-11-20', domain: 'Payroll software' })} />);
    expect(screen.getByRole('link', { name: '‹ Companies' })).toHaveAttribute('href', '/companies');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^X Corp$/);
    expect(screen.queryByRole('link', { name: 'X Corp' })).toBeNull();
    expect(screen.getByLabelText('Company facts')).toHaveTextContent(/Size200.*FundingSeries B.*Checked2026-11-20.*What they doPayroll software/);
    // No jobs: one line, no Jobs heading.
    expect(screen.getByText('No current jobs.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Jobs/ })).toBeNull();
    expect(within(screen.getByLabelText('Company facts')).getByText(/^200$/)).toHaveTextContent(/^200$/);
    expect(screen.getByText('Payroll software')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Website/ })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('button', { name: '+ note' })).toBeInTheDocument();
});

test('the stance is one menu: Watching ▾ lists the four stances with the current one checked, Dormant sends setStance', async () => {
    wrap(<CompanyPanel company={company({ stance: 'Watching' })} />);
    for (const name of ['Watch', 'Dormant', 'Review later']) expect(screen.queryByRole('button', { name })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Watching ▾' }));
    const stances = await screen.findAllByRole('menuitemradio');
    expect(stances.map((m) => m.textContent?.replace('✓', ''))).toEqual(['Watching', 'Dormant', 'Review later']);
    expect(stances.map((m) => m.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(screen.getByRole('menuitem', { name: 'Rule out' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitemradio', { name: /Dormant/ }));
    await waitFor(() => expect(posts).toEqual([{ type: 'setStance', company: 'X Corp', stance: 'Dormant' }]));
});

test('with no stance the menu reads No stance; Rule out asks first', async () => {
    guardPosts = true;
    wrap(<CompanyPanel company={company({ stance: '' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'No stance ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rule out' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rule out X Corp' });
    expect(posts).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rule out company' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'setStance', company: 'X Corp', stance: 'Ruled out', ruleOutAsked: true }]));
});

const fillRegistry = {
    models: [{ id: 'claude', label: 'Claude', runner: 'claude' }, { id: 'codex', label: 'Codex', runner: 'codex' }, { id: 'qwen', label: 'Qwen', runner: 'opencode' }, { id: 'off', label: 'Off', runner: 'opencode', enabled: false }],
    defaults: { search: { searchers: ['claude', 'codex'], reviewer: null }, ask: { model: 'both' }, fill: { model: 'qwen' } },
};

const startFill = async () => {
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
};

test('Actions lists Ask a question…; Start posts ask with the default model', async () => {
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Ask a question…' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Question'), 'Why?');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ask' }));
    await screen.findByText(/Asked /);
    expect(posts).toEqual([{ type: 'ask', company: 'X Corp', model: 'both', question: 'Why?' }]);
});

test('Actions lists Look up company facts; Start posts fillFacts for the default Claude', async () => {
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Look up company facts…' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('combobox', { name: 'Who looks up facts' })).toHaveTextContent('Claude');
    await startFill();
    await waitFor(() => expect(posts).toEqual([{ type: 'fillFacts', company: 'X Corp' }]));
});

test.each(['Fill in company facts', 'Look up culture', 'Look up stability'])('the inline %s button opens the fill dialog', async (name) => {
    wrap(<CompanyPanel company={company({ culture: '', stability: '', size: '' })} />);
    expect(screen.queryByRole('combobox', { name: 'Who looks up facts' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('combobox', { name: 'Who looks up facts' })).toBeInTheDocument();
    expect(posts).toEqual([]);
});

test('a missing age puts Fill in company facts on the facts line', async () => {
    wrap(<CompanyPanel company={company({ size: '50', founded: '' })} />);
    await userEvent.click(within(screen.getByLabelText('Company facts')).getByRole('button', { name: 'Fill in company facts' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
});

// fill.yml runs claude when no model is sent, so only a pick other than claude is sent.
test('the fill dialog starts on defaults.fill and sends it', async () => {
    registry = fillRegistry;
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Fill in company facts' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Who looks up facts' })).toHaveTextContent('Qwen'));
    await startFill();
    await waitFor(() => expect(posts).toEqual([{ type: 'fillFacts', company: 'X Corp', model: 'qwen' }]));
});

test('picking Claude for fill sends no model', async () => {
    registry = fillRegistry;
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Fill in company facts' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Who looks up facts' })).toHaveTextContent('Qwen'));
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Who looks up facts' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Claude' }));
    await startFill();
    await waitFor(() => expect(posts).toEqual([{ type: 'fillFacts', company: 'X Corp' }]));
});

test('picking another fill model sends it; disabled models are not offered', async () => {
    registry = fillRegistry;
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Fill in company facts' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Who looks up facts' })).toHaveTextContent('Qwen'));
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Who looks up facts' }));
    expect(screen.queryByRole('option', { name: 'Off' })).toBeNull();
    await userEvent.click(await screen.findByRole('option', { name: 'Codex' }));
    await startFill();
    await waitFor(() => expect(posts).toEqual([{ type: 'fillFacts', company: 'X Corp', model: 'codex' }]));
});

test('a disabled fill default falls back to Claude', async () => {
    registry = { ...fillRegistry, defaults: { ...fillRegistry.defaults, fill: { model: 'off' } } };
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Fill in company facts' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Who looks up facts' })).toHaveTextContent('Claude'));
    await startFill();
    await waitFor(() => expect(posts).toEqual([{ type: 'fillFacts', company: 'X Corp' }]));
});

test('Company facts with no value are hidden', () => {
    wrap(<CompanyPanel company={company({ recheckTrigger: '', reason: '' })} />);
    expect(screen.queryByText('Next check')).toBeNull();
    expect(screen.queryByText('Why')).toBeNull();
});

test('Company facts with a value are shown', () => {
    wrap(<CompanyPanel company={company({ recheckTrigger: 'Hiring freeze ends' })} />);
    expect(screen.getByText('Next check')).toBeInTheDocument();
});

const openMenuItem = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name }));
};

test('Add job by link needs a role and a link, then sends addJob', async () => {
    wrap(<CompanyPanel company={company()} />);
    expect(screen.queryByRole('button', { name: /Add job by link|Mark applied/ })).toBeNull();
    await openMenuItem('Add job by link…');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Role is required.');
    expect(posts).toEqual([]);
    await userEvent.type(screen.getByLabelText('Role'), 'Staff Engineer');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Link to the posting is required.');
    await userEvent.type(screen.getByLabelText('Link to the posting'), 'https://x.example/j');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([{ type: 'addJob', company: 'X Corp', role: 'Staff Engineer', url: 'https://x.example/j' }]);
});

test('Mark applied on a company page asks for a role, sends an applicationId and no postingId', async () => {
    wrap(<CompanyPanel company={company()} />);
    await openMenuItem('Mark applied…');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([]);
    await userEvent.type(screen.getByLabelText('Role'), 'Lead');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([{ type: 'markApplied', applicationId: expect.stringMatching(/^[0-9a-f-]{36}$/), company: 'X Corp', role: 'Lead' }]);
});

test('Company: an application matched by leadKey marks its job row Applied and its card links the job and sets the stage', async () => {
    postings = [posting()];
    wrap(<CompanyPanel company={company({ applications: [{ id: 'a1', leadKey: 'k', role: 'Staff Engineer', appliedOn: '2026-10-12', approx: true, outcome: 'applied' }] })} />);
    const card = await screen.findByRole('region', { name: 'Applications' });
    expect(await within(card).findByRole('link', { name: 'Staff Engineer' })).toHaveAttribute('href', '/jobs/p1');
    expect(screen.getByText(/· Applied$/)).toBeInTheDocument();
    expect(within(card).getByRole('heading', { name: 'Applications1' })).toBeInTheDocument();
    expect(within(card).getByText('Applied', { selector: '.tag' })).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('combobox', { name: 'Stage for Staff Engineer' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Screening' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'setStage', company: 'X Corp', applicationId: 'a1', stage: 'screening' }]));
});

test('Company: a closed application shows its outcome as a tag beside the role, red when rejected', () => {
    wrap(<CompanyPanel company={company({ applications: [{ id: 'a1', role: 'Lead', appliedOn: '2026-10-12', outcome: 'rejected', outcomeOn: '2026-11-01' }] })} />);
    const card = screen.getByRole('region', { name: 'Applications' });
    expect(within(card).getByText('Rejected', { selector: '.tag' })).toHaveClass('tag-bad');
    expect(within(card).getByText('2026-11-01')).toBeInTheDocument();
});

test('the company page lists jobs with no posting yet, and merges events, sightings and history newest first', async () => {
    history = `${JSON.stringify({ companyKey: 'x', heading: '2026-11-10 culture sweep', text: 'Culture notes' })}\n`;
    postings = [posting({ firstRun: '2026-11-12-daily', lastRun: '2026-11-14-daily' })];
    const c = company({ jobs: { j9: { state: 'saved', role: 'Added Role', leadKey: 'zz', at: '2026-11-13' } }, events: [{ date: '2026-11-13', text: 'Saved Added Role' }] });
    wrap(<CompanyPanel company={c} />);
    expect(screen.getByRole('link', { name: 'Added Role' })).toHaveAttribute('href', '/jobs/j9');
    await screen.findByText('Culture notes');
    const items = within(screen.getByRole('heading', { name: /Timeline/ }).closest('.fold')!).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
        'Last seen: Staff Engineer2026-11-14',
        'Saved Added Role2026-11-13',
        'First seen: Staff Engineer2026-11-12',
        'Culture notes2026-11-10',
    ]);
});

test('a gone posting shows the banner and Mark seen sends the new markSeen shape', async () => {
    wrap(<JobPanel company={company()} posting={posting({ posted: 'no', goneAt: '2026-11-15' })} />);
    expect(screen.getByText('This posting was taken down.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark seen' }));
    expect(posts).toEqual([{ type: 'markSeen', seen: [{ company: 'X Corp', postingId: 'p1', leadKey: 'k', goneAt: '2026-11-15' }] }]);
});

test('Mark applied sends an applicationId and the job postingId, leadKey, role and url', async () => {
    wrap(<JobPanel company={company()} posting={posting()} />);
    expect(screen.queryByText('This posting was taken down.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark applied' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark applied' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(screen.queryByRole('dialog', { name: /Mark applied/ })).toBeNull();
    expect(posts).toEqual([{ type: 'markApplied', applicationId: expect.any(String), company: 'X Corp', postingId: 'p1', leadKey: 'k', role: 'Staff Engineer', url: 'https://x.example/1' }]);
});

test('the job Actions menu lists Review, Mark applied, kit, Rule out last; two quick Mark applied clicks post once', async () => {
    wrap(<JobPanel company={company()} posting={posting()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    const names = (await screen.findAllByRole('menuitem')).map((m) => m.textContent);
    expect(names).toEqual(['Review…', 'Mark applied', 'Edit posting link…', 'Make application kit…', 'Rule out company…']);
    await userEvent.dblClick(screen.getByRole('menuitem', { name: 'Mark applied' }));
    await waitFor(() => expect(posts).toHaveLength(1));
});

test('Edit posting link… in the job Actions menu sends setPostingUrl', async () => {
    wrap(<JobPanel company={company()} posting={posting()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit posting link…' }));
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText('Link to the posting');
    await userEvent.clear(field);
    await userEvent.type(field, 'https://x.example/2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'setPostingUrl', company: 'X Corp', postingId: 'p1', url: 'https://x.example/2' }]));
});

test('a feed copy of a job already applied to says so on the job page: outcome, dates, no Watching and no Apply', () => {
    const app = { id: 'a1', postingId: 'ashby:1', leadKey: 'x::foundingstaffengineer', role: 'Founding Staff Engineer', appliedOn: '2026-10-23', outcome: 'no response' as const, outcomeOn: '2026-12-21' };
    wrap(<JobPanel company={company({ applications: [app] })} posting={posting({ id: 'jobicy:1', leadKey: 'x::staffengineerteam', feed: 'Jobicy' })} />);
    expect(screen.getByText('No response 2026-12-21')).toBeInTheDocument();
    expect(screen.getByText('Applied 2026-10-23')).toBeInTheDocument();
    expect(screen.queryByText('Watching', { selector: '.head-who .tag' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
});

test('the job header: company block, links row, + note, no Kind pills', () => {
    wrap(<JobPanel company={company({ size: '200 employees (unverified)', funding: 'Series B', domain: 'Payroll software', website: 'https://x.example', careersUrl: 'https://x.example/careers' })} posting={posting({ pay: '$180k-$210k' })} />);
    expect(screen.getByText('200 employees')).toHaveClass('unverified');
    expect(screen.getByText('Series B')).toBeInTheDocument();
    expect(screen.getByText('Payroll software')).toBeInTheDocument();
    for (const n of [/Posting/, /Website/, /Careers/]) expect(screen.getByRole('link', { name: n })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ note' })).toBeInTheDocument();
    expect(screen.getByText('$180–210k')).toBeInTheDocument();
});

test('header facts keep run-on unverified text whole; Fingerprint unscored on the company pane', () => {
    const { unmount } = wrap(<JobPanel company={company({ size: 'Nearly 800; engineering count unverified' })} posting={posting({})} />);
    expect(screen.getByText('Nearly 800; engineering count unverified')).toHaveClass('unverified');
    unmount();
    wrap(<CompanyPanel company={company({ fingerprint: 'Unscored — thin evidence' })} />);
    expect(screen.getByLabelText('Company facts')).toHaveTextContent('Fingerprintunscored');
});

test('Job pane shows the company in reading order', () => {
    const { unmount } = wrap(<JobPanel company={company({ fingerprint: '4/5 — calm pace, long tenure', culture: 'Remote-first', domain: 'Payroll software', size: '200', founded: '2009', funding: 'Series B' })} posting={posting({})} />);
    const labels = [...screen.getByLabelText('Company', { selector: 'dl' }).querySelectorAll('dt')].map((d) => d.textContent);
    expect(labels).toEqual(['Fingerprint', 'Culture', 'What they do', 'Size']);
    expect(screen.getByLabelText('Company', { selector: 'dl' })).toHaveTextContent(/calm pace.*Remote-first.*Payroll software.*200.*Series B/);
    unmount();
    wrap(<JobPanel company={company({ fingerprint: '4/5', size: '200' })} posting={posting({})} />);
    expect([...screen.getByLabelText('Company', { selector: 'dl' }).querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Fingerprint', 'Size']);
});

test('Save and Skip this role send saveJob and skipJob; there is no old Watch company button', async () => {
    wrap(<JobPanel company={company()} posting={posting()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save job' }));
    await userEvent.click(screen.getByRole('button', { name: 'Skip this role' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Skip job' }));
    const job = { company: 'X Corp', postingId: 'p1', leadKey: 'k', role: 'Staff Engineer', url: 'https://x.example/1' };
    await waitFor(() => expect(posts).toEqual([{ type: 'saveJob', ...job }, { type: 'skipJob', ...job }]));
    expect(screen.queryByRole('button', { name: 'Watch company' })).toBeNull();
});

test('the job page says so when the report has no write-up for the job, and shows it when it does', async () => {
    companies = [company()];
    postings = [posting()];
    const at = (ui: React.ReactNode) => <Routes><Route path="/jobs/:id" element={ui} /></Routes>;
    const { unmount } = wrap(at(<JobPage />), '/jobs/p1');
    expect(await screen.findByText('Loading the write-up…')).toBeInTheDocument();
    expect(await screen.findByText('No write-up saved for this job.')).toBeInTheDocument();
    unmount();
    report = { leads: [{ key: 'k', company: 'X Corp', role: 'Staff Engineer', foundBy: 'both', claude: { verdict: 'Lead', note: 'Claude likes it' }, codex: null, questions: ['Is on-call paid?'] }] };
    wrap(at(<JobPage />), '/jobs/p1');
    expect(await screen.findByText('Claude likes it')).toBeInTheDocument();
    expect(screen.getByText('Is on-call paid?')).toBeInTheDocument();
});

test('a passed job shows its write-up from the report\'s near misses', async () => {
    companies = [company()];
    postings = [posting()];
    report = { leads: [], nearMisses: [{ key: 'k', company: 'X Corp', role: 'Staff Engineer', overview: 'The [team page](https://x.example/team) says so.', foundBy: 'both', opinions: { claude: { verdict: 'Skip', note: 'No real posting' } } }] };
    wrap(<Routes><Route path="/jobs/:id" element={<JobPage />} /></Routes>, '/jobs/p1');
    expect(await screen.findByText('No real posting')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /team page/ })).toHaveAttribute('href', 'https://x.example/team');
});

test('the job page says Unreviewed only for a find nobody reviewed', async () => {
    companies = [company()];
    postings = [posting()];
    const at = (ui: React.ReactNode) => <Routes><Route path="/jobs/:id" element={ui} /></Routes>;
    const lead = { key: 'k', company: 'X Corp', role: 'Staff Engineer', foundBy: 'claude', claude: { verdict: 'Lead', note: 'Claude likes it' }, codex: null };
    report = { leads: [{ ...lead, reviewed: false }] };
    const { unmount } = wrap(at(<JobPage />), '/jobs/p1');
    expect(await screen.findByText('Unreviewed.')).toBeInTheDocument();
    unmount();
    report = { leads: [lead] };
    wrap(at(<JobPage />), '/jobs/p1');
    await screen.findByText('Claude likes it');
    expect(screen.queryByText('Unreviewed.')).toBeNull();
});

test('a job entry with no posting still has a page', async () => {
    companies = [company({ jobs: { j9: { state: 'saved', role: 'Added Role', leadKey: 'zz', at: '' } } })];
    wrap(<Routes><Route path="/jobs/:id" element={<JobPage />} /></Routes>, '/jobs/j9');
    expect(await screen.findByText('Waiting for the next posting check.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark applied' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts).toEqual([{ type: 'markApplied', applicationId: expect.any(String), company: 'X Corp', postingId: 'j9', leadKey: 'zz', role: 'Added Role' }]);
});

// YYYY-MM-DD for `days` days before the browser's today.
const daysBefore = (days: number) => { const d = new Date(); d.setDate(d.getDate() - days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const appMenu = async (item: string) => {
    await userEvent.click(await screen.findByRole('button', { name: 'Actions ▾' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};

test('Applications: stages are counted in the strip; changing a stage to Offer sends setStage', async () => {
    companies = [company({ applications: [
        { id: 'a1', role: 'Staff Engineer', appliedOn: daysBefore(2), outcome: 'applied', stage: 'interviewing', stageOn: daysBefore(1) },
        { id: 'a2', role: 'Other', appliedOn: daysBefore(2), outcome: 'applied' },
    ] })];
    wrap(<ApplicationsPage />);
    const strip = await screen.findByRole('region', { name: 'Stages' });
    expect(within(strip).getByText('Interviewing').textContent).toBe('1Interviewing');
    expect(within(strip).getByText('Applied').textContent).toBe('1Applied');
    const col = screen.getByRole('region', { name: 'Waiting on them' });
    expect(within(col).getByText('Staff Engineer').closest('article')).toHaveTextContent('1d');
    await userEvent.click(within(col).getByRole('combobox', { name: 'Stage for Staff Engineer' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Offer' }));
    expect(posts).toEqual([{ type: 'setStage', company: 'X Corp', applicationId: 'a1', stage: 'offer' }]);
});

test('Applications: a future-dated stageOn shows 0d, not a negative age', async () => {
    companies = [company({ applications: [{ id: 'a1', role: 'R', appliedOn: daysBefore(2), outcome: 'applied', stage: 'screening', stageOn: daysBefore(-1) }] })];
    wrap(<ApplicationsPage />);
    expect(await screen.findByText('0d')).toBeInTheDocument();
});

test('Applications: applied 8 days ago with no next step is under Needs you, which says it once', async () => {
    companies = [company({ applications: [
        { id: 'a1', role: 'Old', appliedOn: daysBefore(8), outcome: 'applied' },
        { id: 'a2', role: 'New', appliedOn: daysBefore(2), outcome: 'applied', next: { text: 'Send portfolio' } },
    ] })];
    wrap(<ApplicationsPage />);
    expect(await screen.findByRole('heading', { name: /^Needs you1/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Needs you' })).getByText('Old')).toBeInTheDocument();
    expect(screen.queryByText('Follow up?')).toBeNull();
    expect(screen.getByRole('button', { name: 'Draft follow-up' })).not.toHaveClass('primary');
    expect(screen.getByText('Send portfolio')).toBeInTheDocument();
});

test('Applications: the card shows the applied date, with about for an approximate one', async () => {
    companies = [company({ applications: [
        { id: 'a1', role: 'Exact', appliedOn: '2026-11-14', outcome: 'applied' },
        { id: 'a2', role: 'Rough', appliedOn: '2026-10-03', approx: true, outcome: 'applied' },
    ] })];
    wrap(<ApplicationsPage />);
    expect((await screen.findByText('applied Nov 14')).closest('article')).toHaveTextContent('Exact');
    expect(screen.getByText('applied Nov 14')).toHaveClass('muted');
    expect(screen.getByText('applied about Oct 3').closest('article')).toHaveTextContent('Rough');
});

test('Applications: while postings are being checked, Re-check posting stays in the menu disabled as Checking…', async () => {
    status = [{ workflow: 'check-postings', title: 'check postings', status: 'in_progress', startedAt: '2026-11-17T10:00:00Z', url: 'https://github.com/x/actions/runs/2' }];
    companies = [company({ applications: [{ id: 'a1', role: 'R', appliedOn: daysBefore(2), outcome: 'applied' }] })];
    wrap(<ApplicationsPage />);
    await screen.findByRole('button', { name: 'Checking…' }); // the page button: the status has loaded
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    expect(await screen.findByRole('menuitem', { name: 'Checking…' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('menuitem', { name: 'Re-check posting' })).toBeNull();
});

test('Applications: Next step saves text and date with setNextStep', async () => {
    companies = [company({ applications: [{ id: 'a1', role: 'R', appliedOn: daysBefore(2), outcome: 'applied' }] })];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Next step' }));
    await userEvent.type(screen.getByLabelText('Next step (empty clears it)'), 'Email the recruiter');
    fireEvent.change(screen.getByLabelText('By when'), { target: { value: '2026-12-01' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([{ type: 'setNextStep', company: 'X Corp', applicationId: 'a1', text: 'Email the recruiter', on: '2026-12-01' }]);
});

test('Applications: a date with no next-step text shows a form error and sends nothing', async () => {
    companies = [company({ applications: [{ id: 'a1', role: 'R', appliedOn: daysBefore(2), outcome: 'applied' }] })];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Next step' }));
    fireEvent.change(screen.getByLabelText('By when'), { target: { value: '2026-12-01' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Write the next step for that date, or clear the date.');
    expect(posts).toEqual([]);
});

test('the job pane header has the stage control for an open application to this job; Offer sends setStage', async () => {
    const app = { id: 'a1', postingId: 'p1', role: 'Staff Engineer', appliedOn: '2026-11-10', outcome: 'applied' as const, stage: 'screening' as const };
    const { unmount } = wrap(<JobPanel company={company()} posting={posting()} />);
    expect(screen.queryByRole('combobox', { name: 'Stage for Staff Engineer' })).toBeNull();
    unmount();
    wrap(<JobPanel company={company({ applications: [app] })} posting={posting()} />);
    const stage = screen.getByRole('combobox', { name: 'Stage for Staff Engineer' });
    expect(stage).toHaveTextContent('Screening');
    expect(screen.getByRole('button', { name: 'Next step' })).toBeInTheDocument();
    await userEvent.click(stage);
    await userEvent.click(await screen.findByRole('option', { name: 'Offer' }));
    expect(posts).toEqual([{ type: 'setStage', company: 'X Corp', applicationId: 'a1', stage: 'offer' }]);
});

test('the job pane header shows the next step with its date, or Follow up? when one is due', () => {
    const app = { id: 'a1', postingId: 'p1', role: 'Staff Engineer', outcome: 'applied' as const };
    const { unmount } = wrap(<JobPanel company={company({ applications: [{ ...app, appliedOn: daysBefore(2), next: { text: 'Call the recruiter', on: daysBefore(-3) } }] })} posting={posting()} />);
    const head = document.querySelector('.job-head') as HTMLElement;
    expect(within(head).getByText('Call the recruiter')).toBeInTheDocument();
    expect(within(head).getByText(`· ${daysBefore(-3)}`)).toHaveClass('muted');
    expect(within(head).queryByText('Follow up?')).toBeNull();
    unmount();
    wrap(<JobPanel company={company({ applications: [{ ...app, appliedOn: daysBefore(8) }] })} posting={posting()} />);
    expect(within(document.querySelector('.job-head') as HTMLElement).getByText('Follow up?')).toHaveClass('low');
});

test('the job pane shows stage controls when a closed and an open application share the job', () => {
    const closed = { id: 'a0', postingId: 'p1', role: 'Staff Engineer', appliedOn: '2026-09-10', outcome: 'rejected' as const };
    const open = { id: 'a1', postingId: 'p1', role: 'Staff Engineer', appliedOn: '2026-11-10', outcome: 'applied' as const, stage: 'screening' as const };
    wrap(<JobPanel company={company({ applications: [closed, open] })} posting={posting()} />);
    expect(screen.getByRole('combobox', { name: 'Stage for Staff Engineer' })).toBeInTheDocument();
});

test('a migrated application with no recorded role or link offers Add posting link', async () => {
    companies = [company({ applications: [{ id: 'a1', role: 'Role not recorded', appliedOn: '2026-10-01', outcome: 'applied' }] })];
    wrap(<ApplicationsPage />);
    await appMenu('Add posting link…');
    await userEvent.type(await screen.findByLabelText('Link to the posting'), 'https://x.example/j');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([{ type: 'addPostingLink', company: 'X Corp', applicationId: 'a1', url: 'https://x.example/j' }]);
});

test('I passed with an empty reason sends nothing and keeps the form open; a reason sends setOutcome', async () => {
    companies = [company({ applications: [{ id: 'a1', role: 'R', appliedOn: '2026-10-01', outcome: 'applied', url: 'https://x.example/1' }] })];
    wrap(<ApplicationsPage />);
    await appMenu('I passed…');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Why did you pass?')).toBeInTheDocument();
    expect(posts).toEqual([]);
    await userEvent.type(screen.getByLabelText('Why did you pass?'), 'too much on-call');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([{ type: 'setOutcome', company: 'X Corp', applicationId: 'a1', outcome: 'passed', reason: 'too much on-call' }]);
});

test('the card menu sends setOutcome and deleteApplication; Delete confirms through the server', async () => {
    companies = [company({ applications: [{ id: 'a1', role: 'R', appliedOn: '2026-10-01', outcome: 'applied', url: 'https://x.example/1' }] })];
    wrap(<ApplicationsPage />);
    await appMenu('Rejected');
    await waitFor(() => expect(posts).toHaveLength(1));
    await appMenu('No response');
    await waitFor(() => expect(posts).toHaveLength(2));
    await appMenu('Delete');
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts).toEqual([
        { type: 'setOutcome', company: 'X Corp', applicationId: 'a1', outcome: 'rejected' },
        { type: 'setOutcome', company: 'X Corp', applicationId: 'a1', outcome: 'no response' },
        { type: 'deleteApplication', company: 'X Corp', applicationId: 'a1' },
    ]);
});

test('New kit opens a popup; a started kit closes it, shows a Starting row, and the next one opens empty', async () => {
    wrap(<Routes><Route path="/kits" element={<KitsPage />} /></Routes>, '/kits');
    await userEvent.click(await screen.findByRole('button', { name: 'New kit' }));
    const dialog = await screen.findByRole('dialog', { name: 'New application kit' });
    await userEvent.type(within(dialog).getByLabelText('Company'), 'Beta');
    await userEvent.type(within(dialog).getByLabelText('Role'), 'Lead');
    await userEvent.type(within(dialog).getByLabelText('Posting link'), 'https://b.example/j');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start kit' }));
    await waitFor(() => expect(screen.queryByLabelText('Company')).toBeNull());
    expect(posts[0]).toMatchObject({ type: 'kit', company: 'Beta', role: 'Lead', url: 'https://b.example/j', pieces: 'resume' });
    expect(posts[0]).not.toHaveProperty('postingId');
    expect(screen.getByText('Starting…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New kit' }));
    expect(await screen.findByLabelText('Company')).toHaveValue('');
});

const openKitPopup = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Make application kit…' }));
    return screen.findByRole('dialog', { name: 'Application kit: Staff Engineer' });
};

test('Make application kit on a job opens a popup that knows the job and sends its posting id, not applying', async () => {
    wrap(<JobPanel company={company()} posting={posting()} />);
    const dialog = await openKitPopup();
    expect(within(dialog).queryByLabelText('Company')).toBeNull();
    expect(within(dialog).queryByLabelText('Posting text')).toBeNull();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Cover letter/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start kit' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Application kit/ })).toBeNull());
    expect(posts).toEqual([{ type: 'kit', company: 'X Corp', role: 'Staff Engineer', url: 'https://x.example/1', postingId: 'p1', posting_text: '', pieces: 'resume,cover-letter', drafter: 'claude', note: '' }]);
});

test('a job with no link asks for the posting text up front', async () => {
    wrap(<JobPanel company={company()} posting={posting({ url: undefined })} />);
    const dialog = await openKitPopup();
    expect(within(dialog).getByLabelText(/Paste the posting/)).toBeInTheDocument();
});

test('a job that already has a kit offers Open kit in the menu instead', async () => {
    wrap(<JobPanel company={company({ name: 'Acme' })} posting={posting({ id: 'pa1' })} />);
    await screen.findByRole('link', { name: 'Open kit' });
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    expect(await screen.findByRole('menuitem', { name: 'Open kit' })).toHaveAttribute('href', '/kits/acme-staff');
    expect(screen.queryByRole('menuitem', { name: /Make application kit/ })).toBeNull();
});

test('the kit list shows created and updated dates, newest update first; Created re-sorts', async () => {
    acmeRow.startedAt = '2026-11-20T12:00:00Z';
    wrap(<Routes><Route path="/kits" element={<KitsPage />} /></Routes>, '/kits');
    const roles = async () => (await screen.findAllByRole('row')).slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);
    await screen.findByText('Nov 25');
    expect(await roles()).toEqual([expect.stringMatching(/^Principal/), expect.stringMatching(/^Staff Engineer/)]);
    const firstRow = within(screen.getAllByRole('row')[1]).getAllByRole('cell').map((c) => c.textContent);
    expect(firstRow.slice(2)).toEqual(['Nov 10', 'Nov 25']); // Created, then Updated, under their headers
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Kit', 'Status', 'Created', 'Updated ↓']);
    expect(screen.queryByLabelText('Company')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Created' }));
    expect(await roles()).toEqual([expect.stringMatching(/^Staff Engineer/), expect.stringMatching(/^Principal/)]);
});

test('a ruled-out company\'s kit hides behind Show not pursuing', async () => {
    companies = [company({ name: 'Acme', stance: 'Ruled out' })];
    wrap(<Routes><Route path="/kits" element={<KitsPage />} /></Routes>, '/kits');
    await userEvent.click(await screen.findByRole('button', { name: 'Show 1 not pursuing' }));
    expect(screen.getByText('Not pursuing')).toBeInTheDocument();
});

test('a ruled-out company\'s kit page says Not pursuing and offers no Pursue again or Skip job', async () => {
    companies = [company({ name: 'Acme', stance: 'Ruled out' })];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    expect(await screen.findByText('Not pursuing')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pursue again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip job' })).toBeNull();
});

test('the kit page shows new questions when its review ends, even with another run still going', async () => {
    const run = (title: string) => ({ workflow: 'x', title, status: 'in_progress', startedAt: '2026-11-17T10:00:00Z', url: 'https://x/1' });
    status = [run('review Acme | Staff Engineer'), run('search daily')];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await waitFor(() => expect(client.getQueryData(['status'])).toHaveLength(2));
    status = [run('search daily')];
    kitQuestions = [{ question: 'Led a migration?' }];
    await client.invalidateQueries({ queryKey: ['status'] });
    expect(await screen.findByLabelText('Your answer to: Led a migration?')).toBeInTheDocument();
});

test('Ctrl-Enter in a question answer saves it', async () => {
    kitQuestions = [{ question: 'Led a migration?' }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await userEvent.type(await screen.findByLabelText('Your answer to: Led a migration?'), 'Yes, 2024{Control>}{Enter}{/Control}');
    await waitFor(() => expect(posts[0]).toMatchObject({ type: 'addSupplement', text: 'Yes, 2024', question: 'Led a migration?', kit: 'acme-staff' }));
});

test('a yes-no question saves with one click', async () => {
    kitQuestions = [{ question: 'Used Kafka?', kind: 'yes-no' }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    expect(screen.queryByLabelText('Your answer to: Used Kafka?')).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'No' }));
    await waitFor(() => expect(posts[0]).toMatchObject({ type: 'addSupplement', text: 'No', question: 'Used Kafka?', kit: 'acme-staff' }));
});

test('a pick question offers its options, and Other… opens the text box', async () => {
    kitQuestions = [{ question: 'How often on call?', kind: 'pick', options: ['Weekly', 'Monthly', 7] }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const group = await screen.findByRole('group', { name: 'Answers to: How often on call?' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Weekly', 'Monthly', 'Other…', 'Skip']);
    await userEvent.click(within(group).getByRole('button', { name: 'Other…' }));
    await userEvent.type(screen.getByLabelText('Your answer to: How often on call?'), 'Never{Control>}{Enter}{/Control}');
    await waitFor(() => expect(posts[0]).toMatchObject({ type: 'addSupplement', text: 'Never', question: 'How often on call?' }));
});

test('a text question hints how much to write; a pick with one option falls back to text', async () => {
    kitQuestions = [{ question: 'A Go project?', kind: 'example' }, { question: 'Remote?', kind: 'pick', options: ['Yes'] }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    expect(await screen.findByLabelText('Your answer to: A Go project?')).toHaveAttribute('placeholder', 'One short example: what you did, where, the result');
    expect(screen.getByLabelText('Your answer to: Remote?')).toBeInTheDocument();
});

const openQuestions = () => wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');

test('a follow-up opens after the answer it belongs to, and is saved with it', async () => {
    kitQuestions = [{ question: 'Used Kafka?', kind: 'yes-no', followUps: { Yes: 'Where?', No: 'Anything close?' } }];
    openQuestions();
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    expect(posts).toHaveLength(0);
    expect(screen.getByLabelText('Your answer to: Where?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    await userEvent.type(screen.getByLabelText('Your answer to: Anything close?'), 'RabbitMQ{Control>}{Enter}{/Control}');
    await waitFor(() => expect(posts[0]).toMatchObject({ text: 'No. Anything close? RabbitMQ', question: 'Used Kafka?' }));
});

test('a follow-up can be left empty, and an answer without one still saves with one click', async () => {
    kitQuestions = [{ question: 'Used Kafka?', kind: 'yes-no', followUps: { Yes: 'Where?' } }];
    openQuestions();
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    await waitFor(() => expect(posts[0]).toMatchObject({ text: 'Yes' }));
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    await waitFor(() => expect(posts[1]).toMatchObject({ text: 'No' }));
});

test('pick-several saves every pick with Other… and the follow-up; None clears the rest', async () => {
    kitQuestions = [{ question: 'Used which?', kind: 'pick-several', options: ['Svelte', 'Temporal', 'Mapbox'], followUps: { any: 'Where?' } }];
    openQuestions();
    const save = await screen.findByRole('button', { name: 'Save answer' });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Svelte' }));
    await userEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(screen.getByRole('button', { name: 'Svelte' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Svelte' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mapbox' }));
    expect(screen.getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.type(screen.getByLabelText('Your answer to: Where?'), 'At Initech');
    await userEvent.click(save);
    await waitFor(() => expect(posts[0]).toMatchObject({ text: 'Svelte, Mapbox. Where? At Initech' }));
});

test("splitNotes reads a writer's follow-ups and keeps a slash inside an option", () => {
    expect(splitNotes('Question (pick-several: CI/CD / Docker): Which? [any: Where?] [CI/CD: Which tool?]').questions)
        .toEqual([{ question: 'Which?', kind: 'pick-several', options: ['CI/CD', 'Docker'], followUps: { any: 'Where?', 'CI/CD': 'Which tool?' } }]);
});

test('Skip on a question saves it as skipped', async () => {
    kitQuestions = [{ question: 'Led a migration?' }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(posts[0]).toMatchObject({ type: 'addSupplement', question: 'Led a migration?', kit: 'acme-staff', skip: true }));
});

test('the kit page links its job and shows the job overview', async () => {
    postings = [posting({ id: 'pa1', leadKey: 'acme::staff', lastRun: '2026-11-20-daily-0100' })];
    report = { leads: [{ key: 'acme::staff', company: 'Acme', role: 'Staff Engineer', foundBy: 'claude', overview: 'Build the billing platform.' }] };
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    expect(await screen.findByRole('link', { name: 'Open job' })).toHaveAttribute('href', '/jobs/pa1');
    await userEvent.click(await screen.findByRole('button', { name: 'About the job' }));
    expect(screen.getByText('Build the billing platform.')).toBeInTheDocument();
});

// Opens a kit action, by its button's name or within one piece's row.
const openKit = async (button: string, row?: string) => {
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const scope = row ? within(await screen.findByRole('group', { name: row })) : screen;
    await userEvent.click(await scope.findByRole('button', { name: button }));
    return screen.findByRole('dialog');
};

test('the kit page has a row per piece with its own buttons, and no Actions menu', async () => {
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const resume = within(await screen.findByRole('group', { name: 'Resume' }));
    expect(await resume.findByText(/^Draft 1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rewrite resume…' })).toBeInTheDocument();
    expect(resume.getByRole('link', { name: 'Download' })).toBeInTheDocument();
    const letter = within(screen.getByRole('group', { name: 'Cover letter' }));
    expect(letter.getByText('None yet')).toBeInTheDocument();
    expect(letter.getByRole('button', { name: 'Write…' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cover letter only…' })).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Form answers' })).getByRole('button', { name: 'Write…' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions ▾' })).toBeNull();
});

test('a kit with a cover letter can rewrite the letter alone and posts the piece', async () => {
    acmeFiles = files('draft-1.md', 'cover-letter-2.md', 'cover-letter.docx');
    const dialog = await openKit('Cover letter only…');
    expect(within(dialog).getByText('Rewrite the cover letter from feedback')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await screen.findByText(/A new cover letter/);
    expect(posts).toEqual([{ type: 'kitRevise', company: 'Acme', role: 'Staff Engineer', reviser: 'claude', note: '', piece: 'cover-letter' }]);
});

test('each piece row shows when its newest version was saved', async () => {
    acmeFiles = files('draft-1.md', 'cover-letter-2.md', 'answers-1.md');
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    expect(await within(await screen.findByRole('group', { name: 'Cover letter' })).findByText(/^Version 2, saved /)).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Form answers' })).getByText(/^Version 1, saved /)).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Resume' })).getByText(/^Draft 1, saved /)).toBeInTheDocument();
});

test('kit activity lists versions and reviews newest first, with times from the kit response', async () => {
    acmeFiles = [['draft-1.md', '2026-11-20'], ['draft-2.md', '2026-11-23'], ['cover-letter-1.md', '2026-11-21'], ['resume.docx', '2026-11-23']].map(([name, d]) => ({ name, at: `${d}T12:00:00Z` }));
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => (String(url) === '/api/kit?key=acme-staff'
        ? new Response(JSON.stringify({ kit: { ...acmeRow, state: { reviews: [{ model: 'codex', at: '2026-11-22T12:00:00Z' }] } }, files: acmeFiles }))
        : base(url, init)));
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const summary = await screen.findByText('Activity (4)');
    await userEvent.click(summary);
    const items = () => within(summary.closest<HTMLElement>('.kit-log')!).getAllByRole('listitem');
    expect(items().map((li) => li.textContent!.slice(li.querySelector('.meta')!.textContent!.length).trim())).toEqual([
        'Resume rewritten, version 2', 'Feedback from Codex', 'Cover letter, first draft', 'Resume, first draft',
    ]);
});

test.each([['2026-11-24T12:00:00Z', true], ['2026-11-22T12:00:00Z', false]])('kit page shows Ready to send only when the ready review is newer than every draft (readyAt %s)', async (readyAt, shown) => {
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
        const u = String(url);
        const at = '2026-11-23T12:00:00Z';
        if (u === '/api/kit?key=acme-staff') return new Response(JSON.stringify({ kit: { ...acmeRow, state: { readyAt } }, files: [{ name: 'draft-1.md', at }, { name: 'draft-2.md', at }] }));
        return base(url, init);
    });
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await screen.findByText(/^Draft 2, saved /);
    expect(screen.queryByText('Ready to send') !== null).toBe(shown);
});

test('asking from the kit page sends the job and the kit', async () => {
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await userEvent.click(await within(await screen.findByRole('region', { name: 'Ask about this job' })).findByRole('button', { name: 'Ask about this job' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Ask about the Staff Engineer job')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Question'), 'Is this good enough?');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ type: 'ask', company: 'Acme', question: 'Is this good enough?', postingId: 'pa1', kit: 'acme-staff' });
});

test('the writer notes at the top of the newest draft show on the kit page, not older ones', async () => {
    acmeFiles = files('draft-1.md', 'draft-2.md');
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
        const u = String(url);
        if (u === '/api/kit-file?key=acme-staff&name=draft-1.md') return new Response('<!-- Notes: old -->\n# Name');
        if (u === '/api/kit-file?key=acme-staff&name=draft-2.md') return new Response('<!-- Notes: Led with the editor.\nAsk them about FEM. -->\n<!-- Kept the summary. -->\n# Name');
        return base(url, init);
    });
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const notes = await screen.findByRole('region', { name: 'Notes from the writer' });
    await userEvent.click(within(notes).getByRole('button', { name: 'Notes from the writer' }));
    expect(notes.textContent).toContain('Led with the editor.');
    expect(notes.textContent).toContain('Kept the summary.');
    expect(notes.textContent).not.toContain('old');
});

test("the writer's questions move from the notes to the questions card", async () => {
    acmeFiles = files('draft-1.md');
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
        if (String(url) === '/api/kit-file?key=acme-staff&name=draft-1.md') return new Response('<!-- Notes: Changed: led with the editor.\nQuestion: did you author Figma files?\nQuestion for you: is it remote? -->\n# Name');
        return base(url, init);
    });
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const qs = await screen.findByRole('region', { name: 'Questions for you' });
    expect(within(qs).getByText('did you author Figma files?')).toBeInTheDocument();
    expect(within(qs).getByText('is it remote?')).toBeInTheDocument();
    const notes = screen.getByRole('region', { name: 'Notes from the writer' });
    await userEvent.click(within(notes).getByRole('button', { name: 'Notes from the writer' }));
    expect(notes.textContent).toContain('led with the editor.');
    expect(notes.textContent).not.toContain('Figma');
});

test("a writer's question can say how to answer it; an old one that reads yes-no gets Yes and No", async () => {
    acmeFiles = files('draft-1.md');
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
        if (String(url) === '/api/kit-file?key=acme-staff&name=draft-1.md') return new Response('<!-- Notes: Question (pick: Daily / Weekly): how often did you deploy?\nQuestion (example): a Figma file you made?\nQuestion: Did you lead the move? -->\n# Name');
        return base(url, init);
    });
    kitQuestions = [{ question: 'Is Go or Rust better for you?' }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const pick = await screen.findByRole('group', { name: 'Answers to: how often did you deploy?' });
    expect(within(pick).getAllByRole('button').map((b) => b.textContent)).toEqual(['Daily', 'Weekly', 'Other…', 'Skip']);
    expect(screen.getByLabelText('Your answer to: a Figma file you made?')).toHaveAttribute('placeholder', 'One short example: what you did, where, the result');
    expect(screen.getByRole('group', { name: 'Answers to: Did you lead the move?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Your answer to: Is Go or Rust better for you?')).toBeInTheDocument();
});

test('Mark applied is a button that posts the old body', async () => {
    companies = [company({ name: 'Acme' })];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark applied' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts).toEqual([{ type: 'markApplied', applicationId: expect.any(String), company: 'Acme', role: 'Staff Engineer', url: 'https://acme.example/j', postingId: 'pa1' }]);
});

test('a kit with an application has no Mark applied button', async () => {
    companies = [company({ name: 'Acme', applications: [{ id: 'a1', role: 'Staff Engineer', postingId: 'pa1', appliedOn: '2026-10-01', outcome: 'applied' }] })];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await screen.findByRole('button', { name: 'Get feedback + questions…' });
    expect(screen.queryByRole('button', { name: 'Mark applied' })).toBeNull();
});

test('Get feedback with the default posts both reviewers and an empty note', async () => {
    const dialog = await openKit('Get feedback + questions…');
    expect(within(dialog).getByText('Get feedback + questions')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await screen.findByText('Review started. It takes a few minutes.');
    expect(posts).toEqual([{ type: 'kitReview', company: 'Acme', role: 'Staff Engineer', reviewers: 'both', note: '' }]);
});

test('Get feedback sends the note and the chosen reviewers', async () => {
    const dialog = await openKit('Get feedback + questions…');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Who reviews' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Codex' }));
    await userEvent.type(within(dialog).getByLabelText('Note for the reviewers'), 'check keywords');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await screen.findByText('Review started. It takes a few minutes.');
    expect(posts).toEqual([{ type: 'kitReview', company: 'Acme', role: 'Staff Engineer', reviewers: 'codex', note: 'check keywords' }]);
});

test('Rewrite both shows once there is a resume and a cover letter, and sends one note for each', async () => {
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await screen.findByRole('group', { name: 'Resume' });
    expect(screen.queryByRole('button', { name: 'Rewrite both…' })).not.toBeInTheDocument();
    cleanup();
    acmeFiles = files('draft-1.md', 'cover-letter-1.md');
    const dialog = await openKit('Rewrite both…');
    await userEvent.type(within(dialog).getByLabelText('Note for the model'), 'plainer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await screen.findByText(/Revising both\./);
    expect(posts).toEqual([{ type: 'kitReviseAll', company: 'Acme', role: 'Staff Engineer', reviser: 'claude', notes: { resume: 'plainer', 'cover-letter': 'plainer' } }]);
});

test('Rewrite resume sends the reviser and the note', async () => {
    const dialog = await openKit('Rewrite resume…');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Who rewrites' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Codex' }));
    await userEvent.type(within(dialog).getByLabelText('Note for the model'), 'plainer summary');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await screen.findByText(/Revising\./);
    expect(posts).toEqual([{ type: 'kitRevise', company: 'Acme', role: 'Staff Engineer', reviser: 'codex', note: 'plainer summary' }]);
});

test("suggested changes: the owner's yes and no go with that piece's rewrite, after the typed note", async () => {
    const changes = [{ change: 'Add .NET Core', piece: 'resume' }, { change: 'Cut the Vite bullet', piece: 'resume', blocker: true }, { change: 'Name the company', piece: 'cover-letter' }];
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => (String(url) === '/api/kit?key=acme-staff'
        ? new Response(JSON.stringify({ kit: { ...acmeRow, state: { changes, reviews: [{ model: 'codex', at: 'T1' }] } }, files: acmeFiles }))
        : base(url, init)));
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const card = within(await screen.findByRole('region', { name: 'Decide' }));
    await userEvent.click(card.getByRole('button', { name: '2 optional suggestions' }));
    await userEvent.click(within(card.getByRole('group', { name: 'Add .NET Core' })).getByRole('button', { name: 'Yes' }));
    await userEvent.click(within(card.getByRole('group', { name: 'Cut the Vite bullet' })).getByRole('button', { name: 'No' }));
    await userEvent.click(within(card.getByRole('group', { name: 'Name the company' })).getByRole('button', { name: 'Yes' }));
    expect(within(card.getByRole('group', { name: 'Add .NET Core' })).getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'true');
    expect(card.getByRole('group', { name: 'Cut the Vite bullet' }).textContent).toContain('Must fix');
    await userEvent.click(screen.getByRole('button', { name: 'Rewrite resume…' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Note for the model'), 'plainer summary');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await screen.findByText(/Revising\./);
    expect(posts).toEqual([{ type: 'kitRevise', company: 'Acme', role: 'Staff Engineer', reviser: 'claude',
        note: "plainer summary\n\nThe owner said yes to these suggested changes. Make them:\n- Add .NET Core\n\nThe owner said no to these suggested changes. Don't make them, even though a reviewer suggested them:\n- Cut the Vite bullet" }]);
    expect(JSON.parse(localStorage.getItem('kit-changes:acme-staff:T1')!)).toEqual({ 'Add .NET Core': 'yes', 'Cut the Vite bullet': 'no', 'Name the company': 'yes' });
});

test('suggested changes for a piece rewritten since the last review are hidden', async () => {
    acmeFiles = [{ name: 'draft-1.md', at: '2026-12-01T00:00:00Z' }, { name: 'draft-2.md', at: '2026-12-03T00:00:00Z' }, { name: 'cover-letter-1.md', at: '2026-12-01T00:00:00Z' }];
    const changes = [{ change: 'Add .NET Core', piece: 'resume' }, { change: 'Name the company', piece: 'cover-letter' }];
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => (String(url) === '/api/kit?key=acme-staff'
        ? new Response(JSON.stringify({ kit: { ...acmeRow, state: { changes, reviews: [{ model: 'codex', at: '2026-12-02T00:00:00Z' }] } }, files: acmeFiles }))
        : base(url, init)));
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    const card = await screen.findByRole('region', { name: 'Decide' });
    await userEvent.click(within(card).getByRole('button', { name: '1 optional suggestion' }));
    expect(card.textContent).toContain('Name the company');
    expect(card.textContent).not.toContain('.NET Core');
});

// The Acme kit with this state and these files.
const withKit = (state: object, kitFiles = acmeFiles) => {
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => (String(url) === '/api/kit?key=acme-staff'
        ? new Response(JSON.stringify({ kit: { ...acmeRow, state }, files: kitFiles }))
        : base(url, init)));
    return openQuestions();
};
const REVIEWED = { reviews: [{ model: 'codex', at: '2026-12-02T00:00:00Z' }] };
const TWO = [{ name: 'draft-1.md', at: '2026-12-01T00:00:00Z' }, { name: 'cover-letter-1.md', at: '2026-12-01T00:00:00Z' }];

test('a claim marked Take it out goes in both pieces\' rewrite, and the kit moves from deciding to rewriting', async () => {
    withKit({ ...REVIEWED, truth: ['"Led a team of 8"'] }, TWO);
    const claim = within(await screen.findByRole('group', { name: '"Led a team of 8"' }));
    expect(screen.getByText('1 to decide')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rewrite both…' })).not.toHaveClass('primary');
    await userEvent.click(claim.getByRole('button', { name: 'Take it out' }));
    expect(await screen.findByText('Ready to rewrite')).toBeInTheDocument();
    expect(posts).toEqual([]);
    const rewrite = screen.getByRole('button', { name: 'Rewrite both…' });
    expect(rewrite).toHaveClass('primary');
    await userEvent.click(rewrite);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' }));
    const note = 'The owner wants these claims taken out, wherever this piece makes them:\n- "Led a team of 8"';
    await waitFor(() => expect(posts).toEqual([expect.objectContaining({ type: 'kitReviseAll', notes: { resume: note, 'cover-letter': note } })]));
});

test('It’s true saves the claim as a fact for this kit', async () => {
    withKit({ ...REVIEWED, truth: ['"Led a team of 8"'] }, TWO);
    await userEvent.click(within(await screen.findByRole('group', { name: '"Led a team of 8"' })).getByRole('button', { name: 'It’s true' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'addSupplement', text: 'Yes, it is true.', question: 'Is this true? "Led a team of 8"', kit: 'acme-staff' }]));
});

test('a claim saved as true counts as decided; Take it out drops the fact first', async () => {
    supplement = [{ id: 'f1', text: 'Yes, it is true.', question: 'Is this true? "Led a team of 8"', kit: 'acme-staff', at: '2026-12-03T00:00:00Z', status: 'open' }];
    withKit({ ...REVIEWED, truth: ['"Led a team of 8"'] }, TWO);
    expect(await screen.findByText('Ready to rewrite')).toBeInTheDocument();
    const claim = within(screen.getByRole('group', { name: '"Led a team of 8"' }));
    expect(claim.getByRole('button', { name: 'It’s true' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(claim.getByRole('button', { name: 'Take it out' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'dismissSupplement', id: 'f1' }]));
});

test('claims stay until both pieces are rewritten, then Mark applied is the main button', async () => {
    const state = { ...REVIEWED, truth: ['"Led a team of 8"'] };
    const draft2 = { name: 'draft-2.md', at: '2026-12-03T00:00:00Z' };
    const { unmount } = withKit(state, [...TWO, draft2]);
    expect(await screen.findByRole('group', { name: '"Led a team of 8"' })).toBeInTheDocument();
    unmount();
    withKit(state, [...TWO, draft2, { name: 'cover-letter-2.md', at: '2026-12-03T00:00:00Z' }]);
    expect(await screen.findByText('Nothing left to decide')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '"Led a team of 8"' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark applied' })).toHaveClass('primary');
});

test('a phone pins the current step, with one copy of its button', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    withKit({});
    const button = await screen.findByRole('button', { name: 'Mark applied' });
    expect(button.closest('.kit-next')).toHaveTextContent('Nothing left to decide');
});

test('Write on the cover letter row posts that piece with the drafter and note', async () => {
    const dialog = await openKit('Write…', 'Cover letter');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Who writes' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Codex' }));
    await userEvent.type(within(dialog).getByLabelText('Note for the model'), 'short');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await screen.findByText(/Writing it\./);
    expect(posts).toEqual([{ type: 'kitAdd', company: 'Acme', role: 'Staff Engineer', pieces: 'cover-letter', drafter: 'codex', note: 'short' }]);
});

test('a job with no run yet says it was not reviewed, instead of loading forever', () => {
    wrap(<JobPanel company={company()} posting={posting({ firstRun: '', lastRun: '', source: 'owner' })} />);
    expect(screen.queryByText('Loading the write-up…')).toBeNull();
    expect(screen.getByText(/haven't reviewed this job yet/)).toBeInTheDocument();
});

const openReview = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Review…' }));
};

test('Review… on the job page puts focus inside the dialog', async () => {
    wrap(<JobPanel company={company()} posting={posting({ url: 'https://x.example/job' })} />);
    await openReview();
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
});

test('a job without a posting link has no Review… item, and the legacy items stay in the Actions menu', async () => {
    wrap(<JobPanel company={company()} posting={posting({ url: '' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    expect(await screen.findByRole('menuitem', { name: 'Make application kit…' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Rule out company…' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Review…' })).toBeNull();
});

test('Review… is disabled while a run for this job is active', async () => {
    status = [{ workflow: 'search', title: 'job X Corp | Senior Engineer', status: 'in_progress', startedAt: '2026-11-17T10:00:00Z', url: 'https://github.com/x/actions/runs/1' }];
    wrap(<JobPanel company={company()} posting={posting({ url: 'https://x.example/job', role: 'Senior Engineer' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Review…' })).toHaveAttribute('aria-disabled', 'true'));
});

test('Review… stays enabled for a company-level run, disabled for this job', async () => {
    status = [{ workflow: 'ask', title: 'ask X Corp', status: 'in_progress', startedAt: '2026-11-17T10:00:00Z', url: 'https://github.com/x/actions/runs/2' }];
    wrap(<JobPanel company={company()} posting={posting({ url: 'https://x.example/job', role: 'Senior Engineer' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await waitFor(() => expect(client.getQueryData(['status'])).toHaveLength(1));
    expect(await screen.findByRole('menuitem', { name: 'Review…' })).not.toHaveAttribute('aria-disabled', 'true');
});

test('Review this job on the job page sends reviewJob with the posting link', async () => {
    wrap(<JobPanel company={company()} posting={posting({ url: 'https://x.example/job' })} />);
    expect(screen.queryByRole('button', { name: 'Review this job' })).toBeNull();
    await openReview();
    expect(await screen.findByRole('dialog', { name: /Review/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(posts[0]).toMatchObject({ type: 'reviewJob', url: 'https://x.example/job' });
    expect(posts[0]).not.toHaveProperty('searchers');
});

const reviewRegistry = (reviewer: string | null) => ({ ...fillRegistry, defaults: { ...fillRegistry.defaults, search: { searchers: ['claude', 'codex'], reviewer } } });

test('the job review picker starts on the registry default reviewer none and sends nothing extra', async () => {
    registry = reviewRegistry('none');
    wrap(<JobPanel company={company()} posting={posting({ url: 'https://x.example/job' })} />);
    await openReview();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('None (no review)'));
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(posts[0]).toMatchObject({ type: 'reviewJob' });
    expect(posts[0]).not.toHaveProperty('reviewer');
});

test('the job review picker sends reviewer each when Each other is picked', async () => {
    registry = reviewRegistry('none');
    wrap(<JobPanel company={company()} posting={posting({ url: 'https://x.example/job' })} />);
    await openReview();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('None (no review)'));
    await userEvent.click(screen.getByRole('combobox', { name: 'Reviewer' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Each other' }));
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(posts[0]).toMatchObject({ type: 'reviewJob', reviewer: 'each' });
});

test('company page job rows: role link, Posting, a muted pay and state line, no row buttons; one Check postings on the heading', async () => {
    postings = [posting({ id: 'new', role: 'Manual Role', firstRun: '', lastRun: '', source: 'owner', posted: 'unknown' }), posting({ id: 'old', role: 'Found Role', pay: '$140K - $165K' })];
    wrap(<CompanyPanel company={company({ jobs: { new: { state: 'saved', role: 'Manual Role', leadKey: 'a', url: 'https://x.example/m', at: '2026-11-18' }, old: { state: 'saved', role: 'Found Role', leadKey: 'b', url: 'https://x.example/f', at: '2026-11-18' } } })} />);
    // Postings load after the first paint; until then the job shows as a bare saved entry.
    const li = (await screen.findByText('$140K - $165K')).closest('li')!;
    expect(within(li).getByRole('link', { name: 'Found Role' })).toHaveAttribute('href', '/jobs/old');
    expect(within(li).getByRole('link', { name: /Posting/ })).toBeInTheDocument();
    expect(li.querySelector('.low')).toHaveTextContent('$140K - $165K');
    expect(li).toHaveTextContent('Saved');
    for (const name of ['Skip this role', 'Check if still live', 'Review']) expect(screen.queryByRole('button', { name })).toBeNull();
    const heading = screen.getByRole('heading', { name: /^Jobs/ });
    await userEvent.click(within(heading.parentElement!).getByRole('button', { name: 'Check postings' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'recheck', company: 'X Corp' }]));
});

test('company page: skipped, closed and gone jobs go to Past; an applied job stays in Jobs even when taken down', async () => {
    postings = [
        posting({ id: 'live', role: 'Live Role', leadKey: 'live' }),
        posting({ id: 'closed', role: 'Closed Role', leadKey: 'closed' }),
        posting({ id: 'gone', role: 'Gone Role', leadKey: 'gone', posted: 'no' }),
        posting({ id: 'applied', role: 'Applied Role', leadKey: 'applied', posted: 'no' }),
        posting({ id: 'skip', role: 'Skipped Role', leadKey: 'skip' }),
    ];
    wrap(<CompanyPanel company={company({
        jobs: { skip: { state: 'skipped', role: 'Skipped Role', leadKey: 'skip', at: '2026-12-01', reasons: [{ state: 'skipped', reason: 'Level too low', at: '2026-12-01' }] } },
        applications: [{ id: 'a1', leadKey: 'closed', role: 'Closed Role', appliedOn: '2026-11-09', outcome: 'rejected' }, { id: 'a2', leadKey: 'applied', role: 'Applied Role', appliedOn: '2026-11-09', outcome: 'applied' }],
    })} />);
    await screen.findByRole('link', { name: 'Live Role' });
    const rows = (name: RegExp) => [...screen.getByRole('heading', { name }).closest('.section')!.querySelectorAll('li')].map((li) => li.textContent).sort();
    expect(rows(/^Jobs/)).toEqual([expect.stringMatching(/^Applied Role.*Applied/), expect.stringMatching(/^Live Role/)]);
    expect(rows(/^Past/)).toEqual([
        expect.stringMatching(/^Closed Role.*Application closed/),
        expect.stringMatching(/^Gone Role.*Gone/),
        expect.stringMatching(/^Skipped Role.*Skipped · Level too low/),
    ]);
});

test('a running review shows on the kit page and disables the kit actions', async () => {
    status = [{ workflow: 'kit-review', title: 'review Acme | Staff Engineer', status: 'in_progress', startedAt: '2026-11-17T10:00:00Z', url: 'https://github.com/x/actions/runs/1' }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    expect((await screen.findAllByText(/Reviewing a kit/)).length).toBeGreaterThan(0);
    // The status sits as a pill beside the kit's title, not further down the page.
    const title = screen.getByRole('heading', { level: 1 });
    expect(within(title.parentElement!).getByRole('status')).toHaveTextContent('Reviewing a kit');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Get feedback + questions…' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Rewrite resume…' })).toBeDisabled();
    expect(within(screen.getByRole('group', { name: 'Cover letter' })).getByRole('button', { name: 'Write…' })).toBeDisabled();
});

test('a company-level ask does not disable the kit actions', async () => {
    status = [{ workflow: 'ask', title: 'ask Acme', status: 'in_progress', startedAt: '2026-11-17T10:00:00Z', url: 'https://github.com/x/actions/runs/2' }];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await waitFor(() => expect(client.getQueryData(['status'])).toHaveLength(1));
    expect(await within(await screen.findByRole('group', { name: 'Cover letter' })).findByRole('button', { name: 'Write…' })).toBeEnabled();
});

test('model text renders as text, never markup', () => {
    const evil = '<script>alert(1)</script>';
    const { container } = wrap(<JobPanel company={company({ reason: evil })} posting={posting({ role: evil })} />);
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getAllByText(evil).length).toBeGreaterThan(0);
});

test('careers and jobs links show when set, and are absent when not', () => {
    const { unmount } = wrap(<CompanyPanel company={company({ careersUrl: 'https://x.example/careers', jobsUrl: 'https://boards.greenhouse.io/x' })} />);
    expect(screen.getByRole('link', { name: /Careers/ })).toHaveAttribute('href', 'https://x.example/careers');
    expect(screen.getByRole('link', { name: /Jobs/ })).toHaveAttribute('target', '_blank');
    unmount();
    wrap(<CompanyPanel company={company()} />);
    expect(screen.queryByRole('link', { name: /Careers/ })).toBeNull();
});

test('Edit careers links opens a prefilled form and sends setLinks', async () => {
    wrap(<CompanyPanel company={company({ careersUrl: 'https://x.example/careers' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    const item = await screen.findByRole('menuitem', { name: 'Edit careers links…' });
    await userEvent.hover(item);
    expect(await screen.findByText(/careers page and job board links the weekly check uses/)).toBeInTheDocument();
    await userEvent.click(item);
    expect(screen.getByLabelText('Careers page')).toHaveValue('https://x.example/careers');
    await userEvent.type(screen.getByLabelText('Jobs board'), 'https://boards.greenhouse.io/x');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([{ type: 'setLinks', company: 'X Corp', careersUrl: 'https://x.example/careers', jobsUrl: 'https://boards.greenhouse.io/x' }]);
});

test('links open in a new tab, and an unsafe stored link is not rendered as a link', () => {
    const { unmount } = wrap(<CompanyPanel company={company({ careersUrl: 'https://x.example/careers', jobsUrl: 'https://boards.greenhouse.io/x' })} />);
    expect(screen.getByRole('link', { name: /Careers/ })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: /Jobs/ })).toHaveAttribute('href', 'https://boards.greenhouse.io/x');
    expect(screen.getByRole('link', { name: /Jobs/ })).toHaveAttribute('target', '_blank');
    unmount();
    wrap(<CompanyPanel company={company({ careersUrl: 'javascript:alert(1)', jobsUrl: 'javascript:alert(1)' })} />);
    expect(screen.queryByRole('link', { name: /Careers|Jobs/ })).toBeNull();
});

test('choosing Edit careers links closes the Actions menu', async () => {
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit careers links…' }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
});

test('company page has no visible Search a job button; Actions opens the modal and posts searchJob', async () => {
    wrap(<CompanyPanel company={company()} />);
    expect(screen.queryByRole('button', { name: 'Search a job' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Search a job…' }));
    await userEvent.type(await screen.findByLabelText('Role'), 'Staff Eng');
    await userEvent.type(screen.getByLabelText('Link to the posting'), 'https://x.example/j/1');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'searchJob', company: 'X Corp', role: 'Staff Eng', url: 'https://x.example/j/1' }]));
});

test('Search a job modal with an empty role shows an error and posts nothing', async () => {
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Search a job…' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Role is required.');
    expect(posts).toEqual([]);
});

test('the company Actions menu lists its eight items in order', async () => {
    wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    const names = (await screen.findAllByRole('menuitem')).map((m) => m.textContent);
    expect(names).toEqual(['Add job by link…', 'Mark applied…', 'Search a job…', 'Look up company facts…', 'Ask a question…', 'Edit careers links…', 'Stop board sweep', 'Rule out company…']);
});

test('the sweep item posts setSweep directly and its label flips with sweepOff', async () => {
    const { unmount } = wrap(<CompanyPanel company={company()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Stop board sweep' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'setSweep', company: 'X Corp', off: true }]));
    expect(document.querySelector('.dialog')).toBeNull(); // a toast has role=dialog too
    unmount();
    wrap(<CompanyPanel company={company({ sweepOff: true })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    expect(await screen.findByRole('menuitem', { name: 'Resume board sweep' })).toBeInTheDocument();
});

test('Rule out opens one dialog that is the confirm: optional note, one click, one post', async () => {
    guardPosts = true;
    wrap(<CompanyPanel company={company()} />);
    await openMenuItem('Rule out company…');
    const dialog = await screen.findByRole('dialog', { name: 'Rule out X Corp' });
    await userEvent.type(within(dialog).getByLabelText('Why? (optional, saved to My notes)'), 'too small');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rule out company' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rule out X Corp' })).toBeNull());
    expect(posts).toEqual([{ type: 'setStance', company: 'X Corp', stance: 'Ruled out', ruleOutAsked: true, note: 'too small' }]);
});

test('Rule out company… on the job page needs no second confirm', async () => {
    guardPosts = true;
    wrap(<JobPanel company={company()} posting={posting()} />);
    await openMenuItem('Rule out company…');
    const dialog = await screen.findByRole('dialog', { name: 'Rule out X Corp' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rule out company' }));
    await waitFor(() => expect(posts.at(-1)).toMatchObject({ type: 'setStance', stance: 'Ruled out', ruleOutAsked: true }));
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull();
});

test('Where it stands: reason lines are bullets; an old long paragraph folds with Show all', async () => {
    const { unmount } = wrap(<CompanyPanel company={company({ reason: '- No senior role open\n- Strong fit if one opens' })} />);
    const stands = screen.getByRole('region', { name: 'Where it stands' });
    expect(within(stands).getByRole('heading', { name: 'Where it stands' })).toBeInTheDocument();
    expect([...stands.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['No senior role open', 'Strong fit if one opens']);
    unmount();
    wrap(<CompanyPanel company={company({ reason: 'Long. '.repeat(80) })} />);
    const p = screen.getByRole('region', { name: 'Where it stands' }).querySelector('p')!;
    expect(p).toHaveClass('clamp');
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(p).not.toHaveClass('clamp');
});

test('the stance and actions sit in the pinned line, before the facts and Where it stands', () => {
    wrap(<CompanyPanel company={company({ stance: 'Watching', verdict: 'Lead' })} />);
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const trigger = screen.getByRole('button', { name: 'Actions ▾' });
    expect(trigger.closest('.head-line')).toContainElement(screen.getByRole('button', { name: 'Watching ▾' }));
    expect(follows(trigger, screen.getByText('Culture'))).toBe(true);
    expect(follows(trigger, screen.getByRole('region', { name: 'Where it stands' }))).toBe(true);
});

test('the job pane has Job, Company, Ask and History tabs; Job is open first', async () => {
    const reasons = [{ state: 'skipped' as const, reason: 'Too much travel', at: '2026-11-16' }];
    const c = company({ domain: 'Payroll software', culture: 'Calm team', jobs: { p1: { state: 'skipped', role: 'Staff Engineer', leadKey: 'k', at: '2026-11-16', reasons } }, events: [{ date: '2026-11-15', text: 'Watching set' }] });
    wrap(<JobPanel company={c} posting={posting({ firstRun: '2026-11-12-daily', lastRun: '2026-11-12-daily' })} />);
    const list = screen.getByRole('tablist', { name: 'Job sections' });
    expect(within(list).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Job', 'Company', 'Ask', expect.stringMatching(/^History \d+$/)]);
    expect(screen.getByRole('tab', { name: 'Job' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: 'Company' }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByText('What they do')).toBeInTheDocument();
    expect(within(panel).getByText('Calm team')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /History/ }));
    const items = within(screen.getByRole('tabpanel')).getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toMatch(/Skipped: Too much travel.*2026-11-16/);
    expect(items[1]).toMatch(/Watching set.*2026-11-15/);
    expect(items.some((t) => /Found in run 2026-11-12-daily/.test(t))).toBe(true);
    expect(screen.getByRole('tab', { name: /History/ })).toHaveTextContent(`History ${items.length}`);
});

test('the Job tab lists earlier reviews, each opening its full write-up', async () => {
    const lead = (note: string) => ({ key: 'k', company: 'X Corp', role: 'Staff Engineer', foundBy: 'claude', opinions: { claude: { verdict: 'Lead', note, assessment: { for: [`for ${note}`] } } } });
    report = (p: string) => ({ leads: [lead(p.includes('r2') ? 'newer' : 'older')] });
    wrap(<JobPanel company={company()} posting={posting({ firstRun: 'r1', lastRun: 'r2', runs: ['r1', 'r2'] })} />);
    expect(await screen.findByText('for newer')).toBeInTheDocument();
    const earlier = screen.getByRole('region', { name: 'Earlier reviews' });
    expect(screen.queryByText('for older')).toBeNull();
    await userEvent.click(within(earlier).getByRole('button', { name: 'Run r1' }));
    expect(await within(earlier).findByText('for older')).toBeInTheDocument();
});

test('the Job tab shows an older full write-up when the newest run has only a short one, and says which run', async () => {
    const lead = { key: 'k', company: 'X Corp', role: 'Staff Engineer', foundBy: 'claude' };
    report = (p: string) => (p.includes('r2')
        ? { leads: [], nearMisses: [{ ...lead, overview: '', opinions: { claude: { verdict: 'Near miss', note: 'Too big' } } }] }
        : { leads: [{ ...lead, overview: 'Build the canvas.' }] });
    wrap(<JobPanel company={company()} posting={posting({ firstRun: 'r1', lastRun: 'r2', runs: ['r1', 'r2'] })} />);
    expect(await screen.findByText('Build the canvas.')).toBeInTheDocument();
    expect(screen.getByText(/Later runs have no full write-up/)).toHaveTextContent('Written in run r1');
    const others = screen.getByRole('region', { name: 'Other reviews' });
    await userEvent.click(within(others).getByRole('button', { name: 'Run r2' }));
    expect(await within(others).findByText('Too big')).toBeInTheDocument();
});

test('An applying job shows Mark applied and the kit status, not Apply or Save', async () => {
    const entry = { state: 'applying' as const, role: 'Staff Engineer', leadKey: 'k', at: '2026-11-22' };
    const co = company({ name: 'Acme', jobs: { pa1: entry } });
    wrap(<JobPanel company={co} posting={posting({ id: 'pa1', companyKey: 'x' })} />);
    expect(await screen.findByRole('link', { name: 'Open kit' })).toHaveAttribute('href', '/kits/acme-staff');
    expect(screen.getByRole('button', { name: 'Mark applied' })).toBeInTheDocument();
    for (const name of ['Apply', 'Save']) expect(screen.queryByRole('button', { name })).toBeNull();
});

test('An applying job with no kit offers Retry kit, which sends the kit again with applying', async () => {
    const co = company({ name: 'Acme', jobs: { p9: { state: 'applying', role: 'Staff Engineer', leadKey: 'k', at: '2026-11-22' } } });
    wrap(<JobPanel company={co} posting={posting({ id: 'p9' })} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retry kit' }));
    const pop = await screen.findByRole('dialog', { name: 'Retry kit' });
    await userEvent.click(within(pop).getByRole('button', { name: 'Retry kit' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'kit', company: 'Acme', role: 'Staff Engineer', url: 'https://x.example/1', postingId: 'p9', pieces: 'resume', drafter: 'claude', applying: true }]));
});

test('A failed kit run says so on the job, links the run, and reruns with pasted posting text', async () => {
    activity = [{ id: 2, workflow: 'kit', title: 'kit Acme | Staff Engineer', status: 'completed', conclusion: 'failure', createdAt: '', updatedAt: '', url: 'https://gh.example/run/2' }];
    const co = company({ name: 'Acme', jobs: { p9: { state: 'saved', role: 'Staff Engineer', leadKey: 'k', at: '2026-11-22' } } });
    wrap(<JobPanel company={co} posting={posting({ id: 'p9' })} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Kit failed ▾' }));
    const pop = await screen.findByRole('dialog', { name: 'Retry kit' });
    expect(within(pop).getByRole('link', { name: 'See why' })).toHaveAttribute('href', 'https://gh.example/run/2');
    await userEvent.type(within(pop).getByRole('textbox'), 'The posting text');
    await userEvent.click(within(pop).getByRole('button', { name: 'Retry kit' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'kit', company: 'Acme', role: 'Staff Engineer', url: 'https://x.example/1', postingId: 'p9', pieces: 'resume', drafter: 'claude', posting_text: 'The posting text' }]));
});

const fuApp = (o = {}) => company({ applications: [{ id: 'a1', role: 'Staff Engineer', appliedOn: daysBefore(8), outcome: 'applied', ...o }] });

test('Draft follow-up walks send-to, draft, sent', async () => {
    companies = [fuApp()];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
    await userEvent.type(await screen.findByLabelText('Send to (name or role)'), 'Dana');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([{ type: 'setSendTo', company: 'X Corp', applicationId: 'a1', sendTo: 'Dana' }]);
    expect(await screen.findByText(/Subject: Checking in/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Draft again' }));
    expect(posts[1]).toEqual({ type: 'followup', company: 'X Corp', applicationId: 'a1' });
    await userEvent.click(screen.getByRole('button', { name: 'I sent it' }));
    expect(posts[2]).toEqual({ type: 'followedUp', company: 'X Corp', applicationId: 'a1', day: daysBefore(0) });
});

test('Followed up on a card posts today, and Undo gives back the next step it cleared', async () => {
    const next = { text: 'Email Dana', on: daysBefore(1) };
    companies = [fuApp({ next })];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Followed up' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(posts).toEqual([
        { type: 'followedUp', company: 'X Corp', applicationId: 'a1', day: daysBefore(0) },
        { type: 'undoFollowedUp', company: 'X Corp', applicationId: 'a1', next },
    ]));
});

test('followed up today: waiting, says so, and the button is gone', async () => {
    companies = [fuApp({ followUps: [new Date().toISOString()] })];
    wrap(<ApplicationsPage />);
    expect(within(await screen.findByRole('region', { name: 'Waiting on them' })).getByText(/^Followed up /)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Followed up' })).toBeNull();
});

test('two follow-ups and a week of silence offer a No response button that closes it', async () => {
    companies = [fuApp({ appliedOn: daysBefore(30), followUps: [`${daysBefore(20)}T17:00:00Z`, `${daysBefore(8)}T17:00:00Z`] })];
    wrap(<ApplicationsPage />);
    expect(await screen.findByText(/^Followed up 2×, last /)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Draft follow-up' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'No response' }));
    expect(posts).toEqual([{ type: 'setOutcome', company: 'X Corp', applicationId: 'a1', outcome: 'no response' }]);
});

test('the kit page marks its open application followed up', async () => {
    companies = [company({ name: 'Acme', applications: [{ id: 'a1', role: 'Staff Engineer', postingId: 'pa1', appliedOn: daysBefore(9), outcome: 'applied' }] })];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await userEvent.click(await screen.findByRole('button', { name: 'Followed up' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'followedUp', company: 'Acme', applicationId: 'a1', day: daysBefore(0) }]));
});

test('Follow-up: a typed note goes with the draft request', async () => {
    companies = [fuApp()];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
    await userEvent.type(await screen.findByLabelText('Note for the draft (optional)'), ' Met Sam ');
    await userEvent.click(await screen.findByRole('button', { name: 'Draft again' }));
    expect(posts).toEqual([{ type: 'followup', company: 'X Corp', applicationId: 'a1', note: 'Met Sam' }]);
});

test('Draft follow-up shows Drafting while a followup run is active', async () => {
    status = [{ workflow: 'followup', title: 'followup X Corp | Staff Engineer', status: 'in_progress', startedAt: '2026-11-17T10:00:00Z', url: 'u' }];
    companies = [fuApp()];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
    expect(await screen.findByRole('button', { name: 'Drafting…' })).toBeDisabled();
});

test('Copy puts the draft on the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    companies = [fuApp()];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('Subject: Checking in\n\nHi Dana, still keen.');
});

test('A closed application has no Draft follow-up', async () => {
    companies = [fuApp({ outcome: 'rejected' })];
    wrap(<ApplicationsPage />, '/?show=closed');
    await screen.findByText('Staff Engineer');
    expect(screen.queryByRole('button', { name: 'Draft follow-up' })).toBeNull();
});

test('Follow-up: unchanged Save sends nothing, and Send to is prefilled', async () => {
    companies = [fuApp({ sendTo: 'Dana' })];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
    expect(await screen.findByLabelText('Send to (name or role)')).toHaveValue('Dana');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(posts).toEqual([]);
});

test('Follow-up: with no draft the button reads Draft it', async () => {
    companies = [fuApp({ role: 'Other Role' })];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
    expect(await screen.findByRole('button', { name: 'Draft it' })).toBeInTheDocument();
});

test('Follow-up: Copy toasts Copied. and I sent it says when it reminds', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => {}) } });
    companies = [fuApp()];
    wrap(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Draft follow-up' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Copied.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'I sent it' }));
    expect(await screen.findByText('X Corp: Followed up. Reminds you in a week.')).toBeInTheDocument();
});

test('Run status stays a pill when a run starts, and opens only on a click', async () => {
    status = [{ workflow: 'kit', title: 'kit Acme | Staff Engineer', status: 'in_progress', startedAt: new Date().toISOString(), url: 'https://gh.example/1' }];
    wrap(<StatusBar poke={1} onDone={() => {}} />);
    const pill = await screen.findByRole('button', { name: '1 running' });
    expect(screen.queryByRole('button', { name: 'Minimize' })).toBeNull();
    await userEvent.click(pill);
    expect(await screen.findByRole('button', { name: 'Minimize' })).toBeInTheDocument();
});

test('Activity lists events newest first, mine by default; Runs and search filter', async () => {
    companies = [
        company({ name: 'Acme', key: 'acme', events: [
            { date: '2026-12-01', text: 'Saved Old Role' },
            { date: '2026-12-13', at: '2026-12-13T15:00:00Z', by: 'owner', text: 'Skipped Staff Engineer', postingId: 'p1', why: 'Too junior' },
        ] }),
        company({ name: 'Beta', key: 'beta', events: [{ date: '2026-12-12', text: 'Re-check: Lead fit 3 → 4' }] }),
    ];
    postings = [posting({ id: 'p9', companyKey: 'acme', role: 'Old Role' })];
    wrap(<ActivityPage />);
    const skipped = await screen.findByRole('link', { name: 'Skipped Staff Engineer' });
    expect(skipped).toHaveAttribute('href', '/jobs/p1');
    expect(screen.getByText('· Too junior')).toBeInTheDocument();
    const days = [...document.querySelectorAll('.activity-day')].map((r) => r.getAttribute('aria-label'));
    expect(days).toEqual(['Dec 13', 'Dec 1']);
    expect(screen.queryByText(/Re-check/)).toBeNull();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search activity' }), 'old');
    await waitFor(() => expect(screen.queryByText('Skipped Staff Engineer')).toBeNull());
    // An older event with no posting id links to the job its text names.
    expect(screen.getByRole('link', { name: 'Saved Old Role' })).toHaveAttribute('href', '/jobs/p9');
});

test('a kit that D1 does not have says "No such kit."', async () => {
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/nope');
    expect(await screen.findByText('No such kit.')).toBeInTheDocument();
});

test('the kit list and a kit page never ask GitHub (/api/data) for kit data', async () => {
    const { unmount } = wrap(<Routes><Route path="/kits" element={<KitsPage />} /></Routes>, '/kits');
    await screen.findByText('Nov 25');
    unmount();
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await screen.findByRole('group', { name: 'Resume' });
    expect(vi.mocked(fetch).mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith('/api/data') && u.includes('applications'))).toEqual([]);
});

test('the Sources table shows each source with its last sweep and what came of its finds', async () => {
    const today = new Date().toISOString().slice(0, 10);
    postings = [
        posting({ id: 'himalayas:1', feed: 'Himalayas', source: 'sweep', firstRun: `${today}-sweep-0400`, triage: { by: 'claude', at: today, keep: true, fit: 5, reason: '' } }),
        posting({ id: 'ashby:1', source: 'sweep', firstRun: `${today}-sweep-0400` }),
    ];
    intake = { runs: [{ run: 'sweep:x', at: today, intake: { sources: [{ name: 'Himalayas', kind: 'feed', status: 'completed', received: 1 }], rejected: [], counts: {}, truncated: false } }] };
    wrap(<SourcesTable />);
    const table = await screen.findByRole('table', { name: 'Sources' });
    const row = (await within(table).findByText('Himalayas')).closest('tr')!;
    await waitFor(() => expect(row).toHaveTextContent('completed'));
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
    // Source, Last sweep, Found, Kept by triage, Fit 4+, Saved, Applied
    expect(cells).toEqual(['Himalayas', 'completed', '1', '1', '1', '0', '0']);
    expect(within(table).getByText('ashby').closest('tr')).toHaveTextContent('—');
});

test('a job with a closed application has Reopen application in Actions; an open one does not', async () => {
    const app = { id: 'a1', postingId: 'p1', role: 'Staff Engineer', appliedOn: '2026-11-10', outcome: 'no response' as const };
    const { unmount } = wrap(<JobPanel company={company({ applications: [{ ...app, outcome: 'applied' as const }] })} posting={posting()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: 'Reopen application' })).toBeNull();
    unmount();
    wrap(<JobPanel company={company({ applications: [app] })} posting={posting()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reopen application' }));
    expect(posts).toEqual([{ type: 'setOutcome', company: 'X Corp', applicationId: 'a1', outcome: 'applied' }]);
});

test('a kit whose application is closed has a Reopen application button', async () => {
    companies = [company({ name: 'Acme', applications: [{ id: 'a1', role: 'Staff Engineer', leadKey: 'acme::staffengineer', postingId: 'p1', appliedOn: '2026-11-10', outcome: 'rejected' }] })];
    wrap(<Routes><Route path="/kits/:name" element={<KitPage />} /></Routes>, '/kits/acme-staff');
    await userEvent.click(await screen.findByRole('button', { name: 'Reopen application' }));
    expect(posts).toEqual([{ type: 'setOutcome', company: 'Acme', applicationId: 'a1', outcome: 'applied' }]);
});

test('the job page puts pay and fit before the company facts', async () => {
    companies = [company({ domain: 'Makes widgets.' })];
    postings = [posting()];
    wrap(<Routes><Route path="/jobs/:id" element={<JobPage />} /></Routes>, '/jobs/p1');
    await screen.findAllByText(/Makes widgets/);
    expect(document.querySelector('.scorecard')!.compareDocumentPosition(screen.getByLabelText('Company', { selector: 'dl' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});
