"""面白さの物差し。先手と後手が五分かどうか（measure.py）とは別に、ルールを4つの見方で測る。ルールは変えない。

  1. 3つのルールに出番があるか      どのルールで決着するか、どの順番を通るか
  2. ルールチェンジが見せ場になるか  起きる割合、2人とも使うか、いつ変えるか、変えたあと何手続くか、劣勢の側の手段になっているか
  3. 逆転が起きるか                 同じAI・同じ読みの深さで、単体のチェス・囲碁・リバーシと比べる
  4. 得意な人が報われるか           1つのルールだけ深く読むAIを、どれも同じだけ読むAIと戦わせる

  python -m frontier.fun                     今のルールを測る（結果は reports/fun.json）
  python -m frontier.fun hold1=30 --tag a    今のルールと、そこを変えた案を測る（reports/fun-a.json）。「;」で区切ると、いくつもの案を一度に測る
  python -m frontier.fun --first 4           先手の勝率を測る対局を4倍にする
  python -m frontier.fun --scale 0.05        動作確認（対局数を減らす）
  python -m frontier.fun --arena baseline    保存した棋譜から2,3,5手の発見、選択の余地、決着感、権利の価値を測る
"""
import argparse, json, math, time
from pathlib import Path

import numpy as np
import torch

from .core import MODES, ROOT
from .measure import BASE, HI, PAIRS, SINGLE, C, a_side, duels, elo, mean, only, play, rate, report, score, skill, stats
from .net import fast, load
from .space import NOW, describe, parse

BEHIND = 0.3  # 形勢がこれより悪ければ「劣勢」（勝つ見込み35%以下）。形勢は -1〜1
LOST = 0.5    # これより悪いところから勝てば「逆転勝ち」（勝つ見込み25%以下）
NONE = (0, 0, 0)


