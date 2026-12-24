import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { company, lines, posting } from '../test-fixtures';
import { routes } from '../routes';
import { ToastProvider } from '../toast';
import type { Defaults } from '../models';

const runs = [
    { run: '2026-11-16-culture-0123', workflow: 'culture', durationMs: 1087825, counts: { leads: 1, nearMisses: 1, changes: 1 }, models: { claude: { status: 'ok' }, codex: {} } },
    { run: '2026-11-15-daily-1648', workflow: 'daily', durationMs: 600000, counts: { leads: 4, nearMisses: 2, changes: 0 } },
    { run: '2026-11-14-daily', workflow: 'daily', counts: { leads: 0, nearMisses: 0, changes: 0 } },
];
const lead = { key: 'ferrule::head of ops', company: 'Ferrule Computer', role: 'Head of Operations', url: 'https://ferrule.example/1', pay: '$200k', foundBy: 'both' };
const report = {
    workflow: 'culture', finishedAt: '2026-11-16T01:41:00Z', leads: [lead],
    nearMisses: [{ key: 's::x', company: 'CutPlate', role: 'Fullstack', url: 'https://scs.example/1', pay: '$150k', foundBy: 'claude', claude: { note: 'Onsite role' } }],
    changes: [
        { company: 'Ferrule Computer', by: 'claude', fields: { stance: { from: '', to: 'Watching' }, verdict: { from: 'Good', to: 'Strong' } }, reason: 'Proposed by claude' },
        { company: 'Old Co', before: null, after: { Status: 'Watching' }, fields: ['Status'], reason: 'Proposed by claude' },
    ],
    held: [], refused: [],
};
const ferrule = company({ key: 'ferrule', name: 'Ferrule Computer' });
const ferrulePosting = posting({ id: 'p9', companyKey: 'ferrule', leadKey: 'ferrule::head of ops', role: 'Head of Operations', url: 'https://ferrule.example/1' });

const registry: { models: unknown[]; defaults: Defaults } = {
    models: [
        { id: 'claude', label: 'Claude', runner: 'claude' }, { id: 'codex', label: 'Codex', runner: 'codex' },
        { id: 'qwen', label: 'Qwen', runner: 'local', ctx: 128000 }, { id: 'tiny', label: 'Tiny', runner: 'local', ctx: 30000 },
        { id: 'off', label: 'Switched off', runner: 'local', enabled: false }, { id: 'gone', label: 'Gone', runner: 'local', missing: true },
    ],
    defaults: { search: { searchers: ['claude', 'codex'], reviewer: null }, ask: { model: 'both' }, fill: { model: 'claude' } },
};
const baseDefaults = registry.defaults;
let reportBody: unknown = report;
const posts: Record<string, unknown>[] = [];
let indexRuns: unknown[] = runs;
let activityRuns: unknown[] = [];
let statusRuns: unknown[] = [];
let autoFillFit = 0;
let unfiled = '{"heading":"2026-10-01 old search","text":"Looked at Acme; not remote."}\n';
beforeEach(() => {
    posts.length = 0;
    reportBody = report;
    indexRuns = runs;
    activityRuns = [];
    statusRuns = [];
    autoFillFit = 0;
    registry.defaults = baseDefaults;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return new Response('{"ok":true}'); }
        if (url === '/api/companies') return new Response(lines([ferrule]));
        if (url === '/api/postings') return new Response(lines([{ ...ferrulePosting, fit: 4 }]));
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: activityRuns }));
        if (url === '/api/status') return new Response(JSON.stringify({ runs: statusRuns }));
        if (url.includes('unfiled-history')) return unfiled ? new Response(unfiled) : new Response('', { status: 404 });
        if (url.includes('schedule.json')) return new Response(JSON.stringify({ daily: { days: [1, 3, 5], hours: [11] }, sweep: { days: null, hours: [4, 16] } }));
        if (url.includes('search.json')) return new Response(JSON.stringify({ autoFillFit }));
        if (url.includes('models.json')) return new Response(JSON.stringify(registry));
        if (url.includes('verticals.json')) return new Response(JSON.stringify([{ name: 'Education and ed-tech', group: 'Top' }, { name: 'Animal care and welfare', group: 'Top' }, { name: 'Standards bodies', group: 'Preferred' }]));
        if (url.includes('runs%2Findex.json')) return new Response(JSON.stringify(indexRuns));
        if (url.includes('report.json')) return new Response(JSON.stringify(reportBody));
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

