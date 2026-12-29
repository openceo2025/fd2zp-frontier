#!/usr/bin/env bash
# https://play.mind-atlas.org に公開する。Git Bash で実行する:  bash deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

vps() { ssh -i ~/.ssh/mind-atlas-api-key-01.pem -o BatchMode=yes root@160.251.141.158 "$@"; }
release=$(TZ=JST-9 date +%Y%m%d-%H%M%S)
revision=$(git rev-parse --short=12 HEAD)
if [ -n "$(git status --porcelain -- apps/web apps/server packages deploy package.json package-lock.json docs/RULEBOOK.md docs/RULEBOOK.en.md)" ]; then
  revision="$revision-worktree"
fi
keep=0
if [ "${KEEP_PRIOR:-0}" = 1 ]; then keep=1; fi

npm run typecheck
npm test
npm run build -w @three-rules/web
npm run build -w @three-rules/server
printf '{"build":"%s","revision":"%s"}\n' "$release" "$revision" > apps/web/dist/version.json
echo "フロンティア 試遊先 $release ($revision)"

tar -cz apps/web/dist apps/server/dist/server.mjs deploy |
  vps "mkdir /opt/frontier/$release && tar -xz --no-same-owner -C /opt/frontier/$release"
vps "KEEP_PRIOR=$keep bash /opt/frontier/$release/deploy/install.sh $release"
