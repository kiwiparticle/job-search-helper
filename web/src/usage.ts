import type { PlanUsage, UsageWindow } from './data';
import { clockText } from './format';

const ORDER = ['claude', 'codex', 'gemini', 'glm'];
export const LOW = 40; // % left under which a plan shows amber

// A window whose reset has passed since the check is full again.
export const leftNow = (w: UsageWindow, now = new Date()): number =>
    w.resetsAt && Date.parse(w.resetsAt) <= now.getTime() ? 100 : w.left;

export const lowest = (p: PlanUsage, now = new Date()): number => Math.min(...p.windows.map((w) => leftNow(w, now)));

export const level = (left: number): '' | 'low' | 'out' => (left <= 0 ? 'out' : left < LOW ? 'low' : '');

export const sortPlans = (plans: PlanUsage[]): PlanUsage[] =>
    [...plans].sort((a, b) => (ORDER.indexOf(a.plan) + 1 || 99) - (ORDER.indexOf(b.plan) + 1 || 99));

// "2:38pm" today, "Fri 9am" within a week, "Dec 20" after that.
export function resetText(at: string | null, now = new Date()): string {
    if (!at) return '';
    const t = new Date(at);
    if (t.toDateString() === now.toDateString()) return clockText(t);
    if (t.getTime() - now.getTime() < 6 * 86400000) return `${t.toLocaleDateString('en-US', { weekday: 'short' })} ${clockText(t)}`;
    return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// "checked 6 min ago" from the oldest check, so a plan that stopped updating shows its age.
export function checkedText(plans: PlanUsage[], now = new Date()): string {
    const min = Math.floor((now.getTime() - Math.min(...plans.map((p) => Date.parse(p.at)))) / 60000);
    return min < 1 ? 'checked just now' : min < 60 ? `checked ${min} min ago` : min < 1440 ? `checked ${Math.floor(min / 60)} h ago` : `checked ${Math.floor(min / 1440)} days ago`;
}
