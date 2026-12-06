# FD2ZPフロンティア

通称「フロンティア」。チェス・囲碁・リバーシを一枚の8×8盤で切り替えて戦うオリジナルの対戦ボードゲーム。駒は表裏が白黒の丸いディスクで、チェスの駒種の記号を持つ。盤面はそのままにルールだけが変わり、最後に終局したルールの勝敗が対局の結果になる。

基準仕様：[ルールブック v1.2](docs/RULEBOOK.md)（2026-12-05）

## リリース方針

1. **Steam と Web** で最初にリリース
2. その後 **Android アプリ**

技術スタック（2026-12-03 決定）: **TypeScript の Web 基盤**。同じコードを Web でそのまま公開し、Steam 版は Electron で包む（Steam機能は steamworks.js を想定）、Android 版は Capacitor でアプリ化する。ルールエンジンは描画・通信から独立させ、オンライン対戦のサーバー（Node）でも同じものを使う。

公開先: https://play.mind-atlas.org （Mind Atlas と同じ VPS）

今後の方針（アバターの商業コラボ、大会など）は [AGENTS.md](AGENTS.md) の「今後の開発方針」にまとめてある。


## 構成

```
packages/engine   ルールエンジン（純粋関数、依存なし）とテスト
packages/protocol オンライン対戦の通信形式
apps/server       対局サーバー（Node + WebSocket）。盤面・時計・合法手はここが正
apps/web          画面（Vite + React）。Steam/Androidの土台にもなる
ai/               フロンティアのAIと、ルール改善システム（調査用。ゲームには入れない）
deploy/           VPSへの公開
docs/             ルールブック、UI仕様、設計経緯、実装メモ、実装上の仮定
images/           ChatGPTで生成したデザイン参考画像17枚
```

今後追加する予定: `apps/desktop`（Electron／Steam）、Android（Capacitor）。

## 開発

```powershell
npm install
npm run dev        # http://localhost:5180 で起動
npm run dev:server # 対局サーバー（オンライン対戦を試すとき、いっしょに動かす）
npm test           # ルールエンジン、対局サーバー、CPUのテスト
npm run typecheck
npm run build      # apps/web/dist に出力
python apps/web/scripts/art.py  # 盤・駒・背景の絵を作り直す（numpy, opencv, Pillow）
```

## 公開

Git Bash で `bash deploy/deploy.sh` を実行する。テスト、ビルド、送信、切り替えまで行い、動かなければ前の版に戻る。対局中の人は、つなぎ直して続きから指せる。

- 通信の形式かルールを変えたら、`packages/protocol/src/index.ts` の `PROTOCOL_VERSION` を上げる。古い画面を開いたままの人に、読み込み直しを案内するため。
- 同時に接続できるのは300人まで（`deploy/frontier.service`）。対局サーバーは1,000人でも1コアの4分の1しか使わない（2026-12-04、VPSで測定）が、nginx の `worker_connections` が768で、ほかのサイトの分を残している。増やすときは、先に nginx の上限を上げる。
- アカウントと対局は、VPS の `/var/lib/frontier/frontier.db` にある。毎日 `/var/backups/frontier/` に控えを取り、1週間分を残す。
- 記録は `journalctl -u frontier` と `/var/log/nginx/frontier.access.log` で見る。
- Googleでのログインには、VPS の `/etc/frontier/env` に `GOOGLE_CLIENT_ID=…` を書く（秘密の値ではない）。Google Cloud の OAuth クライアント（ウェブ アプリケーション）で、承認済みの JavaScript 生成元に `https://play.mind-atlas.org` を入れたもの。書き換えたら `systemctl restart frontier`。

## 現在できること（v0.7）

- 登録なしのオンライン対戦（ゲスト）と、Googleでの登録（アカウント名、クラスとレーティング）。相手を探すか、合言葉や招待リンクで友だちと対局する。切断しても戻れる
- 持ち時間3種類（10分＋秒読み30秒、5分＋1手5秒追加、3分切れ負け）
- CPUとの対局。遊んでいる端末の中だけで考えるので、サーバーを使わない（`apps/web/src/game/cpu.ts`）
- 1台での2人対戦
- クラス（ブロンズ〜レジェンド）とレーティング（Glicko-2）、成績（勝率、ルールごとの勝敗、棋譜の再生）
- アバターの設定
- ルールチェンジ（1人1回、20手目から。着手前に予約 → 着手と同時に変更。盤のマスが裏返って切り替わる）
- 囲碁・リバーシでの駒種選択、リバーシの自動パス、移行チェスの禁止事項、昇格選択

まだないもの: CPUの強さ選び、大会、広告、Steam/Android のパッケージング。

## 資料

| 資料 | 内容 |
|---|---|
| [AGENTS.md](AGENTS.md) | このリポジトリで作業するエージェントへの指示 |
| [docs/RULEBOOK.md](docs/RULEBOOK.md) | 確定ルール v1.2（基準仕様） |
| [docs/UI_SPEC.md](docs/UI_SPEC.md) | UI・UX要件、参考画像の読み方、画像にある誤り |
| [docs/LAUNCH_GAPS.md](docs/LAUNCH_GAPS.md) | 本番公開に足りないもの |
| [docs/DESIGN_HISTORY.md](docs/DESIGN_HISTORY.md) | 設計の経緯、採用案・撤回案 |
| [docs/IMPLEMENTATION_NOTES.md](docs/IMPLEMENTATION_NOTES.md) | 実装の注意、受け入れテスト案、未規定の境界ケース |
| [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) | 未規定部分について実装で仮に決めたこと（要確認） |
| [ai/README.md](ai/README.md) | ルール改善システムの使い方 |
| [images/INDEX.md](images/INDEX.md) | 生成画像17枚と採用状況 |
| [CODEX_START.md](CODEX_START.md) | ChatGPT から Codex への引き継ぎ時の開始プロンプト（記録として保存） |

画像はコンセプト画であり、描かれた盤面・駒数・合法手・文言を仕様とみなさない。ルールは RULEBOOK.md、UIは UI_SPEC.md とユーザーの明示要求が優先。
