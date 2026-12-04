# フロンティアのAIと、ルール改善システム

AIどうしを何万局も戦わせて、ルールの良し悪しを数字で比べます。
公式ルールは変えません。良さそうな案を出すところまでが仕事で、採用するかどうかは人が決めます。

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
| 残った案で決勝をする | `.venv\Scripts\python -m frontier.improve --final 40` |
| 決勝の結果をページにする（`reports\index.html`） | `.venv\Scripts\python -m frontier.page` |
| 今のルールと、思いついた案を比べる | `.venv\Scripts\python -m frontier.measure hold1=30 komi=6.5` |
| AIどうしの対局を見る | `.venv\Scripts\python -m frontier.show 012` |

止めるときは `ai\models\stop` という空のファイルを作ります。次の区切りで保存して終わります。

## 何を良いゲームとみなすか

点数は100点満点で、重みは `frontier/measure.py` の `WEIGHT` にあります。

- **公平さ（30）** 先手の勝率が5割に近いほど高い
- **開始ルールの均衡（25）** チェス・囲碁・リバーシのどれから始めても、先手の勝率が同じほど高い。定跡ができず、好みで選べるようにするため
- **奥深さ（20）** 長く読む側がどれだけ勝ちやすいか、選べる手の数、勝敗が分からない時間の長さ。単体のチェス・囲碁・リバーシと比べる
- **長さ（13）** 手数が、単体で遊んだときの範囲に入っているか
- **変化（12）** 1局の中で、3つのルールがまんべんなく使われるか（それぞれのルールで指した手数の割合）

ルールを変えてすぐ（6手以内に）終わる対局が多いと、その割合だけ点を引きます（`ABRUPT`）。
変更が多い案は覚えにくいので、少しずつ点を引きます（`improve.py` の `COST`）。

## 新しいルールを足すには

1. `engine/rules.hpp` の enum に項目を足し、使う場所を書く
2. `frontier/core.py` の `RULES` に、足す前と同じ動きになる値を足す（同じ順番で）
3. `frontier/space.py` の `SPACE` に試す値、`describe` に日本語の説明を足す
4. `engine/search.hpp` の `features` に足す（AIがそのルールを見分けられるようにする）
5. `python tests/compare.py` で今のルールが公式エンジンと同じままか、`python tests/variants.py` で新しい項目が説明どおりに動くかを確かめる

案が採用されたら、`frontier/space.py` の `NOW`（今のルール）と `packages/engine` を書き換えて、`tests/compare.py` で同じになったことを確かめます。いまは v1.1（案C改、2026-12-04 採用）です。

駒を置く順番を決めるルールは、調整の奥の手としてまだ入れていません（ユーザーの決定）。

## 中身

- `engine/` ルール、先読み、本物のAIとのやりとり（C++）。`rules.hpp` は `packages/engine` と同じ結果になることを確認済み
- `frontier/` 学習・採点・ルール探し（Python）
- `teachers/` 本物のAI。`tests/masters.py` で、チェスの合法手が Fairy-Stockfish と同じことを確認済み
- `models/` 育ったAI、`data/` 学習データ、`reports/` 結果
