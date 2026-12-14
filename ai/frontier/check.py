"""案を最後にしっかり確かめる。目標（2026-12-07 にユーザーが決めた数字）に入っているかを、いくつものAIと、強さ3通りで、局数を増やして測る。
AIが1つだと、そのAIの得意な進行ひとつで数字が決まるので、同じAIどうしと、違うAIどうしの総当たりを合わせて平均する。

  python -m frontier.check "komi=1.5 order=1; safe=6" --nets a.pt b.pt c.pt d.pt --tag 4
  python -m frontier.check --show --tag 4          測らずに、前の結果を出すだけ
  python -m frontier.check "…" --learn 45 --tag 4  先に45分、その案をAIに練習させて、check4.pt として残す（抜け道を覚えていないAIで測ると、五分に見えてしまうため）
  python -m frontier.check --pick check4.json --top 2   前の結果から、目標に近い順に2つ選んで、案の文字だけを出す
対局の記録は ai/data/check{tag}/ に、組ごとに残す。途中で落ちても、同じ命令をもう一度動かせば、終わった組は飛ばして続きから測る。
結果は ai/reports/check{tag}.json。止めるとき: ai/models/stop という空のファイルを作る
"""
import argparse, json, math, random, time, zlib

import numpy as np
import torch

from .core import MODES, ROOT, RULES, guard
from .balance import GAP, point
from .fun import shape
from .measure import C, DUEL, FINALS, OPEN, PAIRS, a_side, duels, play, rate, stats
from .net import fast, load
from .space import NOW, describe, ok, parse
from .train import STOP, check_stop, low_priority

OUT = ROOT / "reports"
PRO = (5000, 8, 4)  # もうルールが変わらなくなったあと、本物のAIが1手に考える量（決勝と同じ）
FIRST = 0.03        # 目標: 先手の勝率が47〜53%（どのルールから始めても）
# 強さ3通り: 名前、1手に読む回数、でたらめさを残す手数、本物のAIが最後まで指すか、局数の割合
LEVELS = (("normal", 64, 16, PRO, 1.0), ("weak", 3, 999, None, 1.0), ("strong", 256, 16, None, 0.15))
NAMES = dict(normal="ふつう", weak="弱い（3回読み）", strong="強い（256回読み）")


def wins(xs):
    """先手の勝率（開始ルールごと）。誤差は、局の偶然と、AIの組によるずれの、大きいほう。xs は組ごとの記録"""
    out = []
    for m in range(3):
        v = [x[x[:, C["start"]] == m][:, C["judged"]] / 2 + 0.5 for x in xs]
        p, e = rate(np.concatenate(v))
        q = np.array([a.mean() for a in v])
        out.append([p, max(e, float(q.std(ddof=1) / np.sqrt(len(q))) if len(q) > 1 else 0), float(q.min()), float(q.max())])
    return out


def mark(p, e, lo, hi):
    """目標に入っているか。外れていても、誤差の2倍の中なら「？」"""
    return "○" if lo <= p <= hi else "？" if lo - 2 * e <= p <= hi + 2 * e else "×"


def off(p, e, lo, hi):
    """目標からのはみ出しの2乗の見込み（誤差 e も込み）"""
    e, out = max(e, 1e-4), 0
    for d in (lo - p, p - hi):
        t = d / e
        out += (e * e + d * d) * (1 + math.erf(t / 2**0.5)) / 2 + d * e * math.exp(-t * t / 2) / (2 * math.pi) ** 0.5
    return out


def rank(e):
    """小さいほど目標に近い。ポイントの2乗で数え、今のルールから変えるところが1つ増えるごとに 0.5 を足す（同じくらいなら、覚えることの少ない案を選ぶ）"""
    s, n = e["s"], e["s"]["games"]
    v = sum(off(p, q, 0.5 - FIRST, 0.5 + FIRST) for p, q, *_ in e["first"]["normal"])
    for i,(p,q,*_) in enumerate(e["first"]["normal"]):
        for p2,q2,*_ in e["first"]["normal"][:i]:
            v += off(p-p2, math.hypot(q,q2), -GAP, GAP)
    v += sum(off(p, (p * (1 - p) / n) ** 0.5, FINALS, 9) for p in s["finals"]) + sum(off(p, q, 0.5 - DUEL, 0.5 + DUEL) for p, q in s.get("duel", []))
    return 1e4 * v + 0.5 * len(e["text"])