test('the runs list shows each run and the unfiled history as text', async () => {
    open('/runs');
    const row = (await screen.findByRole('link', { name: '2026-11-16-culture-0123' })).closest('tr')!;
    expect(within(row).getByText('18 min')).toBeInTheDocument();
    expect(within(row).getByText('Claude, reviewed by Codex')).toBeInTheDocument();
    expect(await screen.findByText('2026-10-01 old search')).toBeInTheDocument();
    expect(screen.getByText('Looked at Acme; not remote.')).toBeInTheDocument();
});

test('a missing unfiled history shows no section', async () => {
    unfiled = '';
    open('/runs');
    await screen.findByRole('link', { name: '2026-11-16-culture-0123' });
    expect(screen.queryByText('Unfiled history')).toBeNull();
    unfiled = '{"heading":"h","text":"t"}\n';
});

test('older and newer buttons change the run in the URL', async () => {
    const router = open('/runs/2026-11-15-daily-1648?tab=skipped');
    await screen.findByRole('tab', { name: /Skipped/ });
    await userEvent.click(screen.getByRole('button', { name: 'Older run' }));
    expect(router.state.location.pathname).toBe('/runs/2026-11-14-daily');
    expect(router.state.location.search).toBe('?tab=skipped');
    expect(screen.getByRole('button', { name: 'Older run' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Newer run' }));
    await userEvent.click(screen.getByRole('button', { name: 'Newer run' }));
    expect(router.state.location.pathname).toBe('/runs/2026-11-16-culture-0123');
});

test('leads link to the company and, when a posting matches, the job', async () => {
    open('/runs/2026-11-16-culture-0123');
    expect(await screen.findByRole('link', { name: 'Ferrule Computer' })).toHaveAttribute('href', '/companies/ferrule');
    expect(screen.getByRole('link', { name: 'Head of Operations' })).toHaveAttribute('href', '/jobs/p9');
});

test('tabs switch lists and keep the choice in the URL', async () => {
    const router = open('/runs/2026-11-16-culture-0123');
    await userEvent.click(await screen.findByRole('tab', { name: /Skipped/ }));
    expect(router.state.location.search).toBe('?tab=skipped');
    expect(screen.getByText('Onsite role')).toBeInTheDocument();
});

test('a new-shape change shows from and to per field with Undo; an old-shape change is read-only', async () => {
    open('/runs/2026-11-16-culture-0123?tab=changes');
    const li = (await screen.findByRole('link', { name: 'Ferrule Computer' })).closest('li')!;
    expect(within(li).getByText('Good → Strong')).toBeInTheDocument();
    await userEvent.click(within(li).getByRole('button', { name: 'Undo' }));
    expect(posts).toEqual([{ type: 'undo', run: '2026-11-16-culture-0123', company: 'Ferrule Computer' }]);
    const old = screen.getByText('Old Co').closest('li')!;
    expect(within(old).queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(within(old).getByText('From before the redesign')).toBeInTheDocument();
});

test('Runs: an empty list and a failed load say different things', async () => {
    const normal = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (url.includes('runs%2Findex.json') ? new Response('[]') : normal(url, init))));
    const first = open('/runs');
    expect(await screen.findByText('No runs yet. Start one from the bar above.')).toBeInTheDocument();
    first.dispose();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    open('/runs');
    expect((await screen.findAllByText("Couldn't load this. Reload to try again.")).length).toBeGreaterThan(0);
});

test('a find nobody reviewed is tagged Unreviewed; reviewed or old finds are not', async () => {
    reportBody = { ...report, leads: [{ ...lead, key: 'a', foundBy: 'claude', reviewed: false }, { ...lead, key: 'b', company: 'Other Co', reviewed: true }, { ...lead, key: 'c', company: 'Third Co' }] };
    open('/runs/2026-11-16-culture-0123');
    await screen.findByText('Other Co');
    expect(screen.getAllByText('Unreviewed')).toHaveLength(1);
});


const card = (label: string) => screen.findByRole('article', { name: label });
const press = async (label: string, name: string) => { await userEvent.click(within(await card(label)).getByRole('button', { name })); };
// Opens the Run with other models… dialog for one search.
const other = async (label: string) => {
    open('/searches');
    await press(label, 'Customize…');
    return screen.findByRole('dialog', { name: `Run ${label}` });
};
const start = () => userEvent.click(screen.getByRole('button', { name: 'Start' }));
const pick = async (name: string, option: string | RegExp) => {
    await userEvent.click(screen.getByRole('combobox', { name }));
    await userEvent.click(await screen.findByRole('option', { name: option }));
};

test('the header links to Searches and has no run form', async () => {
    open('/runs');
    expect(await screen.findByRole('link', { name: 'Searches' })).toHaveAttribute('href', '/searches');
    expect(screen.queryByRole('button', { name: 'Start run' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Workflow to start' })).toBeNull();
});

test('the bar alone does not refetch activity within 20s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
        const calls = () => vi.mocked(fetch).mock.calls.filter(([u]) => u === '/api/activity').length;
        open('/runs');
        await waitFor(() => expect(calls()).toBe(1));
        await vi.advanceTimersByTimeAsync(25000);
        expect(calls()).toBe(1);
    } finally {
        vi.useRealTimers();
    }
});

test('the page shows every search with what it does, its schedule and models', async () => {
    open('/searches');
    for (const l of ['Find new roles', 'Review tracked companies', 'Find careers links', 'Find good-culture employers', 'Search by industry', 'Weekly record check', 'Sweep job boards', 'Find boards behind careers pages']) {
        expect(within(await card(l)).getByRole('button', { name: 'Run' })).toBeInTheDocument();
    }
    const daily = await card('Find new roles');
    expect(daily).toHaveTextContent('Models search the web for roles that fit your profile.');
    expect(daily).toHaveTextContent('Runs Mon/Wed/Fri 6am');
    expect(daily).toHaveTextContent('Claude and Codex, reviewing each other');
    expect(await card('Find careers links')).toHaveTextContent('Runs only when you start it');
    expect(await card('Sweep job boards')).toHaveTextContent('Runs daily 11pm and 11am');
    expect(await card('Triage new board roles')).toHaveTextContent('Runs daily 11pm and 11am');
});

test('Fill in company info is off until a fit level is set', async () => {
    open('/searches');
    const fill = await card('Fill in company info');
    expect(fill).toHaveTextContent('Off.');
    expect(within(fill).getByRole('button', { name: 'Run' })).toBeDisabled();
});

test('Fill in company info counts the companies missing info and runs', async () => {
    autoFillFit = 4;
    open('/searches');
    const fill = await card('Fill in company info');
    await waitFor(() => expect(fill).toHaveTextContent('1 company missing info, fit 4 and up'));
    await press('Fill in company info', 'Run');
    expect(posts).toEqual([{ type: 'run', workflow: 'auto-fill' }]);
});

test('a model search lists its last three runs with leads, each linked to its report', async () => {
    indexRuns = [...runs, { run: '2026-11-13-daily', workflow: 'daily', counts: { leads: 9 } }, { run: '2026-11-12-daily', workflow: 'daily', counts: { leads: 7 } }];
    open('/searches');
    const daily = await card('Find new roles');
    await waitFor(() => expect(daily).toHaveTextContent('Last run · Nov 15 at 11:48am'));
    expect(daily).toHaveTextContent('Done 4 leads');
    expect(within(daily).getAllByRole('link', { name: 'Report' }).map((a) => a.getAttribute('href')))
        .toEqual(['/runs/2026-11-15-daily-1648', '/runs/2026-11-14-daily', '/runs/2026-11-13-daily']);
    expect(await card('Weekly record check')).toHaveTextContent('No runs yet');
});

test('a run where a searcher failed says so', async () => {
    indexRuns = [{ run: '2026-11-15-daily-1648', workflow: 'daily', counts: { leads: 1 }, models: { claude: { status: 'ok' }, codex: { status: 'failed' } } }];
    open('/searches');
    await waitFor(async () => expect(await card('Find new roles')).toHaveTextContent('1 lead · 1 searcher failed'));
});

test('a sole searcher that is also the default reviewer shows no review', async () => {
    registry.defaults = { ...baseDefaults, search: { searchers: ['qwen'], reviewer: 'qwen' } };
    open('/searches');
    await waitFor(async () => expect(await card('Find new roles')).toHaveTextContent('Qwen, no review'));
});

test('Run posts the workflow and shows the toast', async () => {
    open('/searches');
    await press('Find new roles', 'Run');
    expect(await screen.findByText('Run started. Progress shows in the bar.')).toBeInTheDocument();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily' }]);
});

test('single-model searches name their model: the workflow default, else the general one', async () => {
    registry.defaults = { ...baseDefaults, searches: { triage: { searchers: ['qwen'], reviewer: 'none' } } };
    open('/searches');
    const triage = await card('Triage new board roles');
    await waitFor(() => expect(triage).toHaveTextContent('Uses Qwen'));
    expect(await card('Tune search rules')).toHaveTextContent('Uses Claude');
    expect(await card('Sweep job boards')).not.toHaveTextContent('Uses');
});

test('script searches have no models line or Customize button; Run posts their workflow', async () => {
    open('/searches');
    const sweep = await card('Sweep job boards');
    expect(sweep).not.toHaveTextContent('Claude');
    expect(sweep).toHaveTextContent('Then triage');
    expect(sweep).not.toHaveTextContent('Script only');
    expect(await card('Find boards behind careers pages')).toHaveTextContent('Script only');
    expect(await card('Triage new board roles')).not.toHaveTextContent('Script only');
    expect(within(sweep).queryByRole('button', { name: 'Customize…' })).toBeNull();
    await press('Sweep job boards', 'Run');
    await waitFor(() => expect(posts).toEqual([{ type: 'run', workflow: 'sweep' }]));
});

test('script searches list their runs from the activity list, the newest with its summary', async () => {
    const run = { status: 'completed', conclusion: 'success', updatedAt: '2026-11-18T16:05:00Z' };
    activityRuns = [
        { ...run, id: 1, workflow: 'sweep', createdAt: '2026-11-18T16:00:00Z', url: 'https://github.com/o/r/actions/runs/1', summary: '12 boards · 3 new roles' },
        { ...run, id: 2, workflow: 'sweep', conclusion: 'failure', createdAt: '2026-11-18T04:00:00Z', url: 'https://github.com/o/r/actions/runs/2', summary: 'older summary' },
        { ...run, id: 3, workflow: 'sweep', status: 'in_progress', conclusion: null, createdAt: '2026-11-19T04:00:00Z', url: 'x' },
    ];
    open('/searches');
    const sweep = await card('Sweep job boards');
    await waitFor(() => expect(sweep).toHaveTextContent(/Last run · (yesterday|Nov 18) at 11am/));
    expect(sweep).toHaveTextContent('Done 12 boards · 3 new roles');
    expect(sweep).toHaveTextContent('Failed');
    expect(sweep).not.toHaveTextContent('older summary');
    expect(within(sweep).getAllByRole('link', { name: 'On GitHub' }).map((a) => a.getAttribute('href')))
        .toEqual(['https://github.com/o/r/actions/runs/1', 'https://github.com/o/r/actions/runs/2']);
    expect(await card('Find boards behind careers pages')).toHaveTextContent('No runs yet');
});

test('a running search shows it and still offers Run', async () => {
    statusRuns = [{ workflow: 'search', title: 'search vertical (preferred)', status: 'in_progress' }, { workflow: 'triage', title: 'triage', status: 'queued' }];
    open('/searches');
    await waitFor(async () => expect(await card('Search preferred industries')).toHaveTextContent('Running'));
    expect(await card('Search by industry')).not.toHaveTextContent('Running');
    expect(await card('Triage new board roles')).toHaveTextContent('Waiting for your PC');
    await press('Search preferred industries', 'Run');
    await waitFor(() => expect(posts).toEqual([{ type: 'run', workflow: 'vertical', topic: '@Preferred' }]));
});

test('Run with other models opens a titled dialog; an untouched Start sends only the workflow', async () => {
    await other('Find new roles');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily' }]);
});

test('a workflow with its own default starts and summarizes from it', async () => {
    registry.defaults = { ...baseDefaults, searches: { culture: { searchers: ['qwen'], reviewer: 'codex' } } };
    open('/searches');
    await waitFor(async () => expect(await card('Find good-culture employers')).toHaveTextContent('Qwen, reviewed by Codex'));
    expect(await card('Find new roles')).toHaveTextContent('Default: Claude and Codex');
    await press('Find good-culture employers', 'Customize…');
    await screen.findByRole('dialog', { name: 'Run Find good-culture employers' });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Qwen' })).toBeChecked());
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'culture' }]);
});

