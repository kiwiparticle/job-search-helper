import type { ActiveRun, ActivityRun } from './data';
import type { Application, KitMeta } from './model';

// Whole days from one YYYY-MM-DD date to another.
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// The browser's local date as YYYY-MM-DD.
export function localToday(now = new Date()): string {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// A YYYY-MM-DD date n days later.
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// Follow-ups sent since the stage last changed: a reply that moves it starts the count again.
const unanswered = (app: Application) => (app.followUps ?? []).filter((on) => on >= (app.stageOn ?? app.appliedOn));

// An open application is due a follow-up when its next-step date has come, or, with no date, a week after the stage changed or the last follow-up.
export function needsFollowUp(app: Application, today: string): boolean {
    if (app.outcome !== 'applied') return false;
    if (app.next?.on) return app.next.on <= today;
    return daysBetween(unanswered(app).at(-1) ?? app.stageOn ?? app.appliedOn, today) >= 7;
}

// Two follow-ups and another week of silence: time to close it, not to write a third.
export const noReply = (app: Application, today: string) => needsFollowUp(app, today) && !app.next?.on && unanswered(app).length >= 2;

// Where a job's application kit stands. A kit run still going wins over an older kit for the same posting.
// `finished`: recent runs, newest first (useActivity). When the newest kit run for this job failed and left no kit, it
// reads `failed` with the run's link, so the page can say so and offer a rerun with pasted posting text.
export function kitStatus(company: string, role: string, postingId: string, kits: { name: string; meta: KitMeta }[], runs: ActiveRun[],
    { kitStartedAt, finished = [], now = Date.now() }: { kitStartedAt?: string; finished?: ActivityRun[]; now?: number } = {}): { state: 'drafting' | 'ready' | 'missing' | 'failed'; kit?: string; url?: string } {
    const title = `kit ${company} | ${role}`;
    if (runs.some((r) => r.title === title)) return { state: 'drafting' };
    const kit = kits.findLast((k) => k.meta.postingId === postingId);
    if (kit) return { state: 'ready', kit: kit.name };
    // GitHub takes a few seconds to list a new run: a kit started under 3 minutes ago still reads as drafting.
    if (kitStartedAt && now - Date.parse(kitStartedAt) < 180_000) return { state: 'drafting' };
    const last = finished.find((r) => r.title === title && r.status === 'completed');
    if (last && last.conclusion !== 'success') return { state: 'failed', url: last.url };
    return { state: 'missing' };
}
