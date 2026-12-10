import { makeGithub } from '../lib/github.js';
import { handleStatus } from '../lib/handlers.js';
import { cached } from '../lib/ghCache.js';

export const onRequestGet = ({ request, env }) => cached(request, 'status', 30, () => handleStatus({ gh: makeGithub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO }) }));
