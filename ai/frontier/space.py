"""ルール案の範囲。数値を選ぶ候補と、日本語での言い方をここにまとめる。
新しいルールを足すときは engine/rules.hpp の enum、core.py の RULES、この表の3か所に書く。"""
import random

from .core import RULES, rules

SPACE = dict(
    komi=[x + 0.5 for x in range(16)],
    komi_to=[0, 1],
    # 偶数なら後手、奇数なら先手が、最初に変える機会を持つ
    hold1=[0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16, 17, 20, 21, 24, 25, 30, 31],
    hold2=[0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16, 17, 20, 21, 24, 25, 30, 31],
    limit1=[0, 12, 13, 16, 17, 20, 21, 24, 25, 30, 31, 40, 41],
    limit2=[0, 12, 13, 16, 17, 20, 21, 24, 25, 30, 31, 35, 40, 41],
    right1=[0, 1, 2],
    right2=[0, 1, 2, 3],
    changes=[2, 1],
    again=[0, 1],
    kingp=[0, 1, 2, 4, 6, 8, 12, 64],
    nocheck=[0, 1],
    revkomi=[0, 0.5, 1.5, 2.5, 3.5, 4.5, 6.5],
    safe=[0, 1, 2, 4, 6, 8],
    order=[0, 1, 2, 3, 4, 5, 6],
    kpass=[0, 1],
    free2=[0, 1],
    kingback=[0, 1],
    crown=[0], # 王の継承は専用の比較試験だけで選ぶ。従来の探索・学習の乱数列も保つ
    spark=[0],
    heirs=[0],
    response=[0],
)
# おもに動かす項目。ほかの項目はルールが複雑になるので、たまにしか試さない
# 出口のしくみ（free2、kingback）と、キングを置く時期（kingp）も、ユーザーの決定（2026-12-08）で、おもに動かす項目に入れた
MAIN = ["komi", "komi_to", "hold1", "hold2", "safe", "order", "free2", "kingback", "kingp"]
WHO = ["後手", "先手", "どちらでも", "まだ変えていない側"]
# 変えられる向き（order の値の順）
ORDERS = ["どのルールへも変えられる", "変える順番を チェス→囲碁→リバーシ→チェス に固定", "変える順番を チェス→リバーシ→囲碁→チェス に固定",
          "変えられないのは、チェスからリバーシだけ（リバーシから囲碁へは変えられる）", "変えられないのは、リバーシから囲碁だけ",
          "チェスからリバーシへも、リバーシから囲碁へも変えられない", "囲碁とリバーシのあいだは、どちら向きにも変えられない（チェスをはさむ）"]
ONCE = dict(right1=2, right2=3)  # ルールチェンジは1人1回ずつ、どちらから使ってもよい
# いまの公式ルール v1.3（2026-12-14 にユーザーが採用）。packages/engine と同じ結果になること（tests/compare.py）
# v1.2 は komi=7.5 hold1=20 limit2=0 safe=4 order=4。2026-12-14 より前の reports/ と記録にある「今のルール」は v1.2 のこと
NOW = dict(RULES, **ONCE, komi=2.5, limit2=35, safe=6, order=1, kpass=1)


def ok(r):
    return all(not r[f"limit{i}"] or abs(r[f"limit{i}"]) >= r[f"hold{i}"] for i in (1, 2))


def mutate(base, rng=random, p=0.3, keys=None):
    """base から、それぞれの項目を確率 p で別の値にしたルール案"""
    while True:
        r = dict(base)
        for k, v in SPACE.items():
            if len(v)>1 and (keys is None or k in keys) and rng.random() < p:
                r[k] = rng.choice(v)
        if ok(r):
            return r


def parse(args):
    """「safe=6 komi=9.5」のような指定を数字に直す"""
    return {k: float(v) for k, v in (a.split("=") for a in args if "=" in a)}