def short(r):
    """案を、命令に渡せる短い文字にする"""
    return " ".join(f"{k}={r[k]:g}" for k in RULES if r.get(k,RULES[k]) != NOW[k])


def show(d):
    for e in sorted(d["items"], key=lambda e: (e["rule"] != NOW, rank(e))):
        s, sh = e["s"], e["shape"]
        print("■", "、".join(e["text"]), f"\n  {short(e['rule'])}  目標からの遠さ {rank(e):.1f}")
        for k, v in e["first"].items():
            bal=point([row[0] for row in v])
            print(f"  {NAMES[k]}の開始間の得点率差 {100*bal['gap']:.2f}ポイント {'○' if bal['gap_ok'] else '×'}（点推定、上限3）")
            print(f"  先手の勝率 {NAMES[k]}: " + "  ".join(f"{MODES[m]}開始 {p:.1%}±{q:.1%}{mark(p, q, 0.5 - FIRST, 0.5 + FIRST)}（{a:.0%}〜{b:.0%}）" for m, (p, q, a, b) in enumerate(v)))
        n = s["games"]
        print("  決着するルール: " + "  ".join(f"{MODES[m]} {p:.1%}{mark(p, (p * (1 - p) / n) ** 0.5, FINALS, 1)}" for m, p in enumerate(s["finals"]))
              + "   開始ごと " + " / ".join("・".join(f"{p:.0%}" for p in b["finals"]) for b in s["by_start"]))
        if s.get("duel"):
            print("  得意な人どうし: " + "  ".join(f"{MODES[a]}対{MODES[b]} {p:.1%}±{q:.1%}{mark(p, q, 0.5 - DUEL, 0.5 + DUEL)}" for (a, b), (p, q) in zip(PAIRS, s["duel"])))
        f, g, l = sh["first_change"], sh["second_change"], sh["after_last"]
        print(f"  手数 {s['plies']:.0f}（開始ごと {' / '.join(format(b['plies'], '.0f') for b in s['by_start'])}）  引き分け {s['draw']:.1%}  先に変えた側 {s['changer']:.1%}  変える回数 0回{sh['changes'][0]:.0%}・1回{sh['changes'][1]:.0%}・2回{sh['changes'][2]:.0%}")
        print(f"  最初に変える手 {f['at'][1]:.0f}（{f['at'][0]:.0f}〜{f['at'][2]:.0f}）  最初の機会に変える {f['soonest']:.0%}  2つめの長さ {g['after'][1]:.0f}（{g['after'][0]:.0f}〜{g['after'][2]:.0f}）  変えたあとの長さ {l['plies'][1]:.0f}（{l['plies'][0]:.0f}〜{l['plies'][2]:.0f}）  6手以内に終わる {l['abrupt']:.0%}"
              f"  最後のルールに入った時点でほぼ決まっている {sh['at_last']['settled']:.0%}", flush=True)


def practice(o, pop):
    """確かめる案を、先にAIに練習させる。できたAIは models/main/check{tag}.pt"""
    from .improve import learn
    from .train import Loop
    seed = int(time.time())
    lp = Loop("main", seed)
    learn(lp, pop, o.learn, 1.25e-4, random.Random(seed))
    if not STOP.exists():  # 途中で止めたときは、練習した分だけを latest.pt に残す
        lp.save(f"check{o.tag}")
    lp.close()
    check_stop()
    print("おわり", flush=True)