test('a vertical run sends the ticked verticals; other workflows show no picker', async () => {
    await other('Find new roles');
    expect(screen.queryByText(/Pick verticals/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await press('Search by industry', 'Customize…');
    await userEvent.click(await screen.findByText(/Pick verticals/));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Education and ed-tech' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Animal care and welfare' }));
    await userEvent.keyboard('{Escape}');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'vertical', topic: 'Education and ed-tech; Animal care and welfare', each: true }]);
});

test('a third searcher and a named reviewer send searchers and reviewer', async () => {
    await other('Find new roles');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Qwen' }));
    await pick('Reviewer', 'Codex');
    expect(screen.getByRole('note')).toHaveTextContent('Uses Claude, Codex and Qwen.');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily', searchers: ['claude', 'codex', 'qwen'], reviewer: 'codex' }]);
});

test('three searchers reviewing each other: the note says only solo finds are reviewed', async () => {
    await other('Find new roles');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Qwen' }));
    expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('Each other');
    expect(screen.getByRole('note')).toHaveTextContent('Uses Claude, Codex and Qwen. A find only one model made is reviewed by the others.');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily', searchers: ['claude', 'codex', 'qwen'] }]);
});

test('the last searcher cannot be unticked, nor one that would leave the reviewer searching alone', async () => {
    await other('Find new roles');
    await pick('Reviewer', 'Codex');
    expect(screen.getByRole('checkbox', { name: 'Claude' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('checkbox', { name: 'Codex' })).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Codex' }));
    expect(screen.getByRole('checkbox', { name: 'Claude' })).toHaveAttribute('aria-disabled', 'true');    // too small for a search: shown, disabled, with the reason
    expect(screen.getByRole('checkbox', { name: /Tiny.*context too small/ })).toHaveAttribute('aria-disabled', 'true');
});

test('with a default reviewer, picking no reviewer sends reviewer none', async () => {
    registry.defaults = { ...baseDefaults, search: { searchers: ['claude', 'codex'], reviewer: 'qwen' } };
    await other('Find new roles');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('Qwen'));
    await pick('Reviewer', 'None (no review)');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily', reviewer: 'none' }]);
});

test('with a default reviewer, picking Each other sends reviewer each', async () => {
    registry.defaults = { ...baseDefaults, search: { searchers: ['claude', 'codex'], reviewer: 'qwen' } };
    await other('Find new roles');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('Qwen'));
    await pick('Reviewer', 'Each other');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily', reviewer: 'each' }]);
});

