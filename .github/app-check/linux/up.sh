#!/bin/bash
# up.sh <run> <port base>: one sealed copy of the app; stays up until <run>/stop exists. <run>/restart relaunches it.
# env: WT PRESET STORE(basic|gnome-libsecret) TELE(1) SEED(script)
set -eo pipefail
S=$(dirname "$(realpath "$0")"); R=$1 P=$2; CDP=$P MOCK=$((P+1)) SINK=$((P+2)); NODE=$(command -v node)
# This machine is a throwaway runner without any login; the network namespace has loopback only.
[ "$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " ")" = lo ] || { echo 'network is not closed'; exit 9; }
unset WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS GNOME_KEYRING_CONTROL SSH_AUTH_SOCK
mkdir -p $R/runtime $R/bushome $R/none; chmod 700 $R/runtime
Xvfb -displayfd 3 -screen 0 1400x1000x24 -nolisten tcp 3>$R/display 2>/dev/null & XV=$!
for _ in $(seq 50); do test -s $R/display && break; sleep .1; done; D=:$(cat $R/display)
stopapp(){ local a=$(cat $R/app.pid 2>/dev/null); [ -n "$a" ] || return 0; kill -TERM $a 2>/dev/null || true; for i in $(seq 40); do kill -0 $a 2>/dev/null || break; sleep .25; done; kill -KILL $a 2>/dev/null || true; rm -f $R/app.pid; }
PIDS="$XV"; fin(){ stopapp; for p in $PIDS; do kill $p 2>/dev/null || true; done; }; trap fin EXIT
I=$(env -i PATH=/usr/bin HOME=$R/bushome XDG_RUNTIME_DIR=$R/runtime XDG_DATA_DIRS=$R/none dbus-daemon --config-file=$S/bus.conf --fork --print-address=1 --print-pid=1); BUS=$(sed -n 1p <<<"$I"); BPID=$(sed -n 2p <<<"$I"); PIDS="$PIDS $BPID"
$NODE $S/prepare-run.mjs $R $MOCK $CODEX_BIN $CLAUDE_BIN /nonexistent --preset ${PRESET:-b-default} >/dev/null
bash $S/certs.sh $R; printf "#!/bin/bash\nexec node %s/out/cli/index.js \"\$@\"\n" $WT >$R/bin/orca; chmod +x $R/bin/orca
cp $S/stub/* $R/bin/; for b in gio sensible-browser firefox chromium google-chrome; do cp $S/stub/xdg-open $R/bin/$b; done
echo '{"codex":{"email":"cli.codex@example.test","sub":"user_cli_codex","account":"acct_cli_codex"},"claude":{"email":"cli.claude@example.test","uuid":"00000000-0000-4000-8000-71612d636c69","org":"00000000-0000-4000-9000-71612d636c69","orgName":"CLI Local Org","tag":"cli-login"}}' > $R/login.json
[ -n "$SEED" ] && (cd $R && QA_RUN=$R $NODE $S/$SEED $R $MOCK)
( export DBUS_SESSION_BUS_ADDRESS=$BUS HOME=$R/home XDG_DATA_HOME=$R/home/.local/share XDG_RUNTIME_DIR=$R/runtime
  gnome-keyring-daemon --foreground --unlock --components=secrets --control-directory=$R/runtime/kr < <(printf invented) >$R/kr.log 2>&1 & echo $! >$R/kr.pid; sleep 1.5
  Q="gdbus call --session -d org.freedesktop.DBus -o /org/freedesktop/DBus -m org.freedesktop.DBus"
  echo "helpers this bus can start: $($Q.ListActivatableNames)"; echo "bus home: $(tr '\0' '\n' </proc/$BPID/environ | grep ^HOME=); XDG_RUNTIME_DIR=$R/runtime"; echo "bus address: $BUS"
  echo "network devices: $(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " ")"
  echo "bus pid $BPID, bus says $($Q.GetConnectionUnixProcessID org.freedesktop.DBus)"; echo "keyring owner $($Q.GetConnectionUnixProcessID org.freedesktop.secrets), mine $(cat $R/kr.pid)"
  echo "items: $(gdbus call --session -d org.freedesktop.secrets -o /org/freedesktop/secrets/collection/login -m org.freedesktop.DBus.Properties.Get org.freedesktop.Secret.Collection Items 2>&1)" ) >$R/seal.txt; PIDS="$PIDS $(cat $R/kr.pid)"; cat $R/seal.txt
$NODE $S/limit-server.mjs $MOCK $R/control.json $R/server.jsonl & PIDS="$PIDS $!"
$NODE $S/sink.mjs $SINK $MOCK $R & PIDS="$PIDS $!"; sleep .5
T=(DO_NOT_TRACK=1); [ -n "$TELE" ] && T=()
# The app sees only these variables.
n=0; launch(){ n=$((n+1)); (cd $WT; env -i "${T[@]}" USER=qa LANG=en_US.UTF-8 SHELL=/bin/bash TERM=xterm-256color XDG_SESSION_TYPE=x11 DISPLAY=$D DBUS_SESSION_BUS_ADDRESS=$BUS QA_RUN=$R XDG_RUNTIME_DIR=$R/runtime \
 ORCA_BACKGROUND_LAUNCH=1 ORCA_DISABLE_MACOS_LOGIN_SHELL=1 ORCA_E2E_USER_DATA_DIR=$R/userData ORCA_E2E_HOME_DIR=$R/home HOME=$R/home USERPROFILE=$R/home XDG_CONFIG_HOME=$R/home/.config XDG_DATA_HOME=$R/home/.local/share XDG_STATE_HOME=$R/home/.local/state XDG_CACHE_HOME=$R/home/.cache \
 CLAUDE_CONFIG_DIR=$R/home/.claude CODEX_HOME=$R/home/.codex MOCK_OPENAI_KEY=fake TMPDIR=$R/tmp CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1 BROWSER=$R/bin/xdg-open AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 GROK_CLI_CHAT_PROXY_BASE_URL=http://127.0.0.1:$((P+3))/grok \
 HTTP_PROXY=http://127.0.0.1:$SINK HTTPS_PROXY=http://127.0.0.1:$SINK NO_PROXY=127.0.0.1,localhost NODE_TLS_REJECT_UNAUTHORIZED=0 NODE_EXTRA_CA_CERTS=$R/tmp/usage-proxy.crt SSL_CERT_FILE=$R/tmp/usage-proxy.crt CODEX_CA_CERTIFICATE=$R/tmp/usage-proxy.crt \
 PATH=$R/bin:$WT/out/cli:$(dirname $NODE):/usr/local/bin:/usr/bin:/bin \
 $WT/node_modules/electron/dist/electron $WT --no-sandbox --disable-gpu --ozone-platform=x11 --user-data-dir=$R/userData --remote-debugging-port=$CDP --remote-debugging-address=127.0.0.1 $([ "${STORE:-basic}" = basic ] && echo --password-store=basic --use-mock-keychain || echo --password-store=$STORE) --ignore-certificate-errors --proxy-server=http://127.0.0.1:$SINK "--proxy-bypass-list=localhost,127.0.0.1" >$R/app$n.log 2>&1 & echo $! >$R/app.pid)
 for i in $(seq 60); do curl -m2 -sf http://127.0.0.1:$CDP/json/version >/dev/null && { echo "up $n after ${i}s"; echo $n >$R/up; return; }; sleep 1; done; tail -20 $R/app$n.log; exit 1; }
[ -f $S/extra.mjs ] && { $NODE $S/extra.mjs $((P+3)) $R & PIDS="$PIDS $!"; }
launch
while [ ! -f $R/stop ]; do if [ -f $R/restart ]; then rm -f $R/restart $R/up; stopapp; launch; fi; sleep .5; done
