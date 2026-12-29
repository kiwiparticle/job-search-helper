#!/usr/bin/env bash
# usage: run-model.sh <registry id> <promptFile> <outDir> [statusFile]
# Always exits 0; the outcome goes to statusFile (ok | failed | auth) so the run can continue on one model.
set -uo pipefail
# The whole body is a function so bash has parsed all of it before the model starts: a model that edits this file
# in place cannot make bash run new bytes when the model returns.
main() {
model=$1; prompt_file=$2; out=$3; status=${4:-$out/status.txt}
# Why a run failed, in plain words, beside status.txt (the search finish shows it on the report and Status).
reason=$(dirname "$status")/reason.txt
rm -f "$reason"
repo=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$out"
log="$out/log-$model.txt"; usage_from=$log
info=$(node "$repo/bin/model-info.js" "$model") || { echo "unknown or disabled model $model" >&2; echo failed >"$status"; exit 0; }
IFS=$'\t' read -r runner mname ctx instr <<<"$info"
# model-info writes - for an empty field: a tab is IFS whitespace and would collapse empty fields.
[ "$mname" = - ] && mname=; [ "$ctx" = - ] && ctx=; [ "$instr" = - ] && instr=
# A trimmed context-<model>.json (written by route.js for a local model) wins over the shared context.json.
CONTEXT_FILE=${CONTEXT_FILE:-}
if [ -z "$CONTEXT_FILE" ] && [ -n "${RUN_DIR:-}" ]; then
  CONTEXT_FILE=$RUN_DIR/context.json
  [ -f "$RUN_DIR/context-$model.json" ] && CONTEXT_FILE=$RUN_DIR/context-$model.json
fi
export CONTEXT_FILE
export INSTRUCTIONS_FILE=${INSTRUCTIONS_FILE:-${instr:-instructions.md}}
# Fill {{NAME}} slots (env, then data/profile.json) first: the budget check measures the filled prompt.
if ! OUT="$out" MODEL="$model" REPO="$repo" node "$repo/bin/fill-prompt.js" "$prompt_file" >"$out/prompt.txt" 2>"$out/fill-error.txt"; then
  echo "$model refused: $(cat "$out/fill-error.txt")" >&2; echo failed >"$status"; echo "refused before starting: $(head -c 300 "$out/fill-error.txt")" >"$reason"; exit 0
fi
if [ -n "$ctx" ]; then
  case $INSTRUCTIONS_FILE in /*) inst_path=$INSTRUCTIONS_FILE ;; *) inst_path=$repo/$INSTRUCTIONS_FILE ;; esac
  check_files=("$out/prompt.txt" "$inst_path")
  [ -n "$CONTEXT_FILE" ] && [ -f "$CONTEXT_FILE" ] && check_files+=("$CONTEXT_FILE")
  node "$repo/bin/model-info.js" "$model" --check "${check_files[@]}" 2>"$out/refused.txt"
  # Fail closed: any nonzero exit (over budget, or a crash such as a missing file) refuses the launch.
  if [ $? -ne 0 ]; then echo "$model refused: $(cat "$out/refused.txt")" >&2; echo failed >"$status"; echo "refused before starting: $(head -c 300 "$out/refused.txt")" >"$reason"; exit 0; fi
  rm -f "$out/refused.txt"
fi
prompt=$(cat "$out/prompt.txt")
# Exa key: bin/set-exa-key.sh. A value with spaces is a mispaste, and a bad key fails every search; keyless works.
exa_file=${HOME:-}/.config/job-search/exa-key
[ -r "$exa_file" ] && export EXA_API_KEY=$(<"$exa_file")
[[ ${EXA_API_KEY:-} =~ [[:space:]] ]] && unset EXA_API_KEY
exa_url=https://mcp.exa.ai/mcp
# Without this, no-web claude runs write a python script to build their output, get blocked, and finish with no file.
[ "${NO_WEB:-}" = 1 ] && [ "$runner" = claude ] && prompt+=$'\n\nShell access here is read-only (grep, ls, cat, sed, head, wc, mkdir); python, node, jq and curl are blocked. Write every output file directly with the Write tool.'
# What the usage page groups by: the prompt's name, plus the search kind (search/vertical, review/tracked).
task=$(basename "$prompt_file" .md)${WORKFLOW:+/$WORKFLOW}
start=$(date +%s%3N)
# All runners share one user and /tmp: two runs that both pick /tmp/gen_out.py ran each other's scripts. Own folder per run.
scratch=$(mktemp -d "${RUNNER_TEMP:-/tmp}/scratch.XXXXXX"); export TMPDIR=$scratch
# A Sonnet ask cd'd into the out folder, found no master-resume.md there, and answered without it.
prompt+=$'\n\nRelative paths in this brief (instructions.md, master-resume.md, history.md, data/, runs/) are in the repo root, '"$repo"$', your working directory. If a file seems missing, look there before saying it is.'
case $runner in claude|codex) [ "${NO_WEB:-}" = 1 ] || prompt+=$'\n\nIf a page is blocked (bot check, 403, "Just a moment"), search Exa (web_search_exa) for the company and role: it returns page text it indexed earlier, which may be old.' ;; esac
case $runner in claude|codex) prompt+=$'\n\nPut any scratch file (scripts, notes) in '"$scratch"$', never in /tmp or the repo.' ;; esac

case $runner in
  claude)
    # Prompt goes on stdin: --add-dir is variadic and swallows a trailing prompt argument.
    # Runs from the repo so Claude picks up this repo's context, not the caller's. A registry `model` (sonnet, opus) picks the model.
    # NO_WEB=1 (re-check, follow-up): no web tools at all, so a run that should read only its files can't fetch a page.
    # Web runs may also script their own fetches (bin/jobs.py, curl): one call checks many boards, no helper agent.
    web="WebSearch,WebFetch,Bash(python3:*),Bash(curl:*),mcp__exa__web_search_exa,mcp__exa__web_fetch_exa,"; [ "${NO_WEB:-}" = 1 ] && web=""
    # claude fills ${EXA_API_KEY} in itself, so the key stays off the command line.
    mcp=; if [ -n "$web" ]; then
      mcp='{"mcpServers":{"exa":{"type":"http","url":"'$exa_url'"}}}'
      [ -n "${EXA_API_KEY:-}" ] && mcp=${mcp%'}}}'}',"headers":{"x-api-key":"${EXA_API_KEY}"}}}}'
    fi
    # Lean run: the prompt and instructions file are the whole brief. --setting-sources project drops the owner's
    # user hooks, plugins and output style; no MCP servers but Exa; no dev CLAUDE.md or auto-memory (DISABLE_* env).
    # Auto-compact at CLAUDE_COMPACT_WINDOW tokens (140k) so a long search stops re-reading 250k+ on every call;
    # candidates are saved one file each as they're screened (merged below), so a compaction loses none.
    # Page fetches run in web-fetch subagents; on Haiku they cost a fraction (they were ~half a Sonnet search's usage).
    # claude_cli <timeout> <log> [extra args]: the prompt comes in on stdin.
    claude_cli() {
      local limit=$1 to=$2; shift 2
      (cd "$repo" && CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_SUBAGENT_MODEL=${CLAUDE_SUBAGENT_MODEL:-haiku} \
      CLAUDE_CODE_AUTO_COMPACT_WINDOW=${CLAUDE_COMPACT_WINDOW:-140000} \
      timeout "$limit" claude -p ${mname:+--model "$mname"} "$@" --output-format json --effort medium --setting-sources project --strict-mcp-config ${mcp:+--mcp-config "$mcp"} \
      --allowedTools "${web}Read,Write,Edit,Bash(grep:*),Bash(ls:*),Bash(cat:*),Bash(sed:*),Bash(head:*),Bash(wc:*),Bash(mkdir:*),Bash(cd:*),Bash($repo/bin/page-count.sh:*)" \
      ${NO_WEB:+--disallowedTools "WebSearch,WebFetch"} \
      --add-dir "$out" "$scratch") >"$to" 2>&1
    }
    printf '%s' "$prompt" | claude_cli 50m "$log"
    rc=$?
    # One rewrite of thin write-ups, in the same session. Whatever happens to it, the search itself still counts as done.
    if [ $rc -eq 0 ] && [ "$(basename "$prompt_file")" = search.md ]; then
      again=$(node "$repo/bin/thin-reviews.js" "$out")
      sid=$(grep -o '"session_id":"[A-Za-z0-9-]*"' "$log" | tail -n 1 | cut -d'"' -f4)
      if [ -n "$again" ] && [ -n "$sid" ] && cp -r "$out/candidates" "$scratch/first"; then
        redone=failed
        printf '%s' "$again" | claude_cli 15m "$out/log-$model-rewrite.txt" --resume "$sid" && redone=ok
        node "$repo/bin/thin-reviews.js" "$out" "$scratch/first"
        # A resumed session reports its totals from the start (checked on claude 2.1.353), so this log covers both.
        [ $redone = ok ] && usage_from=$out/log-$model-rewrite.txt
        echo "$model rewrite of thin write-ups: $redone"
      fi
    fi ;;
  codex)
    # --search is a top-level flag; it must come before `exec`.
    # ponytail: NO_WEB covers claude and codex only; opencode and agy keep their web tools (local re-check is rare).
    search=--search; [ "${NO_WEB:-}" = 1 ] && search=
    exa=(); [ -n "$search" ] && exa=(-c "mcp_servers.exa.url=\"$exa_url\"" -c 'mcp_servers.exa.env_http_headers={"x-api-key"="EXA_API_KEY"}')
    timeout 50m codex $search exec "${exa[@]}" -s workspace-write -C "$repo" --add-dir "$out" --add-dir "$scratch" --skip-git-repo-check "$prompt" >"$log" 2>&1
    rc=$? ;;
  opencode)
    # Permissions are built per call with the real $out (UNVERIFIED env var name and syntax; see lib/opencodeConfig.js).
    OPENCODE_CONFIG_CONTENT=$(node "$repo/bin/opencode-config.js" "$repo" "$out") || { echo "opencode config failed" >&2; echo failed >"$status"; exit 0; }
    export OPENCODE_CONFIG_CONTENT
    if [[ $mname == llama-local/* ]]; then
      # One GPU: queue behind the lock (outside the timeout so waiting costs no run time), swap the model in, run.
      # ponytail: swap-model is called because whether the plugin swaps headless is unverified; drop it if it does.
      # The swap has its own timeout (SWAP_TIMEOUT seconds, 600 by default) so a hung swap cannot eat the job's time.
      printf '%s' "$prompt" | flock -w 3300 /tmp/job-search-gpu.lock bash -c '
        timeout -k 10s "$5" "$1" "$2" </dev/null || { echo "swap failed for $2 (rc $?)"; exit 97; }
        exec timeout 50m opencode run -m "$3" --agent job-search --dir "$4"' _ \
        "${SWAP_MODEL_BIN:-$HOME/bin/swap-model}" "${mname#llama-local/}" "$mname" "$repo" "${SWAP_TIMEOUT:-600}" >"$log" 2>&1
    else
      printf '%s' "$prompt" | timeout 50m opencode run -m "$mname" --agent job-search --dir "$repo" >"$log" 2>&1
    fi
    rc=$? ;;
  agy)
    # Gemini via the Antigravity CLI. Login only (cached by an interactive `agy` once); never an API key.
    # The CLI documents -p "<prompt>" and no stdin prompt in text mode, so stdin is /dev/null: GitHub issue 318 reports
    # `agy -p` hanging without a TTY, and timeout -k turns a hang into rc 124 -> failed. AGY_TIMEOUT is for tests only.
    # The policy goes in per call with --settings (agy-run.sh), so agy jobs run in parallel with no lock.
    # No --dangerously-skip-permissions. Unlisted writes and shell commands are NOT denied (tested 2026-11-19).
    # To enable after the owner's spike passes, add to data/models.json:
    #   { "id": "gemini", "label": "Gemini", "runner": "agy" }
    "$repo/bin/agy-run.sh" "$repo" "$out" "$prompt" "${AGY_TIMEOUT:-50m}" >"$log" 2>&1
    rc=$? ;;
  *) echo "unsupported runner $runner for $model" >&2; echo failed >"$status"; echo "unsupported runner $runner" >"$reason"; exit 0 ;;
esac

rm -rf "$scratch"
# Candidates saved one per file (prompts/search.md) become candidates.json, strongest first.
compgen -G "$out/candidates/*.json" >/dev/null && node "$repo/bin/merge-candidates.js" "$out"

# agy's own unauthenticated error; added for agy only so the other runners' mapping is unchanged.
auth_extra=; [ "$runner" = agy ] && auth_extra='|authentication required'
if [ $rc -eq 0 ]; then
  echo ok >"$status"
elif tail -n 15 "$log" | grep -qiE "hit your .*limit|usage limit|rate limit (reached|exceeded)|quota (exceeded|reached)"; then
  echo limit >"$status"
# Only the CLI's own last words: the transcript is full of postings that say "401(k)".
elif tail -n 15 "$log" | grep -qiE "(401|403) unauthori[sz]ed|\bunauthori[sz]ed\b|not logged in|please (re-)?log ?in|log ?in again|refresh token|token (has )?expired|invalid (api key|token)|authentication (failed|error)$auth_extra"; then
  echo auth >"$status"
else
  echo failed >"$status"
  case $rc in
    124|137) echo "timed out (50 min limit)" >"$reason" ;;
    97) echo "the GPU model swap failed" >"$reason" ;;
    *) echo "the CLI exited with code $rc" >"$reason" ;;
  esac
fi
case $(cat "$status") in
  limit) echo "hit its usage limit" >"$reason" ;;
  auth) echo "not logged in: run the CLI by hand to log in again" >"$reason" ;;
esac
# opencode's words when a permission rule stops a write: the run "finishes" with nothing saved.
grep -q "prevents you from using this specific tool call" "$log" 2>/dev/null && [ ! -f "$out/candidates.json" ] && echo "file writes were blocked by its permissions, so it saved nothing" >"$reason"
# One line of what this run used for the usage page (lib/modelUsage.js); a failure here never fails the run.
node "$repo/bin/log-usage.js" "$runner" "$model" "$task" "$usage_from" "$(cat "$status")" "$start" 2>/dev/null || true
echo "$model rc=$rc status=$(cat "$status")"
exit 0
}
main "$@"; exit
