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
args=(-f name=web -F active=true -f 'events[]=workflow_run' -f 'events[]=workflow_job' -f "config[url]=$url" -f config[content_type]=json -f "config[secret]=$secret")
id=$(gh api "repos/$repo/hooks" --jq ".[] | select(.config.url == \"$url\") | .id")
if [ -n "$id" ]; then gh api -X PATCH "repos/$repo/hooks/$id" "${args[@]}" >/dev/null; else gh api "repos/$repo/hooks" "${args[@]}" >/dev/null; fi

echo "== Deploying so the page uses it"
pnpm run deploy
echo "Done. GitHub > Settings > Webhooks > Recent Deliveries should show green ticks after the next run."
