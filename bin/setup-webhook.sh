#!/usr/bin/env bash
# One-time setup for the GitHub webhook that feeds Status (functions/lib/ghRuns.js). Run in your own repo, in your terminal.
# Before it: in Cloudflare Zero Trust, add an Access app for <your domain>/api/github-hook with a Bypass policy (Everyone).
# usage: bin/setup-webhook.sh https://<your page domain>
set -euo pipefail
base=${1:?usage: bin/setup-webhook.sh https://<your page domain>}
url="${base%/}/api/github-hook"
repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)

echo "== Creating the gh_runs table (other tables are left as they are)"
npx wrangler d1 execute job-search --remote --file db/schema.sql

echo "== Setting the shared secret"
secret=$(openssl rand -hex 32)
printf %s "$secret" | npx wrangler pages secret put GITHUB_WEBHOOK_SECRET

echo "== Pointing $repo's webhook at $url"
# JSON body on stdin: older gh doesn't nest -f config[url]=... (GitHub then says "url cannot be blank").
body=$(URL="$url" SECRET="$secret" node -e 'console.log(JSON.stringify({ name: "web", active: true, events: ["workflow_run", "workflow_job"], config: { url: process.env.URL, content_type: "json", secret: process.env.SECRET } }))')
id=$(gh api "repos/$repo/hooks" --jq ".[] | select(.config.url == \"$url\") | .id")
if [ -n "$id" ]; then printf %s "$body" | gh api -X PATCH "repos/$repo/hooks/$id" --input - >/dev/null; else printf %s "$body" | gh api "repos/$repo/hooks" --input - >/dev/null; fi

echo "== Deploying so the page uses it"
pnpm run deploy
echo "Done. GitHub > Settings > Webhooks > Recent Deliveries should show green ticks after the next run."
