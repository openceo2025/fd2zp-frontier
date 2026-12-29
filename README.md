# FD2ZPフロンティア

通称「フロンティア」。チェス・囲碁・リバーシを一枚の8×8盤で切り替えて戦うオリジナルの対戦ボードゲーム。駒は表裏が白黒の丸いディスクで、チェスの駒種の記号を持つ。盤面はそのままにルールだけが変わり、最後に終局したルールの勝敗が対局の結果になる。

**[確定ルール v1.4](docs/RULEBOOK.md)**（2026-12-29）を [試験対局 β2](https://play.mind-atlas.org/?beta=1) で遊べる。通常対戦は [v1.3](docs/RULEBOOK_v1.3.md) のまま。保存局は開始時の版で再開する。

王の継承は維持。チェックの切り返しルールチェンジを採用。2番目のルールでは原則15手目から任意で変更できる。チェスへは双方8個、リバーシへは双方6か所以上。開始別の得点率差はこの条件の準決勝で4.45ポイント。目標の3ポイントには届いていない。

## 開発中の試験対局

[フロンティアの現在地](docs/FRONTIER_STATUS.md) に、実際に指せる問題、対局の要点、検証済みの範囲をまとめた。

- [23手目　王の逃げ道](https://play.mind-atlas.org/?beta=1&challenge=27&problem=12) は、黒の唯一の逃げ手からどう勝負をつなぐか。「応答15」と「切り返し」を同じ局面で試せる。後者ではチェックの切り返しルールチェンジが使える。どちらも研究当時のリバーシ移行条件は双方5か所。[30万局の試験計画](docs/SERVICE_STUDY.md)
- [10手目　六つ目の入り口](https://play.mind-atlas.org/?beta=1&challenge=27&problem=14) は、準決勝で選んだ練習用の「6か所」と「応答15」を同じ盤で比較。白を仮置きして、黒と白がリバーシで置ける場所を切り替えて見られる。初手から試すには上の局面一覧で「初手から指す」を選んで「6か所」を押す。
- [試験版で遊ぶ](https://play.mind-atlas.org/?beta=1) · [遊び方とネットβの検証](docs/FRONTIER_BETA.md)
- [同じ序盤でAIに挑む](https://play.mind-atlas.org/?beta=1&challenge=22) はリバーシの7手目から。同じ盤、同じ相手で5手先を読んだAIの棋譜と自分の一局を比べられる。
- [王を選ぶ](https://play.mind-atlas.org/?beta=1&challenge=26) では、自分の王が違えば同じ一手で詰む側が入れ替わる。4問の研究。
- [50手目の一撃](https://play.mind-atlas.org/?beta=1&challenge=25) · [A50が逃した一手](https://play.mind-atlas.org/?beta=1&challenge=25&problem=3) で、囲碁の初手が50手目にどう働くかを体験。研究用2問。
- [一手のすき](https://play.mind-atlas.org/?beta=1&challenge=24&problem=10) で白を持つ。黒が勝てる受けは一つだけ。解答後、配信中のA50と勝負を続けられる。
- [駒の違いを読む](https://play.mind-atlas.org/?beta=1&challenge=23) · [2、3、5手と読んで選び直す](https://play.mind-atlas.org/?beta=1&challenge=5) · [開始と先後を抽選して再戦する](docs/FRONTIER_BETA.md#両方が希望した場合の開始種目と先後を抽選)
- [一手でAIに挑む](https://play.mind-atlas.org/?beta=1&challenge=18) では、最初の一手を自分で選ぶ。AIだけの対局と、自分の一手からAIに任せた対局。5手後にどちらが勝ちそうか予想して、両方を最後まで見られる。自分の試験対局の棋譜からも試せる。
- [切るか、待つか](https://play.mind-atlas.org/?beta=1&challenge=4) · [初手からA50に挑む](https://play.mind-atlas.org/?beta=1&challenge=6) · [5手詰めの第13問](https://play.mind-atlas.org/?beta=1&challenge=7&problem=13)
- [黒番を指し継いでB40に挑む](https://play.mind-atlas.org/?beta=1&challenge=1) · [一枚の盤に、どれだけの続きがあるか](docs/FRONTIER_BREADTH.md)
- [自己対局AIに挑戦する](https://play.mind-atlas.org/?beta=1&ai=1) を開き、「自己対局AIに挑む」にチェック。AI対局の検証への参加は任意。終局後に送信を選んだ場合に限り、棋譜・時間・任意の感想を保存する。
- [v1.3 の独立検証](docs/FRONTIER_REVIEW.md) · [測定の定義と合格条件](docs/FRONTIER_EXPERIMENT.md) · [得られた棋譜と結果](docs/FRONTIER_FINDINGS.md)

通常版と同じサイトで試験版を選べる。先手は勝ち1、引分0.5、負け0で測り、各開始47〜53%かつ開始間の最高と最低の差3ポイント以内が目標。試験版は選抜の途中でも体験できる。ネット対局はレーティング対象外。正式リリースには別の独自ドメインを使う予定。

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
npm run beta       # このPCだけで試験版と対局サーバーを起動。ローカルの学習済みAIにも挑戦できる
npm run test:beta  # Chromiumで王の継承、詰め問題、招待、感想などを検査
npm run test:opponent # 配布用の画面とWeb用AIを端末内で検査
npm test           # ルールエンジン、対局サーバー、CPUのテスト
npm run typecheck
npm run build      # apps/web/dist に出力
python apps/web/scripts/art.py  # 盤・駒・背景の絵を作り直す（numpy, opencv, Pillow）
```

## 公開

Git Bash で `bash deploy/deploy.sh` を実行する。テスト、ビルド、送信、切り替えまで行い、動かなければ前の版に戻る。対局中の人は、つなぎ直して続きから指せる。

試遊先の更新は区切りのコミットで行う。直前のDBは `/var/backups/frontier/pre-deploy.db` に検算後に保存し、次の更新か1週間後の定時バックアップで入れ替える。従来のビルドを全て残すときは `KEEP_PRIOR=1 bash deploy/deploy.sh`。反映後に `node ops/check-play.mjs` で配信版、対局サーバー、ゲスト接続、スマホ幅の試験対局を確認する。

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

## 現在できること（v0.8）

- 登録なしのオンライン対戦（ゲスト）と、Googleでの登録（アカウント名、クラスとレーティング）。相手を探すか、合言葉や招待リンクで友だちと対局する。切断しても戻れる
- 持ち時間3種類（10分＋秒読み30秒、5分＋1手5秒追加、3分切れ負け）
- CPUとの対局。標準CPUは `apps/web/src/game/cpu.ts`。試験版では別途、自己対局AIを選べる。どちらも手を選ぶためにサーバーを使わない。
- 1台での2人対戦
- クラス（ブロンズ〜レジェンド）とレーティング（Glicko-2）、成績（勝率、ルールごとの勝敗、棋譜の再生）
- アバターの設定
- ルールチェンジ（1人1回、チェス→囲碁→リバーシ→チェスの順。2番目のルールは35手目まで。着手前に予約 → 着手と同時に変更。盤のマスが裏返って切り替わる）
- 囲碁・リバーシでの駒種選択、リバーシの自動パス、移行チェスの禁止事項、昇格選択
- 相手探しはレーティングの近い人から。同じ回線どうしや同じ2人の続けての対局はレーティングを動かさない。途中で抜けるのが続く人は相手探しを待たせる
- シーズンとランキング、引き分けの申し込み、決まったひとこと、観戦
- 通報、お問い合わせ、アカウントの削除、運営の画面
- CPUの強さ選び（3段階）、チュートリアル、英語の画面
- 利用規約とプライバシーポリシー

まだないもの: 大会、広告、友だち登録、Steam/Android のパッケージング。

## 資料

| 資料 | 内容 |
|---|---|
| [AGENTS.md](AGENTS.md) | このリポジトリで作業するエージェントへの指示 |
| [docs/RULEBOOK.md](docs/RULEBOOK.md) | 確定ルール v1.4と、旧版の参照先 |
| [docs/UI_SPEC.md](docs/UI_SPEC.md) | UI・UX要件、参考画像の読み方、画像にある誤り |
| [docs/LAUNCH_GAPS.md](docs/LAUNCH_GAPS.md) | 本番公開に足りないもの |
| [docs/DESIGN_HISTORY.md](docs/DESIGN_HISTORY.md) | 設計の経緯、採用案・撤回案 |
| [docs/IMPLEMENTATION_NOTES.md](docs/IMPLEMENTATION_NOTES.md) | 実装の注意、受け入れテスト案、未規定の境界ケース |
| [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) | 未規定部分について実装で仮に決めたこと（要確認） |
| [ai/README.md](ai/README.md) | ルール改善システムの使い方 |
| [images/INDEX.md](images/INDEX.md) | 生成画像17枚と採用状況 |
| [CODEX_START.md](CODEX_START.md) | ChatGPT から Codex への引き継ぎ時の開始プロンプト（記録として保存） |

画像はコンセプト画であり、描かれた盤面・駒数・合法手・文言を仕様とみなさない。ルールは RULEBOOK.md、UIは UI_SPEC.md とユーザーの明示要求が優先。
