import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { company, lines, posting } from '../test-fixtures';
import { routes } from '../routes';
import { searchAll } from '../search';
import { ToastProvider } from '../toast';

const ferrule = company({ key: 'ferrule', name: 'Ferrule Computer', website: 'https://ferrule.computer' });
const data = [ferrule, company({ key: 'quillfeather', name: 'Quillfeather PBC' })];
const postings = [posting({ id: 'p9', companyKey: 'ferrule', role: 'Head of Operations' })];

test('searchAll finds a company by name and a job by role, ignoring case and punctuation', () => {
    expect(searchAll(data, postings, 'FERRULE').companies.map((c) => c.key)).toEqual(['ferrule']);
    expect(searchAll(data, postings, 'operations').jobs.map((j) => j.posting.id)).toEqual(['p9']);
    expect(searchAll(data, postings, 'quillfeather, pbc!').companies.map((c) => c.key)).toEqual(['quillfeather']);
    expect(searchAll(data, postings, '').companies).toEqual([]);
});

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: [] }));
        if (url === '/api/companies') return new Response(lines(data));
        if (url === '/api/postings') return new Response(lines(postings));
        if (url.includes('schedule.json')) return new Response(JSON.stringify({ tracked: { days: null, hours: [10] }, daily: { days: [1, 3, 5], hours: [11] } }));
        return new Response('[]');
    }));
});
afterEach(() => vi.unstubAllGlobals());

const open = (path: string) => {
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <ToastProvider><RouterProvider router={router} /></ToastProvider>
        </QueryClientProvider>,
    );
    return router;
};

test('pressing / opens the Search dialog with its input focused', async () => {
    open('/jobs');
    await screen.findByRole('button', { name: /^Search\b/ });
    await userEvent.keyboard('/');
    const dialog = await screen.findByRole('dialog', { name: 'Search' });
    expect(within(dialog).getByRole('combobox', { name: 'Search companies and jobs' })).toHaveFocus();
});

test('Ctrl-K and the Search button open the dialog too, and Escape closes it', async () => {
    open('/jobs');
    await userEvent.click(await screen.findByRole('button', { name: /^Search\b/ }));
    await screen.findByRole('dialog', { name: 'Search' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull());
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog', { name: 'Search' })).toBeInTheDocument();
});

test('/ and Ctrl-K do nothing while another dialog is open', async () => {
    open('/companies/ferrule');
    await userEvent.click(await screen.findByRole('button', { name: 'Actions ▾' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Ask a question/ }));
    await screen.findByRole('dialog', { name: 'Ask a question' });
    await userEvent.keyboard('{Control>}k{/Control}');
    fireEvent.keyDown(document.body, { key: '/' });
    expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull();
});

test('typing a company and pressing Enter opens it and closes the dialog', async () => {
    const router = open('/jobs');
    await screen.findByRole('link', { name: /Companies\s*2/ }); // data loaded
    await userEvent.keyboard('/');
    const box = within(await screen.findByRole('dialog', { name: 'Search' })).getByRole('combobox');
    await userEvent.type(box, 'ferrule');
    await screen.findAllByRole('option', { name: /Ferrule Computer/ });
    await userEvent.keyboard('{Enter}');
    expect(router.state.location.pathname).toBe('/companies/ferrule');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull());
});

