import { makeGithub } from '../lib/github.js';
import { handleActivity } from '../lib/handlers.js';
import { cached } from '../lib/ghCache.js';
import { activityFromDb } from '../lib/ghRuns.js';

// With the webhook set up (GITHUB_WEBHOOK_SECRET), runs come from D1; until then, from GitHub.
export const onRequestGet = ({ request, env }) => {
    const gh = makeGithub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO });
    return env.GITHUB_WEBHOOK_SECRET ? activityFromDb({ db: env.DB, gh }) : cached(request, 'activity', 30, () => handleActivity({ gh, db: env.DB }));
};
