# all.sh <claude|codex>: every case, both builds side by side; timing runs alone and alternating.
set -uo pipefail
d=$RUNNER_TEMP/check p=${1%-*} half=; [ $p = $1 ] || half=${1#*-}; cd "$d"; N=$(node -p 'fs.realpathSync(process.execPath)')
one(){ "$N" run.mjs "$1" "$2" "$3" > "$OUT_DIR/$1-$2.log" 2>&1; echo "$1 $2 exit $? at $(( $(date +%s) - STARTED ))s"; }
late(){ [ $(( $(date +%s) - STARTED )) -gt "$1" ]; }
pair(){ if late 3000; then echo "SKIPPED $1: out of time" | tee -a "$OUT_DIR/skipped"; return; fi; one old "$1" "$2" & local a=$!; one new "$1" $(($2+1)) & wait $a; wait $!; }
lane(){ local s=$1; shift; for c in "$@"; do pair $c $s; done; }
if [ "$(uname)" = Linux ]; then
 export XDG_RUNTIME_DIR=$d/xrun; mkdir -p -m 700 "$XDG_RUNTIME_DIR"; Xvfb :87 -screen 0 1440x1000x24 -nolisten tcp -ac > /dev/null 2>&1 & x=$!
 cat > bus.conf <<'B'
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen><auth>EXTERNAL</auth>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>
B
 dbus-daemon --config-file=bus.conf --nofork --address=unix:path=$d/xrun/bus > /dev/null 2>&1 & y=$!; trap 'kill $x $y' EXIT; sleep 1; export QA_BUS=unix:path=$d/xrun/bus
fi
# Proof without the app first, then one plain start each; no case runs before both hold.
"$N" run.mjs new iso 0 | tee "$OUT_DIR/iso.log"; [ "${PIPESTATUS[0]}" = 0 ] || { echo "Isolation not proven, stopping"; exit 1; }
pair dry 0
pair diag 0; grep -h QUITWAY "$OUT_DIR"/*-diag.log
"$N" -e 'const f=require("fs"),r=b=>JSON.parse(f.readFileSync("ways-"+b));const a=r("old"),b=r("new"),w=["menu","api","close"].find(k=>a[k]&&b[k]);if(!w)process.exit(1);f.writeFileSync("quitway",w);console.log("quit way",w)' | tee "$OUT_DIR/quitway"
for b in old new; do grep -q '"proofOk":true' "$OUT_DIR/$b-dry.log" || { echo "No clean start for $b, stopping"; cat "$OUT_DIR/$b-dry.log"; exit 1; }; done
A="quit-$p-add quit-$p-again relaunch-$p-add cancel-$p stubborn-$p" B="quit-$p-copy quit-$p-ui relaunch-$p-copy relaunch-$p-again save-$p set-$p back-$p term-$p"
[ $p = codex ] && A="$A written-codex"
if [ "$(uname)" = Linux ]; then lane 0 $A & l=$!; lane 2 $B; wait $l; pair service-$p 0; elif [ $half = a ]; then lane 0 $A; else lane 0 $B; fi
[ "$half" = b ] && { echo finished; exit 0; }
# One at a time: real programs share a sign-in port, timing needs a quiet machine.
for c in real-$p; do late 3000 || { one old $c 0; one new $c 1; }; done
T="none"; [ $p = codex ] && T="none codexcopy"; [ $p = claude ] && T="none claudecopy"
for t in $T; do for i in 1 2 3 4 5; do late 3200 && break; if [ $((i%2)) = 1 ]; then one old time-$t-$i 0; one new time-$t-$i 1; else one new time-$t-$i 1; one old time-$t-$i 0; fi; done; done
[ "$(uname)" = Linux ] && for i in 1 2 3 4 5; do one old time-service-$i 0; one new time-service-$i 1; done
echo finished
