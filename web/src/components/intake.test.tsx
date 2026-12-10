import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';
import { ToastProvider } from '../toast';
import { IntakePanel } from './IntakePanel';

afterEach(() => vi.unstubAllGlobals());
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter><IntakePanel /></MemoryRouter></ToastProvider></QueryClientProvider>);

test('intake distinguishes source failures and shows pre-storage rejections with truncation notice', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url === '/api/intake' ? { runs: [{ run: 'sweep:2026-12-10', at: '2026-12-10', intake: { sources: [{ name: 'Example feed', status: 'failed', received: 0 }], rejected: [{ company: 'Acme', title: 'Programmer/Analyst III', url: 'https://example.com/job', source: 'Example feed', reason: 'excluded title' }], counts: { received: 100, rejected: 80, accepted: 20 }, truncated: true } }], more: true } : []))));
    wrap();
    expect(await screen.findByText('Example feed')).toBeInTheDocument();
    expect(screen.getByText('failed')).toBeInTheDocument();
    expect(screen.getByText(/Only a sample/)).toBeInTheDocument();
    expect(screen.getByText(/80 rejected/)).toBeInTheDocument();
    // Rejections remain inspectable without promoting anything to New.
    expect(screen.getByRole('button', { name: /Rejected listings/ })).toBeInTheDocument();
});

test('intake does not present a failed read as no rejected jobs', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 502 })));
    wrap();
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load intake records");
});
