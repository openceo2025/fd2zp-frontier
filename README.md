# FD2ZPフロンティア

通称「フロンティア」。チェス・囲碁・リバーシを一枚の8×8盤で切り替えて戦うオリジナルの対戦ボードゲーム。駒は表裏が白黒の丸いディスクで、チェスの駒種の記号を持つ。盤面はそのままにルールだけが変わり、最後に終局したルールの勝敗が対局の結果になる。

**[ルール v1.0](docs/RULEBOOK.md)** をすべての新規対局に使用する。2026年12月29日確定。試遊先は [play.mind-atlas.org](https://play.mind-atlas.org/)。将来の独自ドメインへの移行は別の作業。

## 最初の一局

- [対戦](https://play.mind-atlas.org/?battle=1) からオンライン、友だち、CPU、1台で2人を選ぶ。登録なしで遊べる。[遊び方](https://play.mind-atlas.org/?rules=1) は対局中も開ける。
- [王の逃げ道](https://play.mind-atlas.org/?puzzle=escape) ・ [六つ目の入口](https://play.mind-atlas.org/?puzzle=gate) ・ [一手で二枚](https://play.mind-atlas.org/?puzzle=capture) ・ [王冠の行方](https://play.mind-atlas.org/?puzzle=crown) ・ [返す枚数より大事なこと](https://play.mind-atlas.org/?puzzle=bishop)。各局面の手順を比較し、そこから自己対局AIに挑める。
- [ルールブック全文](https://play.mind-atlas.org/rules.html) ・ [English](https://play.mind-atlas.org/rules-en.html) ・ [印刷して遊ぶ](https://play.mind-atlas.org/frontier-tabletop-ja.pdf) ・ [Print & Play](https://play.mind-atlas.org/frontier-tabletop-en.pdf)。A4片面4枚で盤・両面駒・手数表・早見表を作れる。
- [第1回世界大会の予告](https://play.mind-atlas.org/cup.html) は2027年12月が目標。募集・課金は開始していない。[企画と配布物](docs/WORLD_CHAMPIONSHIP.md) を参照。

**一人一度の切り札。** 最初はいつでも、2番目は原則15手目から任意。駒を取られた直後、4枚以上返された直後、チェスの着手によるチェックに合法手で応じた直後は、早く変更できる。チェスへは双方8枚以上で王の継承、リバーシへは双方6か所以上。囲碁のコミは白2目半。

[正式版の検証](docs/RELEASE_1.md) で実装の一致とゲームバランスの検証を分けた。同一条件の過去6,000局では開始別の先手得点率差が4.45ポイントで、目標の3ポイントには未達。決定したルールの再調整は行っていない。開発時の比較条件と報告書は [研究記録](docs/FRONTIER_STATUS.md) からたどれる。

## リリース方針

1. **Steam と Web** で最初にリリース
2. その後 **Android アプリ**

技術スタック（2026-12-03 決定）: **TypeScript の Web 基盤**。同じコードを Web でそのまま公開し、Steam 版は Electron で包む（Steam機能は steamworks.js を想定）、Android 版は Capacitor でアプリ化する。ルールエンジンは描画・通信から独立させ、オンライン対戦のサーバー（Node）でも同じものを使う。

試遊先は [play.mind-atlas.org](https://play.mind-atlas.org/) で、Mind Atlas と同じ VPS を使う。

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
npm run play         # このPCだけで画面と一時サーバーを起動
npm run test:release # Chromiumで王の継承、切り返し、問題、告知、招待、感想などを検査
npm run campaign     # 紙の対局セット、ルールブック、チラシと出題画像。PythonにOpenCVとPyMuPDFが必要
npm run test:opponent # 配布用の画面とWeb用AIを端末内で検査
npm test           # ルールエンジン、対局サーバー、CPUのテスト
npm run typecheck
npm run build      # apps/web/dist に出力
python apps/web/scripts/art.py  # 盤・駒・背景の絵を作り直す（numpy, opencv, Pillow）
```

## 公開

Git Bash で `bash deploy/deploy.sh` を実行する。テスト、ビルド、送信、切り替えまで行い、動かなければ前の版に戻る。初回切替前は対局中の人がいないことを確認する。以後の同一版内では再接続して続きから指せる。

試遊先の更新は区切りのコミットで行う。直前のDBは `/var/backups/frontier/pre-deploy.db` に検算後に保存し、次の更新か1週間後の定時バックアップで入れ替える。従来のビルドを全て残すときは `KEEP_PRIOR=1 bash deploy/deploy.sh`。反映後に `node ops/check-play.mjs` で配信版、対局サーバー、ゲスト接続、スマホ幅の端末内対局を確認する。

- 通信の形式かルールを変えたら、`packages/protocol/src/index.ts` の `PROTOCOL_VERSION` を上げる。古い画面を開いたままの人に、読み込み直しを案内するため。
- 同時に接続できるのは300人まで（`deploy/frontier.service`）。対局サーバーは1,000人でも1コアの4分の1しか使わない（2026-12-04、VPSで測定）が、nginx の `worker_connections` が768で、ほかのサイトの分を残している。増やすときは、先に nginx の上限を上げる。
- アカウントと対局は、VPS の `/var/lib/frontier/frontier.db` にある。毎日 `/var/backups/frontier/` に控えを取り、1週間分を残す。
- 記録は `journalctl -u frontier` と `/var/log/nginx/frontier.access.log` で見る。
- Googleでのログインには、VPS の `/etc/frontier/env` に `GOOGLE_CLIENT_ID=…` を書く（秘密の値ではない）。Google Cloud の OAuth クライアント（ウェブ アプリケーション）で、承認済みの JavaScript 生成元に `https://play.mind-atlas.org` を入れたもの。書き換えたら `systemctl restart frontier`。
- 運営の画面（通報・問い合わせ・アカウントを探す・名前を戻す・止める・画面のエラー）を開ける人は、同じ `/etc/frontier/env` の `ADMIN_GOOGLE=…` に Google のアカウント番号（sub）をカンマ区切りで書く。番号は、その人がログインしたあと VPS で `node --disable-warning=ExperimentalWarning /opt/frontier/current/deploy/members.mjs` を実行すると、アカウント名と並んで出る。
- mind-atlas.org の DNS（ムームードメインのムームーDNS、カスタム設定の設定2）にある `google-site-verification=…` の TXT は消さない。Google Search Console での持ち主確認と、Googleのログイン画面にアプリ名を出すブランディング確認に使っている（2026-12-06 に足した）。アプリ名・ホームページ・利用規約・プライバシーポリシーの URL を Google Auth Platform で変えると、確認をやり直すことになる。
- ソースの控えは、GitHub の非公開リポジトリ `openceo2025/fd2zp-frontier` にも置く。コミットしたら `git push` する。
- 安全のための応答ヘッダー（HSTS、Content-Security-Policy など）は `deploy/headers.conf`。外から読み込むものを増やすときは、ここも直す。
- 利用規約とプライバシーポリシーは `apps/web/public/terms.html` と `privacy.html`（日本語と英語）。集める情報や外部のサービスを変えたら書き直す。
- VPS の cron（`deploy/frontier.cron`）が2分ごとに対局サーバーを確かめ、固まっていたら起動し直す。
- VPS の外からの見張りと控えのコピーは、手元の Windows で動かす `ops/watch.ps1`。1時間ごとに https://play.mind-atlas.org/health を確かめて止まっていれば Windows の通知を出し、その日の控えを `%USERPROFILE%\FD2ZP-backups` にコピーして30日分を残す。タスク スケジューラへの登録は `powershell -ExecutionPolicy Bypass -File ops\install-watch.ps1`（解除は `-Remove`）。PC が動いているあいだしか見張れない。

## 正式ルール版の機能

- 登録なしのオンライン対戦（ゲスト）と、Googleでの登録（アカウント名、クラスとレーティング）。相手を探すか、合言葉や招待リンクで友だちと対局する。切断しても戻れる
- 持ち時間3種類（10分＋秒読み30秒、5分＋1手5秒追加、3分切れ負け）
- CPUとの対局。標準CPUは `apps/web/src/game/cpu.ts`。希望者は自己対局AIも選べる。どちらも手を選ぶためにサーバーを使わない。
- 1台での2人対戦
- クラス（ブロンズ〜レジェンド）とレーティング（Glicko-2）、成績（勝率、ルールごとの勝敗、棋譜の再生）
- アバターの設定
- ルールチェンジ（1人1回、チェス→囲碁→リバーシ→チェスの順。2番目は原則15手目以降に任意。着手前に予約 → 着手と同時に変更。盤のマスが裏返って切り替わる）
- 囲碁・リバーシでの駒種選択、リバーシの自動パス、移行チェスの禁止事項、昇格選択
- 相手探しはレーティングの近い人から。同じ回線どうしや同じ2人の続けての対局はレーティングを動かさない。途中で抜けるのが続く人は相手探しを待たせる
- シーズンとランキング、引き分けの申し込み、決まったひとこと、観戦
- 通報、お問い合わせ、アカウントの削除、運営の画面
- CPUの強さ選び（3段階）、チュートリアル、英語の画面
- 利用規約とプライバシーポリシー

大会運営、広告、友だち登録、Steam/Android のパッケージングは未実装。

## 資料

| 資料 | 内容 |
|---|---|
| [AGENTS.md](AGENTS.md) | このリポジトリで作業するエージェントへの指示 |
| [docs/RULEBOOK.md](docs/RULEBOOK.md) | 正式ルール v1.0 |
| [docs/UI_SPEC.md](docs/UI_SPEC.md) | UI・UX要件、参考画像の読み方、画像にある誤り |
| [docs/LAUNCH_GAPS.md](docs/LAUNCH_GAPS.md) | 本番公開に足りないもの |
| [docs/DESIGN_HISTORY.md](docs/DESIGN_HISTORY.md) | 設計の経緯、採用案・撤回案 |
| [docs/IMPLEMENTATION_NOTES.md](docs/IMPLEMENTATION_NOTES.md) | 実装の注意、受け入れテスト案、未規定の境界ケース |
| [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) | 未規定部分について実装で仮に決めたこと（要確認） |
| [ai/README.md](ai/README.md) | ルール改善システムの使い方 |
| [images/INDEX.md](images/INDEX.md) | 生成画像17枚と採用状況 |
| [CODEX_START.md](CODEX_START.md) | ChatGPT から Codex への引き継ぎ時の開始プロンプト（記録として保存） |

画像はコンセプト画であり、描かれた盤面・駒数・合法手・文言を仕様とみなさない。ルールは RULEBOOK.md、UIは UI_SPEC.md とユーザーの明示要求が優先。
