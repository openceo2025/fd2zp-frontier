"""有望な案のまわりの数字を、まとめて細かく調べる。
数字の組を少しずつ変えた案をたくさん作り、違うAIどうしで戦わせて、どの数字が何に効くかを見積もる。
案を1つずつ比べるより、少ない対局で、目標にいちばん近い組を選べる（どの対局も、全部の数字の見積もりに使えるため）。

  python -m frontier.tune "komi=1.5 hold1=0 limit2=30 order=1" --vary "komi=0.5,1.5,2.5 limit2=24,30,40 safe=4,6,8" --nets a.pt b.pt c.pt --n 40
  python -m frontier.tune --show tune.json          前に測った結果をもう一度出す
結果は ai/reports/tune{tag}.json。止めるとき: ai/models/stop という空のファイルを作る
"""
import argparse, itertools, json, random

import numpy as np
import torch

from .core import MODES, ROOT, RULES, guard
from .balance import GAP
from .measure import DUEL, FINALS, OPEN, PAIRS, a_side, duels, play, rate, stats
from .net import fast, load
from .space import NOW, describe, ok, parse
from .train import check_stop, low_priority

OUT = ROOT / "reports"
FIRST = (0.47, 0.53)  # 目標: 先手の勝率（どのルールから始めても）
# 見積もる数字の名前。先手の勝率、決着するルール、得意な人どうし、そのほか
NAMES = [f"先手（{m}開始）" for m in MODES] + [f"決着（{m}）" for m in MODES] + [f"{MODES[a]}対{MODES[b]}" for a, b in PAIRS] + ["先に変えた側", "変わらない対局", "手数"]
LOW = np.array([FIRST[0]] * 3 + [FINALS] * 3 + [0.5 - DUEL] * 3)
HIGH = np.array([FIRST[1]] * 3 + [1] * 3 + [0.5 + DUEL] * 3)


def text(r):
    return " ".join(f"{k}={r[k]:g}" for k in RULES if r.get(k,RULES[k]) != NOW[k])