test('the Go to group lists pages matching the query', async () => {
    const router = open('/jobs');
    await screen.findByRole('button', { name: /^Search\b/ });
    await userEvent.keyboard('/');
    const box = within(await screen.findByRole('dialog', { name: 'Search' })).getByRole('combobox');
    await userEvent.type(box, 'kit');
    expect(await screen.findByText('Go to', { selector: '.results-group' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Runs' })).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(router.state.location.pathname).toBe('/kits');
});

test('the sidebar groups every page: Triage, Research, Setup', async () => {
    open('/new');
    const triage = await screen.findByRole('group', { name: 'Triage' });
    expect(within(triage).getByRole('link', { name: /^Kits/ })).toHaveAttribute('href', '/kits');
    const setup = screen.getByRole('group', { name: 'Setup' });
    for (const [name, href] of [['Searches', '/searches'], ['Runs', '/runs'], ['Master resume', '/master']]) expect(within(setup).getByRole('link', { name })).toHaveAttribute('href', href);
    expect(within(screen.getByRole('group', { name: 'Research' })).getByRole('link', { name: 'Directed' })).toHaveAttribute('href', '/directed');
});

test('phones: More opens the whole nav as a sheet, and Escape or a link closes it', async () => {
    const router = open('/new');
    const bar = await screen.findByRole('navigation', { name: 'Sections' });
    expect(within(bar).getByRole('link', { name: /^Jobs/ })).toHaveAttribute('href', '/jobs');
    const more = within(bar).getByRole('button', { name: /More/ });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Hide menu' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    await router.navigate('/runs');
    await waitFor(() => expect(more).toHaveAttribute('aria-expanded', 'false'));
});

test('the Status link shows a failed run from the last day until Status is opened', async () => {
    const run = { id: 1, workflow: 'search', status: 'completed', conclusion: 'failure', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), url: '' };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: [run] }));
        if (url === '/api/companies') return new Response(lines(data));
        if (url === '/api/postings') return new Response(lines(postings));
        return new Response('[]');
    }));
    const router = open('/new');
    expect(await screen.findByRole('img', { name: '1 failed' })).toBeInTheDocument();
    await router.navigate('/status');
    await waitFor(() => expect(screen.queryByRole('img', { name: '1 failed' })).toBeNull());
    await router.navigate('/new');
    expect(screen.queryByRole('img', { name: '1 failed' })).toBeNull();
});

test('opening Status while activity fails to load marks nothing seen', async () => {
    const posted: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') posted.push(String(init.body));
        if (url === '/api/activity') return new Response('down', { status: 500 });
        if (url === '/api/companies') return new Response(lines(data));
        if (url === '/api/postings') return new Response(lines(postings));
        return new Response('[]');
    }));
    const router = open('/status');
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load");
    await router.navigate('/new');
    expect(posted).toEqual([]);
});

test('old routes redirect', async () => {
    expect(open('/').state.location.pathname).toBe('/new');
    const w = open('/watching');
    expect(w.state.location.pathname + w.state.location.search).toBe('/companies?status=Watching');
    expect(open('/applied').state.location.pathname).toBe('/applications');
    expect(open('/decide').state.location.pathname).toBe('/new');
    expect(open('/run?run=2026-11-14-daily').state.location.pathname).toBe('/runs/2026-11-14-daily');
});

test('nav shows counts', async () => {
    open('/companies');
    expect(await screen.findByRole('link', { name: /Companies\s*2/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Jobs\s*1/ })).toBeInTheDocument();
});

test('Master resume counts the open answers waiting to be added, not merged, merging or skipped ones', async () => {
    const fact = (id: string, status: string) => ({ id, text: 'x', at: '2026-12-01T00:00:00Z', status });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.startsWith('/api/supplement')) return new Response(lines([fact('a', 'open'), fact('b', 'open'), fact('c', 'merged'), fact('d', 'merging'), fact('e', 'dismissed')]));
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: [] }));
        if (url === '/api/companies') return new Response(lines(data));
        if (url === '/api/postings') return new Response(lines(postings));
        return new Response('[]');
    }));
    open('/new');
    expect(await screen.findByRole('link', { name: /^Master resume\s*2$/ })).toBeInTheDocument();
});

test('a route whose component throws shows the error screen, not a blank page', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Boom = () => { throw new Error('boom'); };
    const router = createMemoryRouter([{ ...routes[0], children: [{ path: '/boom', element: <Boom /> }] }], { initialEntries: ['/boom'] });
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <ToastProvider><RouterProvider router={router} /></ToastProvider>
        </QueryClientProvider>,
    );
    expect(await screen.findByText('Something on this screen broke')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    quiet.mockRestore();
});

test('searchAll finds a company by one of its aliases', () => {
    const withAlias = [{ ...data[0], aliases: ['Totally Different'] }];
    expect(searchAll(withAlias, [], 'different').companies).toHaveLength(1);
});

