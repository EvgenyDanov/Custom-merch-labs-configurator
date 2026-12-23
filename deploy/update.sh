#!/usr/bin/env bash
# Установлен root. Из HTTP запроса допускается только ожидаемый SHA вершины main.
set -euo pipefail
name=$1
[[ $name =~ ^[a-z][a-z0-9-]{0,20}$ ]]
root=/opt/custom-merch/$name
data=/var/lib/custom-merch/$name
config=/etc/custom-merch/$name.env
service=custom-merch@$name
request=$data/.update-request
repo=https://github.com/EvgenyDanov/Custom-merch-labs-configurator.git
old=$(readlink -f "$root/current")
[[ $old == "$root/releases/"* ]]
stopped=0
status() {
  printf '%s\n' "$1" > "$root/status.new"
  mv -Tf "$root/status.new" "$root/update-status"
}
activate() {
  ln -s "$1" "$root/link-$$"
  mv -Tf "$root/link-$$" "$root/current"
}
health() {
  curl --noproxy '*' -fsS --max-time 5 --retry 12 --retry-delay 1 --retry-connrefused "http://127.0.0.1:$port/api/health"
}
finish() {
  code=$?
  trap - EXIT
  set +e
  if ((code)); then
    status failed
    if ((stopped)); then
      systemctl stop "$service"
      activate "$old" && systemctl start "$service" && health && status reverted
    fi
  fi
  rm -f -- "$request"
  exit "$code"
}
trap finish EXIT
trap 'exit 1' TERM INT
status checking
expected=$(timeout 5 runuser -u "cml-$name" -- head -c 41 "$request")
[[ $expected =~ ^[a-f0-9]{40}$ ]]
[[ $expected != "$(cat "$old/revision")" ]] || { status done; exit 0; }
port=$(sed -n 's/^PORT=//p' "$config")
if [[ -f $data/port ]]; then port=$(timeout 5 runuser -u "cml-$name" -- head -c 6 "$data/port"); fi
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]]
release=$(mktemp -d "$root/releases/build-XXXXXXXX")
cp -a "$old/node" "$release/node"
chown cmlbuilder:cmlbuilder "$release"
# Вся работа с содержимым репозитория, включая npm-скрипты, идёт без root.
status building
runuser -u cmlbuilder -- env -i HOME="$release/.build" PATH="$release/node/bin:/usr/bin:/bin" GIT_TERMINAL_PROMPT=0 \
  bash -eu -o pipefail -s -- "$release" "$repo" "$expected" <<'BUILD'
cd "$1"
mkdir -m 700 "$HOME"
git clone --quiet --depth 1 --single-branch --branch main "$2" "$HOME/source"
[[ $(git -C "$HOME/source" rev-parse HEAD) == "$3" ]]
git -C "$HOME/source" archive HEAD deploy/check.mjs server/{app.ts,index.ts,assets,lib} shared web/{src,public,index.html,admin.html,vite.config.ts} package.json package-lock.json tsconfig.json | tar -xf -
npm ci --include=dev --no-audit --no-fund
npm run build:web
npm prune --omit=dev --no-save --ignore-scripts --no-audit --no-fund
NODE_ENV=production node --import tsx deploy/check.mjs
printf '%s\n' "$3" > revision
BUILD
chown -Rh root:root "$release"
chmod 755 "$release"
rm -rf -- "$release/.build"
status backup
backup=$(mktemp -d "/var/backups/custom-merch/$name-$(date +%Y%m%d-%H%M%S)-XXXX")
stopped=1
systemctl stop "$service"
tar --exclude=.update-request -C / -czf "$backup/instance.tar.gz" "etc/custom-merch/$name.env" "var/lib/custom-merch/$name"
status restarting
activate "$release"
systemctl start "$service"
health
stopped=0
status done