test('default reviewer none: starts on None, says nothing reviews, sends nothing extra', async () => {
    registry.defaults = { ...baseDefaults, search: { searchers: ['claude', 'codex'], reviewer: 'none' } };
    await other('Find new roles');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('None (no review)'));
    expect(screen.getByRole('note')).toHaveTextContent('Uses Claude and Codex. Nothing reviews the finds.');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily' }]);
});

test('default reviewer null: picking None sends none', async () => {
    await other('Find new roles');
    await pick('Reviewer', 'None (no review)');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily', reviewer: 'none' }]);
});

test('one searcher: Reviewer shows None, sends only searchers, and Each other is not offered', async () => {
    await other('Find new roles');
    await pick('Reviewer', 'Each other');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Codex' }));
    expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('None (no review)');
    expect(screen.getByRole('note')).toHaveTextContent('Uses Claude. Nothing reviews the finds.');
    await userEvent.click(screen.getByRole('combobox', { name: 'Reviewer' }));
    await screen.findByRole('option', { name: 'None (no review)' });
    expect(screen.queryByRole('option', { name: /Each other/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await start();
    expect(posts).toEqual([{ type: 'run', workflow: 'daily', searchers: ['claude'] }]);
});

test('two searchers with no named reviewer: the Reviewer reads Each other', async () => {
    await other('Find new roles');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('Each other'));
});

test('the sole searcher cannot also be the reviewer, and models that cannot run are not offered', async () => {
    await other('Find new roles');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Codex' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Reviewer' }));
    expect(await screen.findByRole('option', { name: 'Claude' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: 'Codex' })).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('option', { name: /Switched off|Gone/ })).toBeNull();
    // too small for a search: shown, disabled, with the reason
    expect(screen.getByRole('option', { name: /Tiny.*context too small/ })).toHaveAttribute('aria-disabled', 'true');
});

