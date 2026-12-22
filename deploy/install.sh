#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
name=${1:-main}
port=${2:-8787}
[[ $EUID == 0 && -d /run/systemd/system && -x /usr/bin/apt-get ]] || { echo 'Нужны sudo, Debian или Ubuntu и systemd.' >&2; exit 1; }
[[ $name =~ ^[a-z][a-z0-9-]{0,20}$ && $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]] || { echo 'Пример: sudo bash deploy/install.sh shop 8788' >&2; exit 1; }
case "$(dpkg --print-architecture)" in
  amd64) arch=x64 ;;
  arm64) arch=arm64 ;;
  *) echo 'Поддерживаются x64 и arm64.' >&2; exit 1 ;;
esac
root=/opt/custom-merch/$name
data=/var/lib/custom-merch/$name
config=/etc/custom-merch/$name.env
user=cml-$name
service=custom-merch@$name
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl xz-utils openssl python3 build-essential iproute2
if [[ -f $config ]]; then
  port=$(sed -n 's/^PORT=//p' "$config")
fi
if [[ -f $data/port ]]; then port=$(cat "$data/port"); fi
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]] || { echo 'Проверьте сохранённый порт.' >&2; exit 1; }
if ! systemctl is-active --quiet "$service" && [[ -n $(ss -H -ltn "sport = :$port") ]]; then
  echo "Порт $port уже занят. Выберите другой." >&2
  exit 1
fi
umask 022
install -d -m 755 "$root/releases"
install -d -m 700 /etc/custom-merch
for account in "$user" cmlbuilder; do
  if ! id "$account" >/dev/null 2>&1; then
    useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$account"
  fi
done
install -d -m 700 -o "$user" -g "$user" "$data"
release=$(mktemp -d "$root/releases/build-XXXXXXXX")
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
base=https://nodejs.org/dist/latest-v22.x
curl -fsS --retry 3 "$base/SHASUMS256.txt" -o "$tmp/sums"
archive=$(awk -v a="$arch" '$2 ~ ("^node-v22\\.[0-9]+\\.[0-9]+-linux-" a "\\.tar\\.xz$") {print $2}' "$tmp/sums")
[[ -n $archive ]]
(
  cd "$tmp"
  curl -fsS --retry 3 "$base/$archive" -o "$archive"
  awk -v file="$archive" '$2==file' sums | sha256sum --check -
  mkdir "$release/node"
  tar -xJf "$archive" -C "$release/node" --strip-components=1 --no-same-owner
)
tar -cf - server/{app.ts,index.ts,assets,lib} shared web/{src,public,index.html,admin.html,vite.config.ts} package.json package-lock.json tsconfig.json | tar --no-same-owner -xf - -C "$release"
chmod -R u+rwX,go+rX "$release"
mkdir -m 700 "$release/.build"
chown cmlbuilder:cmlbuilder "$release/web"
chown cmlbuilder:cmlbuilder "$release" "$release/.build"
(
  cd "$release"
  build() { runuser -u cmlbuilder -- env HOME="$release/.build" PATH="$release/node/bin:/usr/bin:/bin" "$@"; }
  build npm ci --include=dev --no-audit --no-fund
  build npm run build:web
  build npm prune --omit=dev --ignore-scripts --no-audit --no-fund
  build node --import tsx --input-type=module -e "import './server/app.ts'; import Database from 'better-sqlite3'; new Database(':memory:').close()"
)
chown -Rh root:root "$release"
chmod 755 "$release"
rm -rf -- "$release/.build"
if [[ ! -f $config ]]; then
  token=$(openssl rand -hex 32)
  (umask 077; cat > "$config" <<EOF
ADMIN_TOKEN=$token
HOST=0.0.0.0
PORT=$port
DATA_DIR=$data
PUBLIC_URL=
PROXY_IP=
PROJECT_TTL_DAYS=180
ORDER_WEBHOOK_URL=
EOF
  )
fi
install -m 644 deploy/custom-merch@.service /etc/systemd/system/
ln -s "$release" "$release.link"
mv -Tf "$release.link" "$root/current"
systemctl daemon-reload
systemctl enable "$service"
systemctl restart "$service"
curl --noproxy '*' -fsS --max-time 5 --retry 8 --retry-delay 1 --retry-connrefused "http://127.0.0.1:$port/api/health"
echo
echo "Готово. Служба $service, порт $port, настройки и ключ администратора в $config."
