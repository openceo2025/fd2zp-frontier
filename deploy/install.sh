#!/usr/bin/env bash
# VPS側の手順。deploy.sh が、新しい版を送ったあとに呼ぶ。ほかのサイトには触らない。
# 前の版に戻すときは、その版の名前を付けて実行する:
#   ls /opt/frontier; bash /opt/frontier/current/deploy/install.sh 20261204-233000
set -euo pipefail
cd /opt/frontier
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
# 戻せるように、5つ残す
ls -d 2* | head -n -5 | xargs -r rm -r