test('a default reviewer that is also the sole searcher is not used', async () => {
    registry.defaults = { ...baseDefaults, search: { searchers: ['qwen'], reviewer: 'qwen' } };
    await other('Find new roles');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Qwen' })).toBeChecked());
    expect(screen.getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('None (no review)');
    await start();
    // The server cleans that default to no review too, so nothing extra is sent.
    expect(posts).toEqual([{ type: 'run', workflow: 'daily' }]);
});

test('finder shows the model label for a registry id, and every finder of a joint find', async () => {
    const normal = fetch;
    const qwenReport = { ...report, labels: { qwen: 'Qwen' }, leads: [{ ...lead, foundBy: 'qwen', opinions: { qwen: { verdict: 'Good', note: 'ok' } } }, { ...lead, key: 'j', foundBy: 'claude+codex+qwen' }], nearMisses: [] };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (url.includes('report.json') ? new Response(JSON.stringify(qwenReport)) : normal(url, init))));
    open('/runs/2026-11-16-culture-0123');
    expect(await screen.findByText('Qwen')).toBeInTheDocument();
    expect(screen.getByText('Claude, Codex and Qwen')).toBeInTheDocument();
});

test('the status bar names any model that is searching or reviewing, and tolerates a missing status', async () => {
    const normal = fetch;
    const runsNow = [{ workflow: 'search', title: 'daily', status: 'in_progress', step: 'search (qwen)' }, { workflow: 'search', title: 'tracked', status: 'in_progress', step: 'review (codex)' },
        { workflow: 'ask', title: 'ask Acme', status: 'in_progress', step: 'run ( claude codex)' }];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (url === '/api/status' ? new Response(JSON.stringify({ runs: runsNow })) : normal(url, init))));
    open('/runs');
    await userEvent.click(await screen.findByRole('button', { name: '3 running' })); // the cards start collapsed
    expect(await screen.findByText(/Qwen is searching/)).toBeInTheDocument();
    expect(screen.getByText(/Codex is reviewing/)).toBeInTheDocument();
    expect(screen.getByText(/Claude and Codex are working/)).toBeInTheDocument();
});

