import type { Company, Posting } from './model';

// Records as the API sends them. Tests override only what they care about.
export const posting = (o: Partial<Posting> = {}): Posting => ({
    id: 'p1', companyKey: 'x', leadKey: 'k', role: 'Staff Engineer', url: 'https://x.example/1', pay: '', modelSays: 'lead', wasLead: true, verdicts: {},
    disputed: false, firstRun: 'r1', lastRun: 'r1', posted: 'yes', postedCheckedAt: '', source: 'run', ...o,
});
export const company = (o: Partial<Company> = {}): Company => ({
    key: 'x', name: 'X Corp', aliases: [], stance: 'Watching', verdict: '', fingerprint: '', domain: '', awards: '', reason: '',
    recheckTrigger: '', website: '', size: '', funding: '', facts: '', lastChecked: '', rolesSkipped: [], jobs: {}, applications: [], proposals: [], events: [], ...o,
});

// A list as the JSON Lines the read endpoints send.
export const lines = (list: unknown[]) => list.map((r) => `${JSON.stringify(r)}\n`).join('');

type ApiData = { companies?: unknown[]; postings?: unknown[]; tune?: unknown[]; supplement?: unknown[]; status?: unknown[]; activity?: unknown[]; files?: Record<string, unknown> };
// What the API answers for the endpoints most pages read, in the shapes the server sends. `files` are repo files by
// name; a string is sent as it is. A test file answers its own endpoints first and ends with this.
export function apiAnswer(url: string, { status, activity, files = {}, ...rows }: ApiData): Response {
    const list = rows[url.match(/^\/api\/(companies|postings|tune|supplement)$/)?.[1] as keyof typeof rows];
    if (list) return new Response(lines(list));
    const runs = url === '/api/status' ? status : url === '/api/activity' ? activity : undefined;
    if (runs) return new Response(JSON.stringify({ runs }));
    const file = Object.entries(files).find(([name]) => url.includes(encodeURIComponent(name)))?.[1];
    return new Response(file === undefined ? '[]' : typeof file === 'string' ? file : JSON.stringify(file));
}
