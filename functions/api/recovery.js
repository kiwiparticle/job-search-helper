import { handleRecoveryStatus } from '../lib/recoveryStatus.js';
import { makeGithub } from '../lib/github.js';
import { cached } from '../lib/ghCache.js';

export const onRequestGet = ({ request, env }) => cached(request, 'recovery', 5, () => handleRecoveryStatus({
    db: env.DB,
    gh: env.GITHUB_WEBHOOK_SECRET ? undefined : makeGithub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO }),
}));
