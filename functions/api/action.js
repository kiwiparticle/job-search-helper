import { makeGithub } from '../lib/github.js';
import { handleAction, checkActionRequest } from '../lib/handlers.js';
import { forget } from '../lib/ghCache.js';
import { noteDispatch } from '../lib/ghRuns.js';

export async function onRequestPost({ request, env }) {
    const refused = checkActionRequest(request);
    if (refused) return refused;
    let body;
    try { body = await request.json(); } catch { return new Response('Bad JSON', { status: 400 }); }
    const res = await handleAction(body, {
        gh: makeGithub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO,
            // Status reads gh_runs only with the webhook on.
            onDispatch: env.GITHUB_WEBHOOK_SECRET && ((w, i, run) => noteDispatch(env.DB, w, i, run)) }),
        db: env.DB,
    });
    if (res.ok) await forget(request, 'status', 'activity');
    return res;
}
