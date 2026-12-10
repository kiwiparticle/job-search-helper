import { handleHook } from '../lib/ghRuns.js';

// GitHub's repo webhook (workflow_run, workflow_job). No Access token: the middleware lets this path through, and the
// handler checks GitHub's signature. Cloudflare Access needs a Bypass app for this one path.
export const onRequestPost = ({ request, env }) => handleHook(request, { db: env.DB, secret: env.GITHUB_WEBHOOK_SECRET });