def main(o):
    path = OUT / f"check{o.tag}.json"
    if o.show:
        return show(json.load(open(path, encoding="utf-8")))
    if o.pick:
        v = [e for e in json.load(open(OUT / o.pick, encoding="utf-8"))["items"] if e["rule"] != NOW]
        return print("; ".join(short(e["rule"]) for e in sorted(v, key=rank)[: o.top]))
    low_priority()
    pop = [NOW] * (not o.skip_now) + [dict(NOW, **parse(s.split())) for s in o.rules.split(";") if s.strip()]
    assert all(ok(r) for r in pop), "成り立たない案があります"
    if o.learn:
        return practice(o, pop)
    nets = [fast(load(p)[0]) for p in o.nets]
    pairs = [(i, j) for i in range(len(nets)) for j in range(i, len(nets))]
    box = ROOT / "data" / f"check{o.tag}"
    box.mkdir(parents=True, exist_ok=True)
    plan = dict(rules=pop, nets=o.nets, games=o.games, duels=o.duels, scale=o.sims)
    base = zlib.crc32(o.tag.encode()) % 100000 * 100  # 乱数の種。別の名前（tag）で測れば、別の対局になる
    if (box / "plan.json").exists():
        assert json.load(open(box / "plan.json", encoding="utf-8")) == plan, f"{box} には、別の条件の記録があります。--tag を変えてください"
    else:
        json.dump(plan, open(box / "plan.json", "w", encoding="utf-8"), ensure_ascii=False)
    t0 = time.time()

    def step(name, f):
        """f の記録（案ごとの表の並び）を残す。前に測ってあれば、それを読むだけ"""
        p = box / f"{name}.npz"
        if not p.exists():
            check_stop()
            t = time.time()
            xs = f()
            np.savez_compressed(box / "half.npz", *xs)
            (box / "half.npz").replace(p)
            print(f"[{(time.time() - t0) / 60:5.1f}分] {name}（{(time.time() - t) / 60:.1f}分）", flush=True)
        z = np.load(p)
        return [z[f"arr_{i}"] for i in range(len(z.files))]

    items = [dict(rule=r, text=describe(r), first={}) for r in pop]

    def save():
        json.dump(dict(nets=o.nets, games=o.games, duels=o.duels, items=items), open(path, "w", encoding="utf-8"), ensure_ascii=False)

    for q, (name, sims, noise, pro, part) in enumerate(LEVELS):
        if name not in o.levels.split(","):
            continue
        n = max(2, round(o.games * part / len(pairs)))
        rows = [step(f"{name}-{i}-{j}", lambda: play([nets[i]] if i == j else [nets[i], nets[j]], pop, n, max(2, round(sims * o.sims)), noise, pro=pro, sides=(0, int(i != j)), opening=OPEN, seed=base + 1000 * (q + 1) + 10 * i + j)) for i, j in pairs]
        for e, xs in zip(items, zip(*rows)):
            e["first"][name] = wins(xs)
            if name == "normal":
                x = np.concatenate(xs)
                e["s"], e["shape"] = stats(x, e["rule"]), shape(x, e["rule"])
        if name == "normal":  # いちばん大事な数字から順に出す
            n = max(2, round(o.duels / len(nets) / 3))
            got = [step(f"duel-{i}", lambda: sum(duels([nets[i]], pop, n, base + 5000 + 100 * i, opening=OPEN), [])) for i in range(len(nets))]
            for k, e in enumerate(items):
                e["s"]["duel"] = []
                for a in range(3):
                    v = [a_side(g[3 * k + a]) for g in got]
                    p, err = rate(np.concatenate(v))
                    e["s"]["duel"].append([p, max(err, float(np.std([u.mean() for u in v], ddof=1) / np.sqrt(len(v))) if len(v) > 1 else 0)])
        save()
        show(dict(items=items))
    print("おわり", flush=True)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("rules", nargs="?", default="", help="確かめる案（今のルールも入る）。; で区切る")
    a.add_argument("--skip-now", action="store_true", help="今のルールは測らない")
    a.add_argument("--levels", default="normal,weak,strong", help="測る強さ。normal は必ず入れる")
    a.add_argument("--learn", type=float, default=0, help="測らずに、確かめる案をAIに練習させる（分）")
    a.add_argument("--pick", default="", help="前の結果のファイル（例: check4.json）から、目標に近い案を選んで出す")
    a.add_argument("--top", type=int, default=2, help="--pick で選ぶ数")
    a.add_argument("--nets", nargs="*", default=[], help="使うAI（.pt の並び）")
    a.add_argument("--games", type=int, default=4000, help="1つの案・1つの開始ルールあたりの局数（全部の組の合計）。ふだんの決勝は1000局なので、4000で4倍")
    a.add_argument("--duels", type=int, default=1600, help="得意な人どうしの、1つの案・1つの組み合わせあたりの局数（全部のAIと開始ルールの合計）")
    a.add_argument("--sims", type=float, default=1, help="読む回数の倍率（動作確認は小さく）")
    a.add_argument("--tag", default="")
    a.add_argument("--show", action="store_true", help="測らずに、前の結果を出すだけ")
    o = a.parse_args()
    torch.backends.cudnn.benchmark = True
    guard(main, o)
