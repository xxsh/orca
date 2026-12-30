set -euo pipefail
d=$RUNNER_TEMP/check
out=$RUNNER_TEMP/results
cd "$RUNNER_TEMP"
platform=darwin-arm64
if [ "$(uname)" = Linux ]; then
 platform=linux-x64-glibc
 curl -fsSL --retry 2 -o package.deb https://github.com/stablyai/orca-hourly/releases/download/v1.4.328-hourly.202612301401/orca-ide_1.4.328-hourly.202612301401_amd64.deb
 echo '762b0c7b4c10a97dc0be2fcf1a5cd0c9c43270fdef6985c004acc1c8cf5b8fb2  package.deb' | sha256sum -c -
 dpkg-deb -x package.deb pkg
 cp "$(find pkg -name orca-terminal-host -type f -print -quit)" orca-terminal-host
 sha256sum package.deb orca-terminal-host > "$out/checksums"
else
curl -fsSL --retry 2 -o package.zip https://github.com/stablyai/orca-hourly/releases/download/v1.4.328-hourly.202612301401/Orca-1.4.328-hourly.202612301401-arm64-mac.zip
echo 'b299736b315c7f04669c259d955b6e90f1131988380414b8a2b54940d8e00e1d  package.zip' | shasum -a 256 -c -
unzip -jo package.zip '*/Resources/bin/orca-terminal-host'
chmod +x orca-terminal-host
shasum -a 256 package.zip orca-terminal-host > "$out/checksums"
fi
cd "$GITHUB_WORKSPACE"
git fetch --quiet --depth=1 https://github.com/stablyai/orca.git "$1"
git checkout -q --detach "$1"
names="base head"
for name in $names; do
  if [ "$name" = head ]; then git checkout -q --detach "$2"; fi
  git rev-parse HEAD >> "$out/checksums"
  if ! VITE_EXPOSE_STORE=true pnpm run build:electron-vite --mode e2e > "$RUNNER_TEMP/build.log" 2>&1; then
    tail -30 "$RUNNER_TEMP/build.log" | sed -E 's|/Users/[^/]+|<home>|g'
    exit 1
  fi
  pnpm run build:cli > "$RUNNER_TEMP/cli.log" 2>&1 || echo "CLI build failed"
  mv out "$RUNNER_TEMP/$name"
done
dest=native/orca-terminal-host/.build/$platform
mkdir -p "$dest"
cp "$RUNNER_TEMP/orca-terminal-host" "$dest/"
chmod 755 "$dest/orca-terminal-host"
if [ "$(uname)" = Linux ]; then mkdir -p node_modules/electron/dist/resources/bin; cp "$dest/orca-terminal-host" node_modules/electron/dist/resources/bin/orca-terminal-host; fi
cmp "$RUNNER_TEMP/orca-terminal-host" "$dest/orca-terminal-host"
