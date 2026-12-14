#!/usr/bin/env bash
# VPS側の手順。deploy.sh が、新しい版を送ったあとに呼ぶ。ほかのサイトには触らない。
# 前の版に戻すときは、その版の名前を付けて実行する:
#   ls /opt/frontier; bash /opt/frontier/current/deploy/install.sh 20261204-233000
set -euo pipefail
cd /opt/frontier
[[ "$1" =~ ^[0-9]{8}-[0-9]{6}$ ]] && test -f "$1/apps/server/dist/server.mjs" || exit 2
site=/etc/nginx/sites-available/frontier

# 版を切り替えて、動くことまで確かめる
use() {
  ln -sfn "$1" current &&
    install -m 644 current/deploy/frontier.service /etc/systemd/system/ &&
    install -m 644 current/deploy/frontier.cron /etc/cron.d/frontier &&
    nginx -t && systemctl reload nginx &&
    systemctl daemon-reload && systemctl enable -q frontier && systemctl restart frontier &&
    curl -fsS --retry 20 --retry-delay 1 --retry-connrefused http://127.0.0.1:8790/health && echo
}

old=$(readlink current || true)
# SQLite の WAL を含めて、切り替え直前の DB を別名で保管する。別のサービスや定時の控えは変更しない。
if [ -f /var/lib/frontier/frontier.db ]; then
  umask 077
  mkdir -p -m 700 /var/backups/frontier
  node --disable-warning=ExperimentalWarning --input-type=module <<'NODE'
import { DatabaseSync } from 'node:sqlite'
import { renameSync } from 'node:fs'
const file = '/var/backups/frontier/pre-' + Date.now() + '.db'
const db = new DatabaseSync('/var/lib/frontier/frontier.db', { readOnly: true })
db.exec("VACUUM INTO '" + file + "'")
db.close()
const copy = new DatabaseSync(file, { readOnly: true })
if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('Invalid backup')
copy.close()
const dest = '/var/backups/frontier/pre-deploy.db'
renameSync(file, dest)
console.log('DB backup', dest)
NODE
  umask 022
fi
if [ ! -e $site ]; then
  # 証明書の行を certbot が書き足すので、最初の1回だけ作る。[.] は、ファイルがなくても nginx を止めないため
  cat > $site <<'END'
limit_req_zone $binary_remote_addr zone=frontier:1m rate=5r/s;
server {
    listen 80;
    server_name play.mind-atlas.org;
    include /opt/frontier/current/deploy/nginx[.]conf;
}
END
  ln -s $site /etc/nginx/sites-enabled/
fi
if ! use "$1"; then
  echo "動かないので、元に戻します" >&2
  if [ -n "$old" ]; then use "$old"; else rm -f current /etc/nginx/sites-enabled/frontier $site; fi
  exit 1
fi
# 試遊初回など、従来の版をすべて残す場合は KEEP_PRIOR=1。
if [ "${KEEP_PRIOR:-0}" != 1 ]; then
  # 操作対象を版名のディレクトリに限定。巻き戻した直後の現行・直前の版も保護する。
  while read -r dir; do
    if [[ "$dir" =~ ^[0-9]{8}-[0-9]{6}$ && "$dir" != "$1" && "$dir" != "$old" && ! -L "$dir" ]]; then
      rm -r -- "$dir"
    fi
  done < <(find . -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -E '^[0-9]{8}-[0-9]{6}$' | sort | head -n -5)
fi
