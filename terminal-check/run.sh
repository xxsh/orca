set -eu
test "$(id -g)" = "$EXPECTED_GID"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
if [ "$(uname)" = Linux ];then
 mkdir -p "$HOME/.cache"; export HOME="$(mktemp -d "$HOME/.cache/q.XXXXXX")"
 export XDG_RUNTIME_DIR="$HOME/runtime" XDG_DATA_HOME="$(mktemp -d /dev/shm/keyring.XXXXXXXX)"
 mkdir -m 700 "$XDG_RUNTIME_DIR"
 export DISPLAY=:95
 Xvfb "$DISPLAY" -screen 0 1600x1000x24 -nolisten tcp > "$HOME/display.log" 2>&1 & displaypid=$!
 export DBUS_SESSION_BUS_ADDRESS="unix:path=$HOME/bus" DBUS_SYSTEM_BUS_ADDRESS="unix:path=$HOME/off"
 dbus-daemon --session --nofork --address="$DBUS_SESSION_BUS_ADDRESS" > "$HOME/bus.log" 2>&1 & buspid=$!
 sleep 1
 gnome-keyring-daemon --foreground --components=secrets --unlock <<< 'temporary' > "$HOME/keyring.log" 2>&1 & keypid=$!
 trap 'kill "$keypid" "$buspid" "$displaypid" 2>/dev/null || true' EXIT
 sleep 2
 busctl --address="$DBUS_SESSION_BUS_ADDRESS" --no-pager list | grep org.freedesktop.secrets > "$RUNNER_TEMP/results/session"
 test "$(stat -f -c %T "$XDG_DATA_HOME")" = tmpfs
 echo "private bus and tmpfs keyring" >> "$RUNNER_TEMP/results/session"
else
 export HOME="$(mktemp -d /private/tmp/session.XXXXXXXX)"
fi
export USERPROFILE="$HOME" APPDATA="$HOME"
node "$RUNNER_TEMP/check/drive.mjs" > "$RUNNER_TEMP/results/run.log" 2>&1