def design(base, vary, n, rng):
    """試す案を n 個選ぶ。どの数字も、それぞれの値がほぼ同じ回数ずつ出るようにする。元の案は必ず入れる"""
    out, seen = [base], {text(base)}
    for _ in range(1000):
        if len(out) >= n:
            break
        cols = {k: rng.sample(v * (n // len(v) + 1), n) for k, v in vary.items()}
        for i in range(n):
            r = dict(base, **{k: c[i] for k, c in cols.items()})
            if ok(r) and text(r) not in seen and len(out) < n:
                seen.add(text(r))
                out.append(r)
    return out


def row(r, base, vary, m):
    """見積もりの式に入れる値（元の案との差）。コミは、開始ルール m の先手から見た損得に直す（チェスは白、囲碁とリバーシは黒が先手）"""
    side = lambda q: -q["komi"] if q["komi_to"] or m else q["komi"]
    x = [1.0]
    for k, v in vary.items():
        if k == "komi_to":
            continue
        a, b = (side(r), side(base)) if k == "komi" else (r[k], base[k])
        s = (max(v) - min(v)) or 1
        x.append((a - b) / s)
        if len(v) > 2 and k != "komi":  # 3つ以上の値を試した数字は、曲がり具合も見る
            x.append(((a - b) / s) ** 2)
    if "limit2" in vary and len({int(v) % 2 for v in vary["limit2"]}) > 1:  # 期限の手が、先手の番か後手の番か
        x.append(float(r["limit2"] % 2) - float(base["limit2"] % 2))
    return x


def terms(vary):
    out = ["元の案"]
    for k, v in vary.items():
        if k != "komi_to":
            out += [k] + ([k + "の2乗"] if len(v) > 2 and k != "komi" else [])
    return out + (["期限が奇数"] if "limit2" in vary and len({int(v) % 2 for v in vary["limit2"]}) > 1 else [])


def fit(X, y, err, hold=0.04):
    """それぞれの数字の効き目と、その確かさ。hold は「数字を端から端まで動かしても、このくらいしか変わらないはず」という弱いしばり"""
    w = 1 / np.maximum(err, 1e-3)
    A, P = X * w[:, None], np.diag([0.0] + [1 / hold**2] * (X.shape[1] - 1))
    C = np.linalg.inv(A.T @ A + P)
    b = C @ (A.T @ (y * w))
    left = ((X @ b - y) * w) ** 2  # 見積もりで説明できないずれが大きければ、その分だけ不確かさを広げる
    return b, C * max(1.0, float(left.sum() / max(1, len(y) - X.shape[1] / 2)))


def numbers(s):
    """1つの案の記録を、NAMES の順の数字と誤差にする"""
    n = s["games"]
    p = lambda v: (v, max(0.004, np.sqrt(max(v * (1 - v), 0.01) / n)))
    one = 1 - (s["phases"] - 1 - s["all3"])  # ルールが一度も変わらなかった割合（使うルールの数の平均と、3つとも使った割合から）
    return np.array(list(zip(s["first"], s["err"])) + [p(v) for v in s["finals"]] + [tuple(d) for d in s["duel"]] + [p(s["changer"]), p(one), (s["plies"], 25 / np.sqrt(n))])


def solve(d, top=10):
    """効き目を見積もって、試していない組も含めて、目標からのはみ出しがいちばん小さい組を選ぶ"""
    base, vary = d["base"], d["vary"]
    Y = np.array([numbers(e["s"]) for e in d["items"]])
    pool = [dict(base, **dict(zip(vary, v))) for v in itertools.product(*vary.values())]
    pool = list({text(r): r for r in pool if ok(r)}.values())
    mu, sd, eff = [], [], []
    for j in range(len(NAMES)):
        X = lambda rs: np.array([row(r, base, vary, j if j < 3 else 1) for r in rs])
        b, C = fit(X([e["rule"] for e in d["items"]]), Y[:, j, 0], Y[:, j, 1], 6.0 if NAMES[j] == "手数" else 0.04)
        Q = X(pool)
        mu.append(Q @ b)
        sd.append(np.sqrt(np.einsum("ij,jk,ik->i", Q, C, Q)))
        eff.append((b, np.sqrt(np.diag(C))))
    mu, sd = np.array(mu).T, np.array(sd).T
    # はみ出しの2乗の見込み（見積もりの不確かさも込み）。ルールが変わらない対局が今のルール（35%くらい）より多い組と、手数が長すぎる組も避ける
    z = np.random.default_rng(1).standard_normal((64, 1, 9))
    v = mu[None, :, :9] + z * sd[None, :, :9]
    out = (np.maximum(0, LOW - v) ** 2 + np.maximum(0, v - HIGH) ** 2).mean(0)
    loss = out.sum(1) + np.maximum(0, mu[:, 10] - 0.35) ** 2 + np.maximum(0, (mu[:, 11] - 90) / 100) ** 2
    loss += np.mean(np.maximum(0, np.ptp(v[:,:,:3],axis=2)-GAP)**2,axis=0)
    order = np.argsort(loss)
    at = {text(r): i for i, r in enumerate(pool)}
    best = [dict(rule=pool[i], text=text(pool[i]), loss=float(1e4 * loss[i]), mu=mu[i].tolist(), sd=sd[i].tolist()) for i in order[:top]]
    return best, eff, dict(rule=base, text=text(base), loss=float(1e4 * loss[at[text(base)]]), mu=mu[at[text(base)]].tolist(), sd=sd[at[text(base)]].tolist())


def show(d, top=10):
    best, eff, own = solve(d, top)
    print("\n数字の効き目（ポイント。数字を、試した範囲の端から端まで動かしたときの変化 ± 誤差）")
    t = terms(d["vary"])
    for n, (b, e) in zip(NAMES, eff):
        k = 1 if n == "手数" else 100
        print(f"  {n}: " + "  ".join(f"{x} {v * k:+.1f}±{s * k:.1f}" for x, v, s in zip(t, b, e)))
    fmt = lambda e: (f"はみ出し {e['loss']:.1f}  先手 " + "/".join(f"{v:.1%}" for v in e["mu"][:3]) + "  決着 " + "/".join(f"{v:.0%}" for v in e["mu"][3:6]) + "  得意 " + "/".join(f"{v:.1%}" for v in e["mu"][6:9])
                     + f"  先に変えた側 {e['mu'][9]:.0%}  変わらない {e['mu'][10]:.0%}  手数 {e['mu'][11]:.0f}")
    print("\n元の案: " + own["text"] + "\n   " + fmt(own))
    print(f"\n目標にいちばん近い見込みの組（{len(d['items'])}案の記録から。はみ出しが小さいほど良い。見積もりなので、決勝で確かめる）")
    for e in best:
        print("■", e["text"], "\n   " + fmt(e), flush=True)
    return best


def main(o):
    if o.show:
        return show(json.load(open(OUT / o.show, encoding="utf-8")), o.top)
    low_priority()
    rng = random.Random(o.seed)
    base = dict(NOW, **parse(o.base.split()))
    vary = {k: [float(x) for x in v.split(",")] for k, v in (a.split("=") for a in o.vary.split())}
    assert ok(base) and all(k in RULES for k in vary), "知らない項目、または成り立たない案"
    pop = design(base, vary, o.n, rng)
    nets = [fast(load(p)[0]) for p in o.nets]
    pairs = [(i, j) for i in range(len(nets)) for j in range(i + 1, len(nets))] or [(0, 0)]
    print(f"{len(pop)}案  AIの組 {len(pairs)}  1案・1開始ルールあたり {o.games * len(pairs)}局", flush=True)
    rows = [[] for _ in pop]
    for k, (i, j) in enumerate(pairs):
        check_stop()
        xs = play([nets[i]] if i == j else [nets[i], nets[j]], pop, o.games, o.sims, sides=(0, int(i != j)), opening=OPEN, seed=o.seed + k)
        for a, x in zip(rows, xs):
            a.append(x)
        print(f"  AI {i} 対 {j}: 先手の勝率の平均 " + " / ".join(f"{np.mean([stats(x)['first'][m] for x in xs]):.1%}" for m in range(3)), flush=True)
    d = dict(base=base, vary=vary, nets=[str(p) for p in o.nets], games=o.games, sims=o.sims, items=[])
    ds = [[] for _ in pop]
    for k in range(-(-len(nets) // 2)):  # 得意な人どうしは、新しいAIから順に、半分のAIで測る
        check_stop()
        for a, xs in zip(ds, duels([nets[-1 - k]], pop, o.duels, o.seed + 77 + 9 * k, opening=OPEN)):
            a.append(xs)
    for r, x, a in zip(pop, rows, ds):
        s = stats(np.concatenate(x), r)
        s["duel"] = [rate(np.concatenate([a_side(xs[i]) for xs in a])) for i in range(3)]
        d["items"].append(dict(rule=r, text=describe(r), s=s))
    json.dump(d, open(OUT / f"tune{o.tag}.json", "w", encoding="utf-8"), ensure_ascii=False)
    for e in d["items"]:
        s = e["s"]
        print(f"  {text(e['rule'])} | 先手 " + "/".join(f"{v:.0%}" for v in s["first"]) + " 決着 " + "/".join(f"{v:.0%}" for v in s["finals"]) + " 得意 " + "/".join(f"{v[0]:.0%}" for v in s["duel"]) + f" 手数 {s['plies']:.0f}")
    show(d, o.top)
    print("おわり", flush=True)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("base", nargs="?", default="", help="元の案（今のルールから変える項目）")
    a.add_argument("--vary", default="", help="動かす数字と、試す値。例: komi=0.5,1.5,2.5 limit2=24,30,40")
    a.add_argument("--nets", nargs="*", default=[], help="使うAI（.pt の並び。新しいものを最後に）。2つ以上なら、違うAIどうしの総当たり")
    a.add_argument("--n", type=int, default=40, help="試す案の数")
    a.add_argument("--games", type=int, default=40, help="AIの組1つ・案1つ・開始ルール1つあたりの局数")
    a.add_argument("--duels", type=int, default=50, help="得意な人どうしの、AI1つ・案1つ・組1つ・開始ルール1つあたりの局数")
    a.add_argument("--sims", type=int, default=48)
    a.add_argument("--seed", type=int, default=5)
    a.add_argument("--top", type=int, default=10)
    a.add_argument("--tag", default="")
    a.add_argument("--show", default="", help="測らずに、前の結果のファイルから見積もりだけ出す")
    o = a.parse_args()
    torch.backends.cudnn.benchmark = True
    guard(main, o)
