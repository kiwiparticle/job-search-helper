#!/usr/bin/env bash
# Owner's install only: pull engine updates, test, push, deploy.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

git remote get-url upstream >/dev/null 2>&1 || {
    echo "No 'upstream' remote. Add it: git remote add upstream https://github.com/kiwiparticle/job-search-helper.git" >&2
    exit 1
}
[ "$(git symbolic-ref --short HEAD 2>/dev/null)" = main ] || {
    echo "Not on branch main; refusing." >&2
    exit 1
}
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "Uncommitted changes to tracked files; commit them first." >&2
    exit 1
fi

before=$(git rev-parse HEAD)
echo '== Pulling engine updates'
git fetch origin
git pull --no-rebase --no-edit origin main
git fetch upstream
git pull --no-rebase --no-edit upstream main
# Engine code is made in the engine repo and arrives here only through this merge. Any difference now is a change
# committed straight to this repo: it never reached the engine and will conflict on a later sync.
drift=$(git diff --name-only upstream/main HEAD -- lib bin functions web prompts test dev db templates examples .github CLAUDE.md package.json pnpm-lock.yaml vite.config.ts)
if [ -n "$drift" ]; then
    echo "== Warning: these engine files differ from the engine. Make the change in the engine repo, push it, then sync again:" >&2
    echo "$drift" | sed 's/^/  /' >&2
fi
if ! git diff --quiet "$before" HEAD -- pnpm-lock.yaml; then
    pnpm install --frozen-lockfile
fi
echo '== Running tests (about a minute)'
pnpm test || {
    echo "Tests failed. The merge is local and unpushed: fix and rerun, or undo this run with git reset --hard $before." >&2
    exit 1
}
echo '== Tests passed. Pushing'
git pull --no-rebase --no-edit origin main # the runner and page commit here too
git push origin HEAD:main
echo '== Deploying'
pnpm run deploy
