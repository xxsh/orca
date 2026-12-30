#!/bin/bash
# The Antigravity schedule cases on Linux: own bus, own empty keyring, loopback only.
S=$(dirname "$(realpath "$0")"); R=$RUNNER_TEMP/schedule; mkdir -p $R/home $R/runtime $R/none; chmod 700 $R/runtime
[ "$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' ')" = lo ] || { echo 'network is not closed'; exit 9; }
Xvfb -displayfd 3 -screen 0 1440x900x24 -nolisten tcp 3>$R/display 2>/dev/null & X=$!; for i in $(seq 50); do [ -s $R/display ] && break; sleep .1; done
I=$(env -i PATH=/usr/bin HOME=$R/home XDG_RUNTIME_DIR=$R/runtime XDG_DATA_DIRS=$R/none dbus-daemon --config-file=$S/bus.conf --fork --print-address=1 --print-pid=1)
export HOME=$R/home XDG_RUNTIME_DIR=$R/runtime DISPLAY=:$(cat $R/display) DBUS_SESSION_BUS_ADDRESS=$(sed -n 1p <<<"$I") RUNNER_TEMP=$R
gnome-keyring-daemon --foreground --unlock --components=secrets --control-directory=$R/runtime/kr < <(printf invented) >/dev/null 2>&1 & K=$!; sleep 1.5
node $S/schedule.cjs; rc=$?; kill $K $X $(sed -n 2p <<<"$I"); exit $rc
