import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PlanUsage } from '../data';
import { checkedText, resetText } from '../usage';
import { UsageStrip } from './UsageStrip';

const now = new Date('2026-12-11T15:00:00Z'); // 10am in New York
const at = new Date(now.getTime() - 6 * 60000).toISOString();
const plans: PlanUsage[] = [
    { plan: 'glm', label: 'GLM', at, windows: [{ name: '5 h', left: 99, resetsAt: null }] },
    { plan: 'codex', label: 'Codex', at, windows: [{ name: '5 h', left: 37, resetsAt: '2026-12-11T19:38:00Z' }, { name: 'week', left: 10, resetsAt: '2026-12-11T14:00:00Z' }] },
    { plan: 'claude', label: 'Claude', at, windows: [{ name: '5 h', left: 0, resetsAt: '2026-12-11T18:10:00Z' }, { name: 'week', left: 49, resetsAt: '2026-12-12T14:00:00Z' }] },
];

beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(plans))));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const show = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><UsageStrip /></QueryClientProvider></MemoryRouter>);

test('wide line: plans in fixed order, low windows say when they come back, a passed reset reads full', async () => {
    show();
    const claude = await screen.findByText((_, el) => el?.classList.contains('usage-plan') === true && el.textContent!.startsWith('Claude'));
    expect(claude).toHaveTextContent('Claude 0% 5 h (back 1:10pm) · 49% week');
    expect(claude).toHaveClass('usage-out');
    const codex = claude.nextElementSibling!;
    expect(codex).toHaveTextContent('Codex 37% 5 h (back 2:38pm) · 100% week');
    expect(codex).toHaveClass('usage-low');
    expect(codex.nextElementSibling).toHaveTextContent('GLM 99% 5 h');
    expect(screen.getAllByText('checked 6 min ago')[0]).toBeInTheDocument();
});

test('phone line: lowest window per plan, opens to every window with its reset', async () => {
    show();
    const trigger = await screen.findByRole('button', { name: /Claude 0%.*Codex 37%.*GLM 99%/, hidden: true });
    await userEvent.click(trigger);
    expect(await screen.findByText('resets Sat 9am', { exact: false })).toBeInTheDocument();
});

test('reset and checked texts', () => {
    expect(resetText('2026-12-11T19:38:00Z', now)).toBe('2:38pm');
    expect(resetText('2026-12-12T14:00:00Z', now)).toBe('Sat 9am');
    expect(resetText('2026-12-25T14:00:00Z', now)).toBe('Dec 25');
    expect(checkedText([{ ...plans[0], at: new Date(now.getTime() - 3 * 3600000).toISOString() }, plans[1]], now)).toBe('checked 3 h ago');
});
