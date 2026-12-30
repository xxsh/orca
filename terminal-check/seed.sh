set -eu
R=$1
HERE=$(dirname "$0")
  mkdir -p "$R"/{bin,home,profile,run,tmp,project}; chmod 700 "$R/run"
  mkdir -p "$R/home/.local/share"
  for a in opencode opencode2 devin muse codex claude custom-opencode custom-muse; do cp "$HERE/standin.sh" "$R/bin/$a"; done
  for a in agy; do printf '#!/bin/sh\necho "%s $*" >> "$RIG_RUN/blocked.log"\nexit 1\n' "$a" > "$R/bin/$a"; chmod +x "$R/bin/$a"; done
  chmod +x "$R/bin/"*
  cd "$R/project"; export GIT_CONFIG_GLOBAL=/dev/null; git init -qb main; git config user.name Test; git config user.email t@example.invalid; echo '# field-notes' > README.md; git add .; git commit -qm init
  for p in opencode devin muse; do for i in aaaaaaaa-0000-4000-8000-000000000001 bbbbbbbb-0000-4000-8000-000000000002; do mkdir -p -m 700 "$R/profile/managed-data-accounts/$p/$i/data"; done
  printf '{"accounts":[{"id":"aaaaaaaa-0000-4000-8000-000000000001","label":"A","integrations":[],"createdAt":1},{"id":"bbbbbbbb-0000-4000-8000-000000000002","label":"B","integrations":[],"createdAt":1}],"activeAccountId":"aaaaaaaa-0000-4000-8000-000000000001"}' > "$R/profile/managed-data-accounts/$p/accounts.json"; chmod 600 "$R/profile/managed-data-accounts/$p/accounts.json"; done
  chmod -R go-rwx "$R/profile"
  echo '{"settings":{"theme":"dark","disabledTuiAgents":[],"agentStatusHooksEnabled":true,"telemetry":{"optedIn":false,"installId":"00000000-0000-4000-8000-000000000000","existedBeforeTelemetryRelease":false}},"onboarding":{"flowVersion":4,"closedAt":1,"outcome":"completed","lastCompletedStep":5},"ui":{"contextualToursAutoEligible":false}}' > "$R/profile/orca-data.json"

printf 'export PATH="%s/bin:$PATH"\nexport RIG_RUN="%s"\nexport PS1="$ "\n' "$R" "$R" > "$R/home/.zshenv"
for file in .zshrc .zprofile .bash_profile .bashrc;do cp "$R/home/.zshenv" "$R/home/$file";done
