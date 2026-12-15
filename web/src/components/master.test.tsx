import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { lines } from '../test-fixtures';
import { routes } from '../routes';
import { ToastProvider } from '../toast';

const answer = (id: string, text: string, extra = {}) => ({ id, text, question: `Q ${id}?`, kit: 'acme-staff', at: `2026-12-0${id.length}T00:00:00Z`, status: 'open', ...extra });
const facts = [
    answer('a', 'Lighthouse I believe'),
    answer('bb', "Don't recall"),
    answer('ccc', 'Why Acme appeals'),
    answer('dddd', 'Loose answer'),
    answer('eeeee', 'Skipped.'),
    { id: 'tidy:T:1', tidy: 'master', from: ['a', 'bb'], text: 'Checked accessibility by hand.', section: 'Initech', conflict: 'One says Lighthouse, one does not recall.', at: 'T', status: 'proposed' },
    { id: 'tidy:T:2', tidy: 'kit', from: ['ccc'], text: '', why: 'Only Acme needs it.', at: 'T', status: 'proposed' },
    { id: 'tidy:T:3', tidy: 'drop', from: ['eeeee'], text: '', why: 'Says nothing.', at: 'T', status: 'proposed' },
];
let posted: Record<string, unknown>[] = [];
let runs: unknown[] = [];

beforeEach(() => {
    posted = [];
    runs = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') { posted.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ ok: true })); }
        if (url.startsWith('/api/supplement')) return new Response(lines(facts));
        if (url.includes('master-sections.json')) return new Response(JSON.stringify(['Initech', 'Projects']));
        if (url === '/api/status') return new Response(JSON.stringify({ runs }));
        if (url === '/api/activity') return new Response(JSON.stringify({ runs: [] }));
        if (url.startsWith('/api/companies') || url.startsWith('/api/postings')) return new Response('');
        return new Response('[]');
    }));
});
afterEach(() => vi.unstubAllGlobals());

const open = () => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/master'] })} /></ToastProvider>
    </QueryClientProvider>,
);

test('Master shows tidy proposals with their answers, flags a conflict, and hides covered answers from the waiting list', async () => {
    open();
    const list = (await screen.findByRole('heading', { name: /Tidy proposals/ })).nextElementSibling as HTMLElement;
    const [fold, kit, drop] = [...list.children] as HTMLElement[];
    expect(within(fold).getByRole('textbox')).toHaveValue('Checked accessibility by hand.');
    expect(within(fold).getByRole('note')).toHaveTextContent('Your answers differ: One says Lighthouse');
    for (const name of ['Add to master', 'Keep as one fact', 'Dismiss']) expect(within(fold).getByRole('button', { name })).toBeInTheDocument();
    expect(within(kit).getByText('Only Acme needs it.')).toBeInTheDocument();
    expect(within(kit).getByRole('button', { name: 'Only for their kit' })).toBeInTheDocument();
    expect(within(drop).getByRole('button', { name: 'Drop them' })).toBeInTheDocument();
    // Only the answer no proposal covers waits on its own.
    expect(screen.getByRole('heading', { name: /Waiting for a decision/ })).toHaveTextContent('1');
    expect(screen.getByRole('link', { name: /^Master resume\s*4$/ })).toBeInTheDocument();
});

test('Keep as one fact sends acceptTidy with the edited text; Tidy answers starts the run', async () => {
    open();
    const box = await screen.findByDisplayValue('Checked accessibility by hand.');
    fireEvent.change(box, { target: { value: 'Checked accessibility with keyboard testing.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Keep as one fact' }));
    await waitFor(() => expect(posted).toContainEqual({ type: 'acceptTidy', id: 'tidy:T:1', mode: 'fact', text: 'Checked accessibility with keyboard testing.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tidy answers' }));
    await waitFor(() => expect(posted).toContainEqual({ type: 'run', workflow: 'tidy' }));
});

test('a tidy run in progress disables the button and says Tidying', async () => {
    runs = [{ workflow: 'tidy-facts', title: 'tidy answers', status: 'in_progress' }];
    open();
    expect(await screen.findByRole('button', { name: 'Tidying…' })).toBeDisabled();
    expect(screen.getByText(/Tidying your answers/)).toBeInTheDocument();
});