test('the nav New count is the queue length; saved jobs are not counted', async () => {
    const saved = company({ key: 'sav', name: 'Sav Co', jobs: {
        s1: { state: 'saved', role: 'A', leadKey: 'k1', at: '' }, s2: { state: 'saved', role: 'B', leadKey: 'k2', at: '' }, s3: { state: 'saved', role: 'C', leadKey: 'k3', at: '' },
    } });
    const lead = company({ key: 'lead', name: 'Lead Co' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: [] }));
        if (url === '/api/companies') return new Response(lines([saved, lead]));
        if (url === '/api/postings') return new Response(lines([
            posting({ id: 'l1', companyKey: 'lead', leadKey: 'lk', role: 'Lead Role' }),
            posting({ id: 's1', companyKey: 'sav', leadKey: 'k1', role: 'A' }),
            posting({ id: 's2', companyKey: 'sav', leadKey: 'k2', role: 'B' }),
            posting({ id: 's3', companyKey: 'sav', leadKey: 'k3', role: 'C' }),
        ]));
        return new Response('[]');
    }));
    open('/new');
    const link = await within(screen.getByRole('navigation', { name: 'Main' })).findByRole('link', { name: /^New\d/ });
    await waitFor(() => expect(link).toHaveTextContent(/^New1$/));
});

test('the nav New count shows unread beside the total', async () => {
    const lead = company({ key: 'lead', name: 'Lead Co' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: [] }));
        if (url === '/api/seen') return new Response(JSON.stringify({ new: ['l1'] }));
        if (url === '/api/companies') return new Response(lines([lead]));
        if (url === '/api/postings') return new Response(lines([
            posting({ id: 'l1', companyKey: 'lead', leadKey: 'k1', role: 'Seen Role' }),
            posting({ id: 'l2', companyKey: 'lead', leadKey: 'k2', role: 'Fresh Role' }),
        ]));
        return new Response('[]');
    }));
    open('/jobs');
    const link = await within(screen.getByRole('navigation', { name: 'Main' })).findByRole('link', { name: /^New\d/ });
    await waitFor(() => expect(link).toHaveTextContent(/^New2 \(1\)$/));
});

test('Back to top appears once scrolled past a screen and scrolls up', async () => {
    open('/jobs');
    await screen.findByRole('button', { name: /^Search\b/ });
    expect(screen.queryByRole('button', { name: 'Back to top' })).toBeNull();
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    Object.defineProperty(window, 'scrollY', { value: window.innerHeight + 10, configurable: true });
    fireEvent.scroll(window);
    fireEvent.click(await screen.findByRole('button', { name: 'Back to top' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
});

test('the Applications count is every application, not every company with one', async () => {
    const two = company({ key: 'two', name: 'Two Co', applications: [
        { id: 'a1', role: 'A', appliedOn: '2026-11-14', outcome: 'applied' }, { id: 'a2', role: 'B', appliedOn: '2026-11-14', outcome: 'rejected' },
    ] });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: [] }));
        if (url === '/api/companies') return new Response(lines([two]));
        return new Response('[]');
    }));
    open('/settings');
    expect(await within(screen.getByRole('navigation', { name: 'Main' })).findByRole('link', { name: /^Applications\s*2$/ })).toBeInTheDocument();
});

test('a failed first load shows no menu counts, not zeros', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    open('/jobs');
    await screen.findByText("Couldn't load this. Reload to try again.");
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    for (const name of ['New', 'Jobs', 'Applications', 'Kits', 'Companies', 'Passed']) expect(nav.getByRole('link', { name })).toBeInTheDocument();
});

test.each(['/new', '/jobs', '/applications', '/companies', '/passed', '/activity'])('%s keeps its rows when a refresh fails, and Retry brings the notice down', async (path) => {
    const fine = vi.mocked(fetch).getMockImplementation()!;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ToastProvider><RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} /></ToastProvider></QueryClientProvider>);
    await screen.findByRole('link', { name: /Companies\s*2/ });
    const before = document.querySelector('main')!.textContent;
    vi.mocked(fetch).mockImplementation(async () => new Response('x', { status: 500 }));
    await act(() => client.refetchQueries({ queryKey: ['records'] }));
    expect(await screen.findByText(/Couldn't refresh/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't load/)).toBeNull();
    expect(document.querySelector('main')!.textContent).toBe(before);
    vi.mocked(fetch).mockImplementation(fine);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(/Couldn't refresh/)).toBeNull());
});

test.each([['/new', 'New'], ['/jobs', 'Jobs'], ['/companies', 'Companies'], ['/passed', 'Passed'], ['/jobs/p9', 'Head of Operations']])('%s has one main heading', async (path, name) => {
    open(path);
    expect(await screen.findByRole('heading', { level: 1, name })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
});
