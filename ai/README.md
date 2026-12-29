# フロンティアのAIと、ルール改善システム

AIどうしを何万局も戦わせて、ルールの良し悪しを数字で比べます。
公式ルールは変えません。良さそうな案を出すところまでが仕事で、採用するかどうかは人が決めます。

## 試験版の研究

[合格条件と面白さの仮説](../docs/FRONTIER_EXPERIMENT.md)、[実測](../docs/FRONTIER_FINDINGS.md)、[ネットβの集計](../docs/FRONTIER_BETA.md)。通常版と版を分ける。開始3種類の実得点率は各47〜53%、開始同士は全て3ポイント差以内。AIの形勢値は別集計。保存した小分け対局の条件が違えば続行せず、別名で試験する。

```powershell
Set-Location ai
.venv\Scripts\python.exe -B tests/study.py
.venv\Scripts\python.exe -B tests/compare.py 900 --beta
.venv\Scripts\python.exe -B -m frontier.design wave
.venv\Scripts\python.exe -B -m frontier.coexist frontier.arena study1 --variants data/arena/wave.json --nets main/check5 --n 24 --sims 16
.venv\Scripts\python.exe -B -m frontier.access study1
.venv\Scripts\python.exe -B -m frontier.scorecard study1 --width 2
.venv\Scripts\python.exe -B -m frontier.selection study1 --width 2
```

これは手元の教師と重みがそろった環境での小さな動作確認例。実際の学習量、試験条件、版ごとの集計は [frontier-next](reports/frontier-next) に置く。`ai/models` と `ai/data` は配布物にもGitにも入れない。共有GPUを使う試験は `frontier.coexist` 経由で1件ずつ行う。競合したときに止めるのはこのプロセスが起動した専用ジョブだけ。

### 探索前の判断の検算

- `frontier.invariance --old` と `frontier.invariance` は、同じ棋譜から合法手と盤の一致を検査し、同じゲームを別の数字で表したときの方策・価値を比べる。CPU上の単精度。自己対局の得点差とは別に扱う。
- 新しい arena の入力は `cycle-1`。同じ試験を再開するときは小分けの中間結果も確認して、入力の形式を変えない。`--legacy-features` は旧試験を再現するための指定。盤と勝敗の規則は共通。
- `frontier.design depth` で作る3案を、同じAI・席・開始・乱数、`--paired-variants` で調べる。読み3、16の各々で、全手を自力、固定後のみ専門AI、変更の判断にも専門AIを使う。`frontier.depth --report` は実際に同じ変更まで進んだ対と全対を分けて記録する。
- `frontier.arena` の `--policies 0 1 3 4 8` は片側ずつの戦略を総当たりで測る。`frontier.matrix 試験名 --report` で、均衡の混合比や対策側の利得を計算する。全ての戦略を集めたゲームの解にはならない。

### 手を選ぶ前の4通り

`frontier.initiative` は、今の着手から変える、今は変えない、権利を取り消す、通常のまま、を比較する。着手直後まで固定する `frontier.branches` と母集団が異なる。CPUを使う場合の例を示す。結果を比べる2回は抽出条件を変えず、元の対局で同一の着手列だったことも確認する。

```powershell
.venv\Scripts\python.exe -B -m frontier.initiative due-a baseline v13 --deadline --n 2160 --sims 24 --seed 815442 --net lab/succession-a/s024 --cpu 2 --threads 2
.venv\Scripts\python.exe -B -m frontier.initiative due-b baseline v13 --deadline --n 2160 --sims 24 --seed 815442 --net lab/seed-b/s040 --cpu 2 --threads 2
.venv\Scripts\python.exe -B -m frontier.precompare due-a due-b --report deadline
```