def shape(x, r):
    """ルールの出番と、ルールチェンジの中身（本物のAIが最後まで指した対局から）"""
    ph, res, start = x[:, C["phases"]].astype(int), x[:, C["result"]], x[:, C["start"]]
    won = lambda v: rate(v / 2 + 0.5)
    d = dict(games=len(x), changes=[mean(ph == k) for k in (1, 2, 3)],
             finals=[[mean(x[start == s][:, C["final"]] == m) for m in range(3)] for s in range(3)], routes=[])
    code = x[:, C["order"]].astype(int)
    for k in sorted(set(zip(ph.tolist(), code.tolist())), key=lambda k: -np.sum((ph == k[0]) & (code == k[1]))):
        y = x[(ph == k[0]) & (code == k[1])]
        d["routes"].append(dict(path=[k[1] // 3**i % 3 for i in range(k[0])], share=len(y) / len(x), first=won(y[:, C["result"]]), plies=mean(y[:, C["plies"]])))
    q = lambda v: [float(a) for a in np.percentile(v, [25, 50, 75])] if len(v) else [0, 0, 0]
    a, b = x[ph >= 2], x[ph == 3]
    last = a[np.arange(len(a)), C["len1"] + a[:, C["phases"]].astype(int) - 1]
    # 最初の機会: 変えられるようになった手と、その次の手（相手にとっての最初の機会）
    d["first_change"] = dict(at=q(a[:, C["len1"]]), soonest=mean(a[:, C["len1"]] <= r["hold1"] + 1), by_first=mean(a[:, C["who1"]] > 0))
    d["second_change"] = dict(after=q(b[:, C["len2"]]), at_once=mean(b[:, C["len2"]] <= 2))
    d["after_last"] = dict(plies=q(last), abrupt=mean(last <= 6))
    # 変えた側の立場: 変えなかった場合の形勢（keep）で分ける
    d["changer"] = []
    turned = np.zeros(len(x), bool)  # 劣勢の側が変えて、その側が勝った対局
    for i in (1, 2):
        who, keep, took = x[:, C[f"who{i}"]], x[:, C[f"keep{i}"]], x[:, C[f"took{i}"]]
        m, mine = (who != 0) & np.isfinite(keep) & np.isfinite(took), res * who
        g = [m & (keep < -BEHIND), m & (np.abs(keep) <= BEHIND), m & (keep > BEHIND)]
        d["changer"].append(dict(n=int(m.sum()), total=int((who != 0).sum()), share=[mean(k[m]) for k in g], win=[won(mine[k]) for k in g], all=won(mine[who != 0]), gain=mean((took - keep)[m])))
        turned |= g[0] & (mine > 0)
    d["turned"] = mean(turned)
    # もうルールを変えられなくなった時点での、本物のAIの判定（先手から見た -1〜1）。そこで勝負がほぼ決まっているか
    f = x[x[:, C["seen"]] > 0]
    v = f[:, C["judged"]]
    d["at_last"] = dict(share=len(f) / len(x), settled=mean(np.abs(v) > 0.8), open=mean(np.abs(v) < BEHIND), kept=mean(np.sign(v) == np.sign(f[:, C["result"]])),
                        by_mode=[mean(np.abs(v[f[:, C["final"]] == m]) > 0.8) for m in range(3)])
    return d


def drama(x):
    """逆転と接戦。勝った側の形勢がいちばん悪かったときの値で数える（引き分けは除く）"""
    w = x[x[:, C["result"]] != 0]
    return dict(games=len(x), comeback=rate(w[:, C["worst"]] <= -LOST), wobble=rate(w[:, C["worst"]] <= -BEHIND), swings=mean(x[:, C["swings"]]), tension=mean(x[:, C["tension"]]),
                open=mean(x[:, C["decided"]] / np.maximum(x[:, C["plies"]], 1)), plies=mean(x[:, C["plies"]]), draw=mean(x[:, C["result"]] == 0))


def edge(x):
    """A側の勝率: 全体、開始ルールごと、先手のとき・後手のときの開始ルールごと"""
    a, s, f = a_side(x), x[:, C["start"]], x[:, C["a_first"]] > 0
    return dict(all=rate(a), start=[rate(a[s == m]) for m in range(3)], first=[rate(a[(s == m) & f]) for m in range(3)], second=[rate(a[(s == m) & ~f]) for m in range(3)])


def special(net, cands, games, seed):
    """得意な人が報われるか。そのルールの局面だけ HI 回読む側（A）と、どこでも BASE 回読む側（B）"""
    out = dict(base=BASE, hi=HI, solo=[], versus=[[] for _ in cands], duel=[[] for _ in cands])
    for m in range(3):
        xs = play(net, [SINGLE] + cands, games, BASE, judge=False, focus=(only(m), NONE), seed=seed + m)
        solo = xs[0]
        out["solo"].append([rate(a_side(solo[solo[:, C["start"]] == k])) for k in range(3)])  # 単体のゲームで、どれだけ差がつくか
        for i, x in enumerate(xs[1:]):
            out["versus"][i].append(edge(x))
        print(f"  {MODES[m]}が得意: 単体の{MODES[m]}で {out['solo'][m][m][0]:.1%}、今のルールで {out['versus'][0][m]['all'][0]:.1%}", flush=True)
    for i, xs in enumerate(duels(net, cands, games * 2 // 3, seed + 10)):  # 得意な人どうし
        out["duel"][i] = [dict(a=a, b=b, **edge(x)) for (a, b), x in zip(PAIRS, xs)]
    return out


def show(e, base):
    """読める形で出す"""
    s, sh = e["s"], e["shape"]
    pct = lambda v: " ".join(f"{MODES[m]}{p:.0%}" for m, p in enumerate(v))
    report("、".join(e["text"]), s, e.get("q"))
    print(f"  ■ ルールの出番  決着するルール: {pct(s['finals'])}   開始ルールごと: " + " / ".join(f"{MODES[m]}開始→{pct(sh['finals'][m])}" for m in range(3)))
    print(f"    変えない {sh['changes'][0]:.0%}  1回 {sh['changes'][1]:.0%}  2回（3つ全部） {sh['changes'][2]:.0%}")
    for r in sh["routes"][:9]:
        print(f"    {'→'.join(MODES[m] for m in r['path']):<18} {r['share']:.1%}  先手 {r['first'][0]:.0%}±{r['first'][1]:.0%}  {r['plies']:.0f}手")
    f, g, l = sh["first_change"], sh["second_change"], sh["after_last"]
    print(f"  ■ ルールチェンジ  最初に変える手数 {f['at'][1]:.0f}（{f['at'][0]:.0f}〜{f['at'][2]:.0f}）  最初の機会に変える {f['soonest']:.0%}  先手が変える {f['by_first']:.0%}")
    print(f"    2つめのルールの長さ {g['after'][1]:.0f}手（{g['after'][0]:.0f}〜{g['after'][2]:.0f}）  2手以内にまた変える {g['at_once']:.0%}  最後に変えてからの手数 {l['plies'][1]:.0f}（{l['plies'][0]:.0f}〜{l['plies'][2]:.0f}）  6手以内に終局 {l['abrupt']:.0%}")
    for i, c in enumerate(sh["changer"]):
        if c["n"]:
            print(f"    {i + 1}回目に変えた側: 劣勢 {c['share'][0]:.0%}（そこから勝つ {c['win'][0][0]:.0%}）  五分 {c['share'][1]:.0%}（{c['win'][1][0]:.0%}）  優勢 {c['share'][2]:.0%}（{c['win'][2][0]:.0%}）  変えた側の勝率 {c['all'][0]:.0%}  変えて良くなった分 {c['gain']:+.2f}")
    print(f"    劣勢の側が変えて勝った対局 {sh['turned']:.0%}")
    al = sh["at_last"]
    print(f"    最後のルールに入った時点で、本物のAIの判定がほぼ決まっている {al['settled']:.0%}（" + pct(al["by_mode"]) + f"）  五分に近い {al['open']:.0%}  判定どおりに終わる {al['kept']:.0%}")
    if "drama" in e:
        print("  ■ 逆転（同じAIどうし）")
        for k, d in [("今のルール" if e["text"] == ["今のルール"] else "この案", e["drama"])] + [(k + "だけ", v["drama"]) for k, v in base.items()]:
            print(f"    {k:<8} 逆転勝ち {d['comeback'][0]:.0%}±{d['comeback'][1]:.0%}  劣勢から勝つ {d['wobble'][0]:.0%}  形勢の入れ替わり {d['swings']:.2f}回  接戦度 {d['tension']:.2f}  勝負が決まるまで {d['open']:.0%}  {d['plies']:.0f}手")
        print(f"  ■ 実力  読みが2倍の側の勝率 {e['s']['skill']:.1%}（" + " ".join(f"{k}だけ {v['skill']:.0%}" for k, v in base.items()) + "）")
    if "weak" in e:
        print(f"  ■ 強さを変えたときの先手の勝率  弱い（3回読み） {pct(e['weak'])}   " + (f"強い（256回読み） {pct(e['strong'])}" if "strong" in e else ""))
    if "special" in e:
        sp = e["special"]
        print(f"  ■ 得意な人（そのルールだけ{sp['hi'] // sp['base']}倍読む）と、まんべんなく読む人")
        for m in range(3):
            v, solo = sp["versus"][m], sp["solo"][m][m][0]
            print(f"    {MODES[m]}が得意: 単体の{MODES[m]}なら {solo:.0%} → フロンティアで {v['all'][0]:.1%}±{v['all'][1]:.1%}（腕前の {elo(v['all'][0]) / elo(solo):.0%} が通じる）  開始ルールごと {pct([p[0] for p in v['start']])}  先手で {pct([p[0] for p in v['first']])}  後手で {pct([p[0] for p in v['second']])}")
        for d in sp["duel"]:
            print(f"    {MODES[d['a']]}が得意 対 {MODES[d['b']]}が得意: {d['all'][0]:.1%}±{d['all'][1]:.1%}  開始ルールごと {pct([p[0] for p in d['start']])}")


def main(o, kw):
    seed = o.seed
    net = [fast(load(ROOT / "models" / o.run / "latest.pt")[0])]
    n = lambda k: max(6, round(k * o.scale))
    cands = [NOW] + [dict(NOW, **k) for k in kw if k]
    out = [dict(rule=r, text=describe(r)) for r in cands]
    path = ROOT / "reports" / f"fun{'-' + o.tag if o.tag else ''}.json"
    t0 = time.time()

    def save(base):
        json.dump(dict(base=base, items=out, seed=seed, scale=o.scale, minutes=(time.time() - t0) / 60), open(path, "w", encoding="utf-8"), ensure_ascii=False)

    def step(name):
        print(f"[{(time.time() - t0) / 60:5.1f}分] {name}", flush=True)

    # 単体のチェス・囲碁・リバーシ（物差し）と、同じ条件での今のルール
    step("同じAIどうし（単体と比べる）")
    xs = play(net, [SINGLE] + cands, n(400), o.sims, judge=False, seed=seed)
    ys = play(net, [SINGLE] + cands, n(300), (o.sims * 3 // 2, o.sims * 3 // 4), judge=False, seed=seed + 1)
    base = {}
    for m in range(3):
        a = stats(xs[0][xs[0][:, C["start"]] == m])
        a.update(first=a["first"][m], skill=skill(ys[0][ys[0][:, C["start"]] == m]), drama=drama(xs[0][xs[0][:, C["start"]] == m]))
        base[MODES[m]] = a
    for e, x, y in zip(out, xs[1:], ys[1:]):
        e["drama"], e["skill"] = drama(x), skill(y)
    save(base)

    step("本物のAIが最後まで指す対局")
    for e, r, x in zip(out, cands, play(net, cands, n(1000 * o.first), o.sims, pro=(5000, 8, 4), seed=seed + 2)):
        e["s"] = dict(stats(x, r), skill=e.pop("skill"))
        e["q"], e["shape"] = score(e["s"], base), shape(x, r)
    save(base)

    step("得意な人が報われるか")
    sp = special(net, cands, n(900), seed + 20)
    for i, e in enumerate(out):
        e["special"] = dict(base=sp["base"], hi=sp["hi"], solo=sp["solo"], versus=sp["versus"][i], duel=sp["duel"][i])
        e["s"]["duel"] = [d["all"] for d in sp["duel"][i]]
        e["q"] = score(e["s"], base)
    save(base)

    step("弱いAI・強いAIでの先手の勝率")
    for name, sims, games, noise in (("weak", 3, n(1000 * o.first), 999), ("strong", o.sims * 4, n(150 * o.first), 16)):
        for e, x in zip(out, play(net, cands, games, sims, noise, seed=seed + 30)):
            e[name], e[name + "_err"] = stats(x)["first"], stats(x)["err"]
        save(base)

    step("おわり")
    for e in out:
        show(e, base)


def experience(tag, width=2, threads=5):
    """同じ対局の棋譜から切り札と終盤の指標を出す。旧版の形勢判定のみの表では代用しない。"""
    from .scorecard import collect
    return collect(tag, width, threads)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("rules", nargs="*", help="今のルールから変える項目（space.py の名前）。例: hold1=30 komi=6.5。「;」で区切ると別の案")
    a.add_argument("--first", type=int, default=1, help="先手の勝率を測る対局（本物のAI・弱いAI・強いAI）の倍率")
    a.add_argument("--sims", type=int, default=64)
    a.add_argument("--scale", type=float, default=1, help="対局数の倍率（動作確認は小さく）")
    a.add_argument("--tag", default="", help="結果ファイルの名前に足す文字")
    a.add_argument("--run", default="main")
    a.add_argument("--seed", type=int, default=2026)
    a.add_argument("--show", action="store_true", help="測らずに、前の結果を出すだけ")
    a.add_argument("--arena", help="保存した対局を読み、切り札、驚き、選択肢、決着後の時間の代理値を出す")
    a.add_argument("--width",type=int,default=2)
    a.add_argument("--threads",type=int,default=5)
    o = a.parse_args()
    if o.arena:
        from .scorecard import show as show_experience
        d=experience(o.arena, o.width, o.threads)
        out=ROOT/"data"/"insight"/f"card-{Path(o.arena).name}-w{o.width}.json"
        out.write_text(json.dumps(d, ensure_ascii=False, allow_nan=False), encoding="utf8")
        show_experience(d)
        print(out)
    elif o.show:
        d = json.load(open(ROOT / "reports" / f"fun{'-' + o.tag if o.tag else ''}.json", encoding="utf-8"))
        for e in d["items"]:
            show(e, d["base"])
    else:
        torch.backends.cudnn.benchmark = True
        main(o, [parse(g.split()) for g in " ".join(o.rules).split(";")])
