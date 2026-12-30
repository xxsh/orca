#!/bin/bash
# Stand-in for opencode, opencode2, devin and muse: logs its start, reports one conversation, then echoes.
cmd=$(basename "$0")
name=${cmd#custom-}
RIG_RUN=$(cd "$(dirname "$0")/.." && pwd -P)
echo "$name pane=${ORCA_PANE_KEY:+yes} acct=${XDG_DATA_HOME:+yes}" >> "$RIG_RUN/calls"
if [ "$1" = "--help" ];then echo "resume";exit 0;fi
if [ "$1" = "--version" ]; then echo "1.0.0"; exit 0; fi
case "$name" in opencode2) sid=ses_da7888ffce2361de710c60f2bc ;; devin) sid=019d8a10-0000-7000-8000-000000000002 ;; codex) sid=019d8a10-0000-7000-8000-000000000003 ;; claude) sid=019d8a10-0000-7000-8000-000000000004 ;; opencode*) sid=ses_ca7888ffce2361de710c60f2bc ;; *) sid=019d8a10-0000-7000-8000-000000000001 ;; esac
case "$XDG_DATA_HOME" in */aaaaaaaa-*) acct=A ;; */bbbbbbbb-*) acct=B ;; *) acct=system ;; esac
[ -n "$ORCA_PANE_KEY" ] || exit 0
store=${XDG_DATA_HOME:-$HOME/.local/share}
mkdir -p "$store"
prior=none
if test -f "$store/$name-$sid"; then prior=$(cat "$store/$name-$sid"); fi
resume=no
case "$*" in *"$sid"*) resume=yes; echo "$name $sid $acct $prior" >> "$RIG_RUN/resumed";; esac
printf "%s" "$ORCA_TERMINAL_HANDLE" > "$RIG_RUN/$name.handle"
args=$(printf '%s' "$*" | tr -cd 'a-zA-Z0-9 ./_:-' | cut -c1-205)
echo "{\"cmd\":\"$cmd\",\"args\":\"$args\",\"resume\":\"$resume\",\"note\":\"${BLUE_NOTE:-}\",\"proxy\":\"${HTTPS_PROXY:-}\",\"prior\":\"$prior\",\"t\":$(date +%s),\"agent\":\"$name\",\"pane\":\"$ORCA_PANE_KEY\",\"account\":\"$acct\",\"leak\":\"${ORCA_DATA_ACCOUNT_ID:-}\",\"argc\":$#,\"pid\":$$}" >> "$RIG_RUN/starts.jsonl"
if test "$name" = codex;then
 datepath=$(date -u +%Y/%m/%d)
 folder="$CODEX_HOME/sessions/$datepath"
 mkdir -p "$folder"
 transcript="$folder/rollout-$(date -u +%Y-%m-%dT00-00-00)-$sid.jsonl"
 printf '{"timestamp":"%s","type":"session_meta","payload":{"id":"%s","cwd":"%s","source":"cli"}}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$sid" "$PWD" > "$transcript"
fi
echo "$name stand-in, account $acct"
echo "args: $*"
[ -f "$store/$name-$sid" ] && echo "conversation found: $(cat "$store/$name-$sid")" || echo "new conversation"
echo blue > "$store/$name-$sid"
post() { if test -e "$RIG_RUN/quiet" && test "$resume" = yes; then return;fi; printf '{"paneKey":"%s","launchToken":"%s","tabId":"%s","worktreeId":"%s","env":"%s","version":"%s","payload":%s}' "$ORCA_PANE_KEY" "$ORCA_AGENT_LAUNCH_TOKEN" "$ORCA_TAB_ID" "$ORCA_WORKTREE_ID" "$ORCA_AGENT_HOOK_ENV" "$ORCA_AGENT_HOOK_VERSION" "$1" |
  curl -s --max-time 3 -o /dev/null -w "%{http_code} $name\n" -X POST -H 'Content-Type: application/json' -H "X-Orca-Agent-Hook-Token: $ORCA_AGENT_HOOK_TOKEN" --data-binary @- "http://127.0.0.1:$ORCA_AGENT_HOOK_PORT/hook/$name" >> "$RIG_RUN/hooks.log"; }
case "$name" in
  opencode*) post "{\"hook_event_name\":\"SessionBusy\",\"sessionID\":\"$sid\"}"; post "{\"hook_event_name\":\"SessionIdle\",\"sessionID\":\"$sid\"}" ;;
  codex) post "{\"hook_event_name\":\"UserPromptSubmit\",\"session_id\":\"$sid\",\"transcript_path\":\"$transcript\",\"prompt\":\"remember blue\"}"; post "{\"hook_event_name\":\"Stop\",\"session_id\":\"$sid\",\"transcript_path\":\"$transcript\"}" ;;
  *) post "{\"hook_event_name\":\"UserPromptSubmit\",\"session_id\":\"$sid\",\"prompt\":\"remember blue\"}"; post "{\"hook_event_name\":\"Stop\",\"session_id\":\"$sid\"}" ;;
esac
if test "$name" = opencode && test -f "$RIG_RUN/worker";then
 sleep 1
 printf '\033[?1049h\033[?2004h\033[?2026h\033]0;opencode ready\007\033[20;1H┃ \033[21;1H┃ Build · model\033[22;1H╹\033[20;3H\033[?25h\033[?2026l'
fi
while read -r x; do echo "pong $x"; done