- `--deadline` なしでは各回、時間帯、着手前の形勢ごとに指定局数まで抽出する。ありなら元の各局で延ばすか切るか選べた手を形勢ごとに最大1手ずつ採る。母数よりも多い上限を指定し、全ての該当局を含める。終局する手は延期に数えない。
- `frontier.design reply` で作る8つの基本設定のそれぞれで、特例なしと6種の特例を試す。`--paired-variants` を使った対局の後に `frontier.reply reply --n 120 --report` で比較。同じ乱数を使った8条件を独立な反復としない。
- `frontier.searchplan 試験名 tempo wave spark reply --reply --broad` は探索済みの案から、2系列のAIで成績が大きく崩れにくいと予想した案と、手触りの異なる案を選ぶ。予測の誤差は1案ずつ除いた検算で記録する。実際に別の対局で測るまで、合格や採用の根拠に使わない。

### 相手の一手と好みの開始

```powershell
.venv\Scripts\python.exe -B -m frontier.precompare due-a due-b --transfer
.venv\Scripts\python.exe -B -m frontier.coexist frontier.leverage prior-1 --legacy
.venv\Scripts\python.exe -B -m frontier.preference baseline 240 0-0,0-1,1-1 --mix-only
.venv\Scripts\python.exe -B -m frontier.sight baseline v13 optional --n 720
```

- `--transfer` は片方の系列で今切るかを選び、もう一方の同局面の続きで採点する。得点が両系列で一致するとは限らない。
- `leverage` は `branches` が作った3枝のうち、温存・権利なしで選ばれた相手の応手だけを残す2通りを指し直す。旧入力の prior-1 だけ `--legacy`。同じ応手で結果が変わる場合と、元の権利なしの棋譜の結果を再現できない場合を区別する。
- `preference` で開始比率を変えた場合を計算。旧形式の対局番号なら `--mix-only` を指定する。新しい形式では前半で決めた開始の得点を後半の局と比較できる。
- `sight` は各案の囲碁開始全局を対象に、リバーシからチェスへ切り替える3手詰めを検算する。全応手を含む木を `data/sight` に保存する。
- リポジトリのルートから `node ai/proof/check-sight.mjs --trees` で、β1の100局面の初手から全ての詰み手までをWeb版で検算する。`--trees` を外すと、配布版B40で全100問の8・64・256回の着手、宣言、詰め切れた応手も照合する。新しい調査の初回だけ `--save` で出力できる。

### Webの挑戦用AI

正式ルール v1.0 は `frontier-v1`。`node browser/check-official.mjs` で保存済みの準決勝 `entry6-check` 6,000局を照合する。配布用の `check-a50.wasm` と `check-b40.wasm` を使用する。`node browser/games.mjs` の既定はβ2。β1の再現には `--beta1` を付ける。C++ のルール比較では `FRONTIER_REPLY=1` を設定して `.venv/Scripts/python.exe -B tests/compare.py 1200 --edition frontier-b2` を使う。いずれも元の30万局の集計値には含めない。

研究用のチェックポイントのうち、B40とA50から推論用の係数だけを取り出し、端末で動く [対局エンジン](browser/player.cpp) と一緒に配信する。学習、評価用教師、GPU、別プロセス、運営用の鍵、棋譜データは含めない。Webサイトで任意に読み込むのは `apps/web/src/game/portable/` の各2ファイル（Wasmと係数）。

