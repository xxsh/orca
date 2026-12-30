set -euo pipefail
d=$RUNNER_TEMP/check
out=$RUNNER_TEMP/results
if [ "$(uname)" = Linux ]; then
 sudo groupadd -f checknet
 gid=$(getent group checknet | cut -d: -f3)
 sudo iptables -I OUTPUT 1 -m owner --gid-owner "$gid" ! -o lo -j REJECT
 sudo ip6tables -I OUTPUT 1 -m owner --gid-owner "$gid" ! -o lo -j REJECT
 sudo iptables -I OUTPUT 1 -m owner --gid-owner "$gid" -d 127.0.0.53 -j REJECT
 limited(){ sudo setpriv --reuid="$(id -u)" --regid="$gid" --clear-groups -- env -i PATH="$PATH" HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=C.UTF-8 SHELL=/bin/bash RUNNER_TEMP="$RUNNER_TEMP" ORCA_BACKGROUND_LAUNCH=1 EXPECTED_GID="$gid" "$@"; }
 curl -ksI --connect-timeout 5 https://1.1.1.1 >/dev/null
 if limited curl -ksI --connect-timeout 5 https://1.1.1.1 >/dev/null 2>&1;then exit 1;fi
 echo "outbound blocked" > "$out/firewall"
 limited /bin/bash "$d/run.sh"
 exit 0
fi
group=everyone
gid=$(sudo -u "$USER" -g "$group" /usr/bin/id -g)
test "$gid" != "$(id -g)"
limited(){
 sudo -u "$USER" -g "$group" /usr/bin/env -i PATH="$PATH" HOME="$HOME" USER="$USER" LOGNAME="$USER" SHELL=/bin/bash LANG=en_US.UTF-8 \
   RUNNER_TEMP="$RUNNER_TEMP" GITHUB_ACTIONS=true FIXTURE_RUNNER_ENVIRONMENT="${FIXTURE_RUNNER_ENVIRONMENT:-}" \
   ORCA_BACKGROUND_LAUNCH=1 ORCA_TELEMETRY_DISABLED=1 LANE="${LANE:-single}" EXPECTED_GID="$gid" "$@"
}
probe=$(python3 -c 'import socket;print(socket.gethostbyname("github.com"))')
limited /usr/bin/nc -zw 4 "$probe" 443
trap 'sudo pfctl -F rules >/dev/null 2>&1' EXIT
printf 'pass quick on lo0 all\nblock return out quick proto { tcp udp } from any to any group %s\n' "$gid" | sudo pfctl -f -
sudo pfctl -E
sudo pfctl -sr > "$out/firewall"
grep -q block "$out/firewall"
if limited /usr/bin/nc -zw 4 "$probe" 443; then echo 'External probe was not blocked';exit 1; fi
nc -zw 4 "$probe" 443
echo 'External TCP allowed before, blocked for test group, available for runner' >> "$out/firewall"
limited /bin/bash "$d/run.sh"
