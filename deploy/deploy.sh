#!/usr/bin/env bash
# https://play.mind-atlas.org に公開する。Git Bash で実行する:  bash deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

vps() { ssh -i ~/.ssh/mind-atlas-api-key-01.pem -o BatchMode=yes root@160.251.141.158 "$@"; }
release=$(date +%Y%m%d-%H%M%S)

npm run typecheck
npm test
npm run build -w @three-rules/web
npm run build -w @three-rules/server

tar -cz apps/web/dist apps/server/dist/server.mjs deploy |
  vps "mkdir -p /opt/frontier/$release && tar -xz --no-same-owner -C /opt/frontier/$release"
vps "bash /opt/frontier/$release/deploy/install.sh $release"
