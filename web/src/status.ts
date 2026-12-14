import type { ActiveRun, ActivityRun } from './data';
import type { ModelRun, RunSummary } from './model';

const DAY = 24 * 3600_000;

// What the bar's Status link shows: runs going, else failures from the last day not yet seen, else nothing.
// A finished run's searchers that did not finish ok: [id, outcome]. The run itself still counts as done on GitHub.
export const failedSearchers = (models: Record<string, ModelRun> | undefined) =>
    Object.entries(models ?? {}).filter(([, m]) => m.status && m.status !== 'ok');

// Search runs finished after `since` whose searchers did not all finish ok and not marked seen (`dismissed`, from useSeen), newest first.
export const runsWithFailedSearchers = (runs: RunSummary[] | undefined, since: number, dismissed: string[] = []) =>
    (runs ?? []).filter((r) => failedSearchers(r.models).length && r.finishedAt && Date.parse(r.finishedAt) > since && !dismissed.includes(r.run))
        .sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!));

// What the bar's Status link shows: runs going, else failures from the last day not yet seen (a GitHub run that
// failed, or a search run where a searcher failed), else nothing.
export function statusState(active: ActiveRun[], activity: ActivityRun[] | undefined, seenAt: string | null, runs?: RunSummary[], dismissed: string[] = []): { kind: 'idle' | 'running' | 'failed'; count: number } {
    if (active.length) return { kind: 'running', count: active.length };
    const since = Math.max(Date.now() - DAY, seenAt ? Date.parse(seenAt) : 0);
    const count = (activity ?? []).filter((r) => r.conclusion === 'failure' && Date.parse(r.updatedAt) > since).length
        + runsWithFailedSearchers(runs, since, dismissed).length;
    return count ? { kind: 'failed', count } : { kind: 'idle', count: 0 };
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
// What to say while GitHub can't answer: kept copies are showing, or nothing could load.
export function githubNotice(t: { stale: boolean; resetAt?: string }): string {
    const back = t.resetAt ? `GitHub's hourly limit is used up until ${clock(t.resetAt)}.` : "GitHub isn't answering right now.";
    return t.stale ? `${back} Kit files show the last copy saved, which may be out of date. Runs can't start until then.`
        : `${back} Kit files and run buttons won't work until then. Companies, jobs and postings still load.`;
}

// The page's GitHub token, from /api/token. Expired or refused: runs can't start; near expiry: renew it soon.
export type TokenState = { status: number; expires: string | null; resetAt?: string };
const RENEW = 'To fix it, regenerate the token at github.com/settings/personal-access-tokens. Then, in your repo, run npx wrangler pages secret put GITHUB_TOKEN and pnpm run deploy.';
export function tokenNotice(t: TokenState | undefined, now = Date.now()): { level: 'bad' | 'warn'; text: string } | null {
    if (!t) return null;
    if (t.status === 429) return { level: 'warn', text: githubNotice({ stale: false, resetAt: t.resetAt }) };
    if (t.status === 401) return { level: 'bad', text: `Your GitHub token has expired or was turned off, so searches can't start. ${RENEW}` };
    if (t.status === 403 || t.status === 404) return { level: 'bad', text: `Your GitHub token can't reach your repo, so searches can't start. Give it access to the repo, with Actions and Contents set to read and write.` };
    if (!t.expires) return null;
    const days = Math.ceil((Date.parse(t.expires) - now) / DAY);
    return days <= 14 ? { level: 'warn', text: `Your GitHub token runs out in ${days} day${days === 1 ? '' : 's'}. ${RENEW}` } : null;
}
