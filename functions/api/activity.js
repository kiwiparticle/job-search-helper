import { makeGithub } from '../lib/github.js';
import { handleActivity } from '../lib/handlers.js';
import { cached } from '../lib/ghCache.js';

export const onRequestGet = ({ request, env }) => cached(request, 'activity', 30, () => handleActivity({ gh: makeGithub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO }), db: env.DB }));