- [Zig 0.14.1](https://pypi.org/project/ziglang/0.14.1/) で `ai` を作業ディレクトリとして `./browser/build.ps1 -Zig <zig.exe>` を実行すると比較用ビルドを作る。公開版は Windows x64 wheel のSHA-256が `e4f7e089a44d5ce34181853a90cdb8456e63c6640f5d44b844a117055326c375` のものを使用。C++の入力、局面遷移、探索は実験版と共通。重みは半精度、展開後の演算は単精度。3×3の畳み込みには Winograd F(2×2, 3×3) を使う。
- B40の書き出しを2回行ってエンジンと重みがそれぞれ同じハッシュになることを確認した。配信物を入れ替えるときは署名の代わりに使わず、ファイルの取り違えを避けるため `portable.ts` の SHA-256 と配布用表示 `public/ai-notices.txt` をそろえる。
- `node browser/duel.mjs` で、配信バイナリが実戦問題で選ぶ手を再測定する。結果が変わったら局面問題の解説も見直す。20回は調査用で、対戦画面の強さは8・64・256回。
- `node browser/games.mjs 8 64 256` で端末AI同士の9局を TypeScript 版の合法手で照合。`.venv/Scripts/python.exe -B -m frontier.transfer wave c13h23n0` はβ1用。別の版では同条件の案名を指定する。開始ごと着手50局面、宣言50局面、各元対局から種類ごとに最大1局面を採る。推論値には勝ちの予測から負けの予測を引いた値、方策の比較には合法手のロジットを使う。観測した差の小ささを未知の局面に対する上限にしない。
- モデルを読み込むのは「自己対局AIに挑む」を選ぶか、AIを使う練習・検討を選んだ人だけ。Workerのみに [WebAssembly 用の CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src) を設定し、Worker では通信を許可しない。[専用ワーカーの CSP](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers#content_security_policy) を参照。端末内の手順をWebの対局サーバーには送らない。

A50はA24からさらに72,843局で更新した8段128チャンネル。チェックポイントはこの作業環境に置き、公開するのは推論に必要なものだけ。学習元の教師や実行環境、重みがない別のPCでは再学習やフル精度との照合まではできない。追加の測定手順は次のとおり。

```powershell
./browser/build.ps1 -Zig <zig.exe> -A50
.venv/Scripts/python.exe -B -m frontier.transfer pure wave --n 50 --large --edition frontier-b1
node browser/games.mjs --large
node proof/check-sight.mjs --large
.venv/Scripts/python.exe -B -m frontier.web_openings
node browser/match.mjs --save
node browser/match.mjs --verify
```

`--verify` では、配布物のハッシュ、初期図と事前登録した序盤からの全手の合法性、実得点、最終ルール、集計を確認。研究用の元棋譜を持たない人も、これらの項目は配布バイナリ、序盤ファイル、集計後の結果から確認できる。AIを再実行するには未使用の作業環境で `--verify` を外す。各ペアをチェックポイントとして再開する。

## しくみ

- **ルールがまだ変わるあいだ**は、3つのルールを1つで指せる「統合AI」が指します。自己対局で育てました。
- **もう変わらなくなったら**、そこからは普通のチェス・囲碁・リバーシです。本物の強いAI（Fairy-Stockfish、KataGo、Edax）が勝敗を判定し、決勝では最後まで指します。
- 本物のAIの答えは、統合AIを育てるときの手本にもなります。チェスとリバーシの局面では、指すときの候補にも入れます。

本物のAIは `teachers/` にあり、調査だけに使います。ゲームには入れません（Fairy-Stockfish と Edax は GPL-3 なので、入れるとゲームのソースも公開することになります。KataGo は MIT）。

## 使い方

`ai` フォルダーで実行します。どれも途中からつづけられます。

| やりたいこと | コマンド |
|---|---|
| AIを育てる（1時間） | `.venv\Scripts\python -m frontier.train --hours 1` |
| 良いルールを探す（2時間） | `.venv\Scripts\python -m frontier.improve --hours 2` |
| 記録を分けて、新しく探し直す（前の記録の良い案を混ぜる） | `.venv\Scripts\python -m frontier.improve --hours 4 --tag 2 --old archive.json` |
| 残った案で決勝をする | `.venv\Scripts\python -m frontier.improve --final 40` |
| 決勝の採点の途中で落ちたとき、学び直しを飛ばして採点から続ける | `.venv\Scripts\python -m frontier.improve --final 40 --net models\main\final.pt` |
| 決勝の結果をページにする（`reports\index.html`） | `.venv\Scripts\python -m frontier.page` |
| 今のルールと、思いついた案を比べる | `.venv\Scripts\python -m frontier.measure hold1=30 komi=6.5` |
| 面白さの物差しで測る（`reports\fun.json`。1〜2時間） | `.venv\Scripts\python -m frontier.fun` |
| 案をいくつか並べて測る。先手の勝率は4倍の対局で | `.venv\Scripts\python -m frontier.fun "order=6 komi=3.5; order=5" --first 4 --tag a` |
| 前に測った結果をもう一度出す | `.venv\Scripts\python -m frontier.fun --show` |
| AIが落ち着いたかを確かめる（練習をはさんで同じ案を何回も測る） | `.venv\Scripts\python -m frontier.settle "order=5; safe=8" --rounds 4 --learn 18 --tag 2` |
| 決勝に残った案を、いくつものAIで測り直す | `.venv\Scripts\python -m frontier.settle --final final3.json --nets models\main\search3-4.pt models\main\final3.pt --cross --opening 8` |
| 保存してあるAIをいくつも使って測り直す（序盤を8手までばらけさせ、違うAIどうしの総当たり） | `.venv\Scripts\python -m frontier.settle "order=5" --nets models\main\final.pt models\main\settle2-4.pt --cross --opening 8 --tag 2-cross` |
| 有望な案のまわりの数字を、まとめて細かく調べる（`reports\tune.json`） | `.venv\Scripts\python -m frontier.tune "order=1 limit2=30" --vary "komi=0.5,1.5,2.5 limit2=24,30,40" --nets models\main\search3-8.pt models\main\final3.pt` |
| 案が目標に入っているかを、いくつものAIと強さ3通りで最後に確かめる（数時間。落ちても続きから測れる） | `.venv\Scripts\python -m frontier.check "order=1 limit2=30; safe=6" --nets models\main\search3-5.pt models\main\final3.pt --tag 4` |
| 最後に確かめる前に、その案をAIに練習させる（`models\main\check4.pt` ができるので、`--nets` に足す） | `.venv\Scripts\python -m frontier.check "order=1 limit2=30; safe=6" --learn 45 --tag 4` |
| 確かめた結果をもう一度出す | `.venv\Scripts\python -m frontier.check --show --tag 4` |
| AIどうしの対局を見る | `.venv\Scripts\python -m frontier.show 012` |

止めるときは `ai\models\stop` という空のファイルを作ります。次の区切りで保存して終わります。

長く動かすときは、落ちたら自動でやり直す形で動かします。GPUのエラーで落ちることがあるためです（2026-12-04 と 12-08。Windows の記録では、GPUのドライバーのエラーが同じ時刻に残っている。原因は分かっていない）。落ちたプログラムは、ほかのスレッドを待たずにすぐ終わります（`core.py` の `guard`）。

## 何を良いゲームとみなすか

点数は100点満点で、重みは `frontier/measure.py` の `WEIGHT` にあります。五分であることと、面白いことの両方を見ます（進め方と目標の数字はユーザーが決めました。2026-12-06、12-07）。

五分であること

- **公平さ（22）** 先手の勝率が5割に近いほど高い
- **開始ルールの均衡（18）** チェス・囲碁・リバーシのどれから始めても、先手の勝率が同じほど高い。定跡ができず、好みで選べるようにするため
- **奥深さ（12）** 長く読む側がどれだけ勝ちやすいか、選べる手の数、勝敗が分からない時間の長さ。単体のチェス・囲碁・リバーシと比べる
- **長さ（8）** 手数が、単体で遊んだときの範囲に入っているか

面白いこと

- **決着するルール（22）** チェス・囲碁・リバーシのどれも、決着の20%以上を受け持つと満点（`FINALS`）。開始ルールごとに見て、1つのルールでばかり決着する（8割を超える）と、その分を引く
- **得意な人どうし（18）** 得意なルールが違う人どうしの勝率が45〜55%なら満点（`DUEL`）。得意な人の代わりは、そのルールの局面だけ4倍読むAI。対局が別に要るので、探すときは上位の案だけ測り、測っていない案は今のルールと同じくらいの点（`UNKNOWN`）にしておく

ルールを変えてすぐ（6手以内に）終わる対局が多いと、その割合だけ点を引きます（`ABRUPT`）。
変えられるようになったとたんに変える対局が25%を超えると、超えた分だけ点を引きます（`SOON`）。
変更が多い案は覚えにくいので、少しずつ点を引きます（`improve.py` の `COST`）。

探すときの点数は、良さそうな案を残すための目安です。決勝に残った案は、目標の数字（先手の勝率47〜53%、決着するルール20%以上、得意な人どうし45〜55%）に入っているかを、対局を増やして確かめます。

いちばん近い案が少しだけ目標から外れているときは、`frontier.tune` で、まわりの数字を何十通りも同時に動かします。違うAIどうしの対局の記録から、どの数字が何に効くかを見積もり、はみ出しがいちばん小さくなる組を選びます。見積もりなので、最後は `frontier.check` で、いくつものAIと強さ3通りで測り直します。

## 面白さの物差し（2026-12-06）

五分であることと、面白いことは別です。前の点数は面白さをほとんど測れなかったので（最高点だった「一方通行」は、チェスから始めるとたいていチェスのまま終わる案でした）、`frontier/fun.py` で次の4つを測ります。このうち、決着するルールと、得意な人どうしの勝率は、ルール探しの点数にも入れました（2026-12-07）。

- **3つのルールに出番があるか** どのルールで決着するか、どの順番を通るか
- **ルールチェンジが見せ場になるか** 起きる割合、2人とも使うか、いつ変えるか、変えたあと何手続くか。最後のルールに入った時点で、本物のAIから見て勝負がもう決まっているか
- **得意な人が報われるか** 1つのルールの局面だけ4倍読むAI（そのルールが得意な人の代わり）を、どこでも同じだけ読むAIと戦わせる。単体のゲームでの勝率と比べて、その腕前の何割が通じるかを見る
- **逆転が起きるか** 勝った側の形勢がいちばん悪かったときの値で数える。ただし形勢は統合AIの見立てで、囲碁とリバーシでは当てにならない（単体のリバーシで「逆転勝ち」が5割と出る）。チェス以外は参考にとどめる

進め方はユーザーが決めました（2026-12-06）。五分（先手の勝率、開始ルールの均衡、手数、奥深さ）は合格ラインにして、合格した案の中で面白さを比べる。文面が増えない調整（数字）から試す。変更は1つの版にまとめる。

目標の数字もユーザーが決めました（2026-12-07）。決着するルールは、どれも20%以上。得意な人どうしは45〜55%。先手の勝率は、どのルールから始めても47〜53%（局数を4倍にして、AIの強さ3通りで確かめる）。手数、変える時期の散らばり、変えたあとの長さは、今の水準を保つ。数字の調整で足りなければ、変えられる向きの変更も候補に入れる。

## 測るときの注意（2026-12-07）

AIが1つだと、リバーシ開始の先手の勝率は測れません。同じルールでも、AIに練習を18分足すたびに 64・47・71・77・17% と動きました（`reports/settle2.json`）。そのAIの得意な進行ひとつで数字が決まるためです。チェス開始と囲碁開始は5〜12ポイントの幅に収まります。

序盤を1〜8手ばらけさせると、AIごとのずれは小さくなり（26〜65%）、違うAIどうしを戦わせると、さらに小さくなりました（40〜60%）。そこで2026-12-08から、探索と決勝では序盤をばらけさせ（`measure.py` の `OPEN`）、決勝に残った案は、探索の途中のAIと決勝のAIを使って、同じAIどうしと違うAIどうしの両方で測り直します（`frontier.settle --final`）。

探すときの点数も、同じ理由で当てになりません。AIがまだ抜け道を覚えていない案ほど、五分に見えます（探索で満点だった案が、決勝の前に40分練習させると外れました）。

AIは練習させるほど強くなり続けています（探索のあとのAIは、前日のAIに今のルールで85%勝つ）。古いAIで測った数字と、新しいAIで測った数字は比べられません。

## 出口のしくみ（2026-12-08）

ルールを変える権利があっても、変えられない場面が多いと、入ったら出られない「行き止まり」ができます。当時のルール（v1.2）では、リバーシの局面で変えられたのは6%の手番だけでした（チェスへはキングが白黒そろわない、囲碁へは向きで禁止）。ユーザーの決定（2026-12-08）で、出口のしくみを変える案も探します。いま探せるのは次の2つです。どちらも案で、採用されたルールではありません。

- `free2=1` 2回目のルールチェンジは、向きの決まりなしで、残りのルールへ変えられる
- `kingback=1` チェスに変えるとき、裏返っていたキングは、置いた人の色に戻る

キングを置く時期（`kingp`。今は自分のポーンが8個になったら）も、おもに動かす項目に入れました。

## 新しいルールを足すには

1. `engine/rules.hpp` の enum に項目を足し、使う場所を書く
2. `frontier/core.py` の `RULES` に、足す前と同じ動きになる値を足す（同じ順番で）
3. `frontier/space.py` の `SPACE` に試す値、`describe` に日本語の説明を足す
4. `engine/search.hpp` の `features` に足す（AIがそのルールを見分けられるようにする）。盤面以外の入力（`NGL` = 64）は、2026-12-08 に `free2` と `kingback` を入れて空きがなくなった。次に足すときは `NGL` を増やすことになり、保存してある学習データ（`data/*.bin`）の作り直しか変換が要る。足した入力の重みは、学習の前に0にしておく（新しい入力が、学習していない重みでAIを乱さないように）
5. `python tests/compare.py` で今のルールが公式エンジンと同じままか、`python tests/variants.py` で新しい項目が説明どおりに動くかを確かめる

案が採用されたら、`frontier/space.py` の `NOW`（今のルール）と `packages/engine` を書き換えて、`tests/compare.py` で同じになったことを確かめます。いまは v1.3 です（2026-12-14 に採用。期限35手で、キングの決まりを足さない案）。2026-12-14 より前の `reports/` にある「今のルール」は v1.2（`komi=7.5 hold1=20 limit2=0 safe=4 order=4`）のことです。ポーンの残りの数はネットの入力に使っているので、AI側では1で止めて、いつでも置けるようにしてあります。

駒を置く順番を決めるルールは、調整の奥の手としてまだ入れていません（ユーザーの決定）。

## 中身

- `engine/` ルール、先読み、本物のAIとのやりとり（C++）。`rules.hpp` は `packages/engine` と同じ結果になることを確認済み
- `frontier/` 学習・採点・ルール探し（Python）
- `teachers/` 本物のAI。`tests/masters.py` で、チェスの合法手が Fairy-Stockfish と同じことを確認済み
- `models/` 育ったAI、`data/` 学習データ、`reports/` 結果

## チェスへの移行を強制できるか、5手で詰むか

作業場所は `ai`。以下の探索と出題検査は CPU。元の対局セット `pure` はこのPCの研究用データ。配布する局面の検算は棋譜の控えとアプリのAIで実行できる。

```powershell
.venv\Scripts\python.exe -B -m frontier.door door1 pure v13 wave --threads 2 --budgets 256 4096 32768 --report --verify
.venv\Scripts\python.exe -B -m frontier.door ladder pure v13 wave --threads 1 --ladder --budgets 512 8192 --report --verify
.venv\Scripts\python.exe -B -m frontier.five pure v13 wave --threads 1 --report
node proof/check-five.mjs --classic
node proof/check-five.mjs
node proof/check-five.mjs --models --verify
node browser/line.mjs frontier-b1 a8 --verify
```

door は両者が協力しても切れない条件と、妨害されても切れる条件を別に検査する。相手の勝ちを減らせるかは採点していない。未確定を不可能に変換しない。check-five の最後の行は配布AIを全35問・各3段階で読み直すため時間がかかる。試験対局とWebの合致、駒を置ける場合の3手詰みの不在、連続王手で5手以内に詰む全変化を検査。詳細は[検証記録](../docs/FRONTIER_FINDINGS.md)参照。

### 他のAIがGPUを解放したままプロセスを残すとき

`frontier.coexist` は他の計算PIDを検出するとこの対局・学習ジョブを解放し、保存済みの単位から再開する。WindowsのWDDMでは計算を終えたアプリも長く残るので、その場合のみ、他のプロセスのGPUエンジン別累積時間とコミット量を読み取り専用で確認する。90秒間全カウンタで処理時間の変化なし、コミット量が増えず8GiB以下、空きが7GiB以上（継続中6GiB以上）なら、待機中とみなして実行できる。待機中の他PIDと並行する間は通常の4秒から約1秒に監視を短縮する。活動再開・空き不足・測定不能なら譲る。短い監視間隔内の同時利用はありうる。Blender等は別に扱い、描画中は推論を休む。共有相手のモデルやプロセスに触れない。判定の履歴はローカルの `data/gpu-study.jsonl` に残す。

### 16案の追試から1案の確認戦までを再開する

[先に決めた手順](../docs/FRONTIER_EXPERIMENT.md#一つに固定してからの確認)を実行する。対局は Windows のこの研究用環境で行う。元のチェックポイント4個、モデル、専用AI、過去の探索データ、最初の3試験の指名ファイルが必要。リポジトリにはそれらの代わりに条件と集計を残す。PCの再起動で勝手にプログラムが立ち上がることはない。

作業場所は `ai`。最初の行はGPUを使わず、最終ファイルがある割付数を表示する。2行目は対局と集計を行う。途中で電源やプロセスが落ちた場合も同じ2行目でいい。どれか1試験の監査だけなら3行目の例。既にGPUを使う調査があるときはその終了を待つ。

```powershell
.venv\Scripts\python.exe -B -m frontier.cup
.venv\Scripts\python.exe -B -u -m frontier.cup --run
.venv\Scripts\python.exe -B -m frontier.cup --audit trial64
```

- 23,040局、17,280局、12,960局で候補を選ぶ。8案を28,800局で再比較し、1案を `data/arena/frozen.json` に固定。通常24,000局、弱い12,000局、強い12,000局はそれぞれ単独で検査する。合計130,080局を1標本としない。試験途中の数字を理由に案や対戦割を変えない。
- GPUを使うときは毎回 `frontier.coexist` を経由する。他のGPU計算を検出したらこちらが譲り、空きメモリや温度も監視する。確認の間隔内など一時的な重なりはありうる。区切りを指定するには `--through bridge` など。終了時刻は環境変数 `FRONTIER_UNTIL_UTC`（UTCオフセット付きISO形式）。途中の保存は各試験の下の `pieces`。書き掛けの `.pending` は完成数に含めない。
- 同名の割付を再利用する際も、設定、候補と並び、モデルのハッシュ、実行エンジン、乱数、局番号、3開始と両席を照合する。数がそろっても検査に失敗したら停止。棋譜の独立再生と、人がどのくらい楽しめるかの評価は別に行う。

### 長い対局を端末で続ける

`browser/build.ps1 -Zig <zig.exe> -Twin -LongGame` でB40用、さらに `-A50` を付けるとA50用の `long-*.wasm` を作る。共通の探索規則にある手数と履歴の上限だけを4,096に拡張したコピーを使う。係数は従来のまま。対局中は399手まで指した状態からこのモジュールを使う。研究上の打切りは400手を維持。リポジトリ直下で `node ai/browser/long-game.mjs` と `node ops/test-long-game.mjs` で再現できる。
