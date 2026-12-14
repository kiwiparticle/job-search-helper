export const dataUrl = (path: string) => `/api/data?path=${encodeURIComponent(path)}`;

// Set while GitHub can't answer file reads: the newest read decides. AppBar's GithubNotice shows it.
export const notFound = (e: unknown) => (e as { status?: number })?.status === 404;

export type GithubTrouble = { stale: boolean; resetAt?: string } | null;
let trouble: GithubTrouble = null;
const listeners = new Set<() => void>();
export const githubTrouble = {
    get: () => trouble,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    set(next: GithubTrouble) {
        if (JSON.stringify(next) === JSON.stringify(trouble)) return;
        trouble = next;
        listeners.forEach((fn) => fn());
    },
};

async function data(path: string) {
    const res = await fetch(dataUrl(path));
    if (res.status === 502 || res.status === 503) {
        const body = await res.json().catch(() => ({}));
        githubTrouble.set({ stale: false, ...(body.resetAt && { resetAt: body.resetAt }) });
        throw new Error(body.error ?? `${path}: ${res.status}`);
    }
    if (!res.ok) throw Object.assign(new Error(`${path}: ${res.status}`), { status: res.status });
    githubTrouble.set(res.headers.has('x-stale') ? { stale: true } : null);
    return res;
}
export const getJson = async <T = any>(path: string): Promise<T> => (await data(path)).json();
export const getBlob = async (path: string) => (await data(path)).blob();
export const getText = async (path: string) => (await data(path)).text();

// Kit files come from D1, not GitHub: plain fetches that never touch the GitHub-trouble notice.
export const kitFileUrl = (key: string, name: string) => `/api/kit-file?key=${encodeURIComponent(key)}&name=${encodeURIComponent(name)}`;
async function plain(url: string) {
    const res = await fetch(url);
    if (!res.ok) throw Object.assign(new Error(`${url}: ${res.status}`), { status: res.status });
    return res;
}
export const apiText = async (url: string) => (await plain(url)).text();
export const apiBlob = async (url: string) => (await plain(url)).blob();

// A guard wants a yes before it will go ahead: ask, then resend with confirmed: true.
export class NeedsConfirm extends Error {}

export async function act(body: Record<string, unknown>) {
    const res = await fetch('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (res.status === 409 && out.needsConfirm) throw new NeedsConfirm(out.error);
    if (res.status === 409) throw new Error(out.error ?? 'Someone else changed this at the same moment. Reload and try again.');
    if (!res.ok) throw new Error(out.error ?? `Request failed (${res.status})`);
    return out;
}