def training_rules(rng=random):
    """学習に使うルール: 今のルールと、その数字を少し変えた案。変わった案も少し混ぜる。戻り値は (種類, ルール)"""
    if rng.random() < 0.3:
        return 0, rules(**NOW)
    base = dict(NOW, safe=rng.choice([1, 2, 4, 8]), order=rng.choice([0, 1, 1, 4, 5, 6]), kpass=int(rng.random() < 0.8),
                free2=int(rng.random() < 0.5), kingback=int(rng.random() < 0.5), kingp=rng.choice([2, 4, 8, 8]))
    r = mutate(base, rng, rng.choice([0, 0.2, 0.4, 0.6]), [k for k in MAIN if k not in ("safe", "order", "free2", "kingback", "kingp")])
    if rng.random() < 0.4:  # 2番目のルール（たまに最初のルールも）を、決まった手数までに必ず変える案
        n = rng.choice(SPACE["limit1"][1:])
        r.update(limit1=n * (rng.random() < 0.2), limit2=n)
        if not ok(r):
            r.update(hold1=0, hold2=0)
    if rng.random() < 0.15:
        return 3, rules(**mutate(r, rng, 0.12))
    return 2, rules(**r)


def describe(r):
    """今のルールと違う点を日本語で並べる"""
    d = {k: r[k] for k in r if r[k] != NOW[k]}
    out = []
    if d.get("changes") == 0:
        return ["ルールチェンジなし（単体ゲーム）"]
    if "changes" in d:
        out.append(f"ルールチェンジは1局に{r['changes']:.0f}回まで")
    if "komi" in d or "komi_to" in d:
        out.append(f"囲碁のコミは{['白', '後手'][int(r['komi_to'])]}に{r['komi']:g}目")
    if r["limit1"] and r["limit1"] == r["limit2"]:
        out.append(f"1つのルールは{r['limit1']:.0f}手まで。それまでに必ず変える")
    for i, n in ((1, "最初"), (2, "2番目")):
        h, l, w = r[f"hold{i}"], r[f"limit{i}"], r[f"right{i}"]
        if f"right{i}" in d:
            out.append(f"{n}のルールを変えられるのは{WHO[int(w)]}")
        if f"hold{i}" in d:
            out.append(f"{n}のルールは、" + (f"{'変わって' * (i - 1)}{h:.0f}手目から" if h else "いつでも") + "変えられる")
        if f"limit{i}" in d and r["limit1"] != r["limit2"]:
            out.append(f"{n}のルールは{-l:.0f}手目まで任意" if l < 0 else f"{n}のルールは{l:.0f}手目までに必ず変える" if l else f"{n}のルールは変えなくてもよい")
    if "again" in d:
        out.append(("1回目だけ、" if r["again"] == 2 else "") + "変えた側が続けて指す")
    if "kingp" in d:
        k = r["kingp"]
        out.append("キングを置く義務なし" if k > 60 else "最初の手でキングを置く" if k == 0 else f"自分のポーンが{k:.0f}個になったらキングを置く")
    if "nocheck" in d:
        out.append("相手の王を取れる形では、チェスに変えられない")
    if "cdraw" in d:
        out.append(["", "チェスの引き分けは駒の多い方の勝ち", "チェスの引き分けは後手の勝ち"][int(r["cdraw"])])
    if "revkomi" in d:
        out.append(f"リバーシは{['白', '後手'][int(r['komi_to'])]}に{r['revkomi']:g}石足して数える")
    if "safe" in d:
        k = int(r["safe"])
        out.append(["変えたとたんに終わる変更もできる", "リバーシへは、変えたあと相手が置けるときだけ変えられる"][k] if k < 2 else f"リバーシへは、変えたあと両者が{k - 1}か所以上置けるときだけ変えられる")
    if "kpass" in d:
        out.append("リバーシでも、キングを置く番ならパスできる")
    if "order" in d:
        out.append(ORDERS[int(r["order"])])
    if "free2" in d:
        out.append("2回目のルールチェンジは、向きの決まりなしで、残りのルールへ変えられる" if r["free2"] else "2回目のルールチェンジにも、向きの決まりがある")
    if "kingback" in d:
        out.append("チェスに変えるとき、裏返っていたキングは、置いた人の色に戻る" if r["kingback"] else "チェスに変えるとき、キングの色は戻らない")
    if "crown" in d:
        out.append(f"王の継承、チェスへは各色{r['crown']:g}枚以上で移行可" if r["crown"]>=0 else
                   f"今の王で無理なら盤上合計{-r['crown']:g}枚以上で王の継承")
    if r.get("heirs"):
        out.append("盤上の王で入れれば枚数を問わない")
    if r.get("spark"):
        at=["その手","次の人が指した直後","その手と次の人が指した直後"][int(r.get("response",0))]
        out.append(("2回目だけ、" if r["spark"]<0 else "")+
                   f"駒を取ったとき、リバーシなら{abs(r['spark']):g}枚以上返したときは、{at}も変更できる")
    return out or ["今のルール"]