test('the runs list counts how the search did on jobs added by hand', async () => {
    const was = ferrule.jobs;
    ferrule.jobs = {
        a: { state: 'saved', role: 'A', leadKey: 'a', at: '', coverage: 'unseen' },
        b: { state: 'saved', role: 'B', leadKey: 'b', at: '', coverage: 'unseen' },
        c: { state: 'saved', role: 'C', leadKey: 'c', at: '', coverage: 'filtered' },
        d: { state: 'saved', role: 'D', leadKey: 'd', at: '' },
    };
    open('/runs');
    expect(await screen.findByText('Jobs you added by hand: 3. 2 the search never saw, 1 your sweep filter dropped.')).toBeInTheDocument();
    ferrule.jobs = was;
});

test('Directed lists each directed search by its direction, newest open, and starts one from the box', async () => {
    indexRuns = [
        { run: '2026-11-22-directed-100000', workflow: 'directed', topic: 'Staff graphics roles at CAD vendors', finishedAt: '2026-11-22T10:20:00Z', counts: { leads: 1 } },
        ...runs,
        { run: '2026-11-13-directed-100000', workflow: 'directed', topic: 'Older direction', finishedAt: '2026-11-13T10:20:00Z', counts: { leads: 0 } },
    ];
    open('/directed');
    const newest = await screen.findByRole('button', { name: 'Staff graphics roles at CAD vendors' });
    expect(newest).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('link', { name: 'Head of Operations' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Older direction' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('2026-11-16-culture-0123')).toBeNull();
    await userEvent.type(screen.getByLabelText('What to search for'), 'Principal frontend, $300k+');
    await userEvent.click(screen.getByRole('button', { name: 'Start search' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'run', workflow: 'directed', topic: 'Principal frontend, $300k+' }]));
});

test('Status: a finished search shows its counts and links to its run; other runs have no link', async () => {
    indexRuns = [{ run: '2026-11-15-daily-1648', workflow: 'daily', ghUrl: 'https://github.com/o/r/actions/runs/777', counts: { leads: 4, nearMisses: 2, changes: 0 } }];
    const done = { status: 'completed', conclusion: 'success', createdAt: '2026-11-15T16:48:00Z', updatedAt: '2026-11-15T16:50:00Z', workflow: 'search' };
    activityRuns = [{ ...done, id: 777, title: 'search daily', url: 'https://github.com/o/r/actions/runs/777' }, { ...done, id: 778, title: 'sweep', url: 'https://github.com/o/r/actions/runs/778' }];
    open('/status');
    expect(await screen.findByText('4 leads · 2 near-misses · 0 changes')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Details' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/runs/2026-11-15-daily-1648');
});
