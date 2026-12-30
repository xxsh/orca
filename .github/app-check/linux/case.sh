#!/bin/bash
# One limit with a move, Claude switched off, one restart.
S=$(dirname "$(realpath "$0")"); R=$OUT/limits; mkdir -p $R; export WT; P=9500; rc=0
up(){ bash $S/up.sh $R $P > $R/up.log 2>&1 & U=$!; wait_up; }
wait_up(){ for i in $(seq 160); do [ -f $R/up ] && return; kill -0 $U 2>/dev/null || break; sleep .5; done; cat $R/up.log; tail -30 $R/app*.log; exit 1; }
d(){ timeout 600 node $S/limits.mjs $R $P "$@" || rc=1; }
up; { echo "commit $APP_COMMIT"; echo "Claude $($CLAUDE_BIN --version), Codex $($CODEX_BIN --version)"; } | tee $R/result.txt
if [ -n "$SHORT" ]; then d start on; else
d start on claudeOff card chatSettings; rm -f $R/up; touch $R/restart; wait_up; echo "== app restarted" | tee -a $R/result.txt; sleep 3; d afterRestart
fi
touch $R/stop; wait $U; cat $R/seal.txt >> $R/result.txt; exit $rc
