import { makeGithub } from '../lib/github.js';
import { handleStatus } from '../lib/handlers.js';
import { cached } from '../lib/ghCache.js';
import { statusFromDb } from '../lib/ghRuns.js';

// With the webhook set up (GITHUB_WEBHOOK_SECRET), runs come from D1; until then, from GitHub.
export const onRequestGet = ({ request, env }) => {
    const gh = makeGithub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO });
    return env.GITHUB_WEBHOOK_SECRET ? statusFromDb({ db: env.DB, gh }) : cached(request, 'status', 30, () => handleStatus({ gh }));
};
