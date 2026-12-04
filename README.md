# FD2ZPフロンティア

通称「フロンティア」。チェス・囲碁・リバーシを一枚の8×8盤で切り替えて戦うオリジナルの対戦ボードゲーム。駒は表裏が白黒の丸いディスクで、チェスの駒種の記号を持つ。盤面はそのままにルールだけが変わり、最後に終局したルールの勝敗が対局の結果になる。

基準仕様：[ルールブック v1.1](docs/RULEBOOK.md)（2026-12-04）

## リリース方針

1. **Steam と Web** で最初にリリース
2. その後 **Android アプリ**

技術スタック（2026-12-03 決定）: **TypeScript の Web 基盤**。同じコードを Web でそのまま公開し、Steam 版は Electron で包む（Steam機能は steamworks.js を想定）、Android 版は Capacitor でアプリ化する。ルールエンジンは描画・通信から独立させ、オンライン対戦のサーバー（Node）でも同じものを使う。

進め方（2026-12-03 決定）: まずアーティファクトで画面を作り込み、完成してから対局サーバーを VPS（Mind Atlas と同じ契約）に入れ、`play.mind-atlas.org` で公開する。

今後の方針（アバターの商業コラボ、大会など）は [AGENTS.md](AGENTS.md) の「今後の開発方針」にまとめてある。

- 画面の確認用アーティファクト: https://claude.ai/artifact/LRsJ2AMW73JwQiHZjz6GLd （`npm run build:artifact -w @three-rules/web` の出力を同じURLに再公開する）

## 構成

```
packages/engine   ルールエンジン（純粋関数、依存なし）とテスト
packages/protocol オンライン対戦の通信形式
apps/server       対局サーバー（Node + WebSocket）。盤面・時計・合法手はここが正
apps/web          画面（Vite + React）。Steam/Androidの土台にもなる
ai/               フロンティアのAIと、ルール改善システム（調査用。ゲームには入れない）
docs/             ルールブック、UI仕様、設計経緯、実装メモ、実装上の仮定
images/           ChatGPTで生成したデザイン参考画像17枚
```

今後追加する予定: `apps/desktop`（Electron／Steam）、Android（Capacitor）。

## 開発

```powershell
npm install
npm run dev        # http://localhost:5180 で起動（この端末で2人対戦）
npm run dev:server # 対局サーバー（オンライン対戦を試すとき）
npm test           # ルールエンジンと対局サーバーのテスト
npm run typecheck
npm run build      # apps/web/dist に出力
npm run build:artifact -w @three-rules/web  # 1枚のHTMLにまとめる（Claudeのアーティファクト用）
python apps/web/scripts/art.py  # 盤・駒・背景の絵を作り直す（numpy, opencv, Pillow）
```

## 現在できること（v0.5）

- トップページから「対戦」「成績」「設定」へ。「大会」は準備中
- 持ち時間3種類（10分＋秒読み30秒、5分＋1手5秒追加、3分切れ負け）
- この端末での2人対戦（ホットシート）。3種類どれからでも開始できる
- 合言葉でのオンライン対戦（切断後の復帰あり）。サーバーの公開はまだ
- ルールチェンジ（1人1回、20手目から。着手前に予約 → 着手と同時に変更。盤のマスが裏返って切り替わる）
- 囲碁・リバーシでの駒種選択、リバーシの自動パス
- 成績（勝率、ルールごとの勝敗、棋譜の再生）。この端末に保存
- 名前とアバターの設定（この端末に保存）。段級位とレーティングは表示だけ
- 移行チェスの禁止事項、昇格選択
- 囲碁への移行時の同時除去、反転・除去・配置のアニメーション
- 終局判定と結果表示、棋譜、投了、ルール説明ページ

まだないもの: 対局サーバーの公開、対戦相手になるAI、段級位とレーティングの変動、大会、Steam/Android のパッケージング。

## 資料

| 資料 | 内容 |
|---|---|
| [AGENTS.md](AGENTS.md) | このリポジトリで作業するエージェントへの指示 |
| [docs/RULEBOOK.md](docs/RULEBOOK.md) | 確定ルール v1.1（基準仕様） |
| [docs/UI_SPEC.md](docs/UI_SPEC.md) | UI・UX要件、参考画像の読み方、画像にある誤り |
| [docs/DESIGN_HISTORY.md](docs/DESIGN_HISTORY.md) | 設計の経緯、採用案・撤回案 |
| [docs/IMPLEMENTATION_NOTES.md](docs/IMPLEMENTATION_NOTES.md) | 実装の注意、受け入れテスト案、未規定の境界ケース |
| [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) | 未規定部分について実装で仮に決めたこと（要確認） |
| [ai/README.md](ai/README.md) | ルール改善システムの使い方 |
| [images/INDEX.md](images/INDEX.md) | 生成画像17枚と採用状況 |
| [CODEX_START.md](CODEX_START.md) | ChatGPT から Codex への引き継ぎ時の開始プロンプト（記録として保存） |

画像はコンセプト画であり、描かれた盤面・駒数・合法手・文言を仕様とみなさない。ルールは RULEBOOK.md、UIは UI_SPEC.md とユーザーの明示要求が優先。
