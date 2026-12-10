import { makeGithub } from '../lib/github.js';
import { handleToken } from '../lib/handlers.js';
import { cached } from '../lib/ghCache.js';

export const onRequestGet = ({ request, env }) => cached(request, 'token', 600, () => handleToken({ gh: makeGithub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO }) }));
