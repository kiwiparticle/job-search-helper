#!/usr/bin/env bash
# Asks for your Exa key, checks Exa accepts it, saves it where bin/run-model.sh reads it.
set -euo pipefail
read -rsp 'Exa key: ' key; echo
[[ $key =~ ^[A-Za-z0-9_-]+$ ]] || { echo 'That is not a key. Nothing saved.' >&2; exit 1; }
# Header through stdin so the key never shows in the process list.
reply=$(printf 'header = "x-api-key: %s"\n' "$key" | curl -sS -m 60 -K - https://mcp.exa.ai/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"web_search_exa","arguments":{"query":"test","numResults":1}}}')
[[ $reply == *'"result"'* && $reply != *'"isError":true'* ]] || { echo 'Exa refused that key. Nothing saved.' >&2; exit 1; }
mkdir -p "$HOME/.config/job-search"
(umask 077; printf '%s\n' "$key" >"$HOME/.config/job-search/exa-key")
echo 'Saved. The next model run uses it.'
