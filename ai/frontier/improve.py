"""ルール改善システム。「AIの学習」と「ルール案の採点・入れ替え」を交互にくり返す。

  python -m frontier.improve --hours 3          案を探す（つづきから）
  python -m frontier.improve --final 40         残った案を40分かけて学び直し、本番の採点をする（採点の途中で落ちたら、--net models/main/final.pt を足すと採点から）
  止めるとき: ai/models/stop という空のファイルを作る
結果は ai/reports/ の archive.json と final.json
"""
import argparse, json, math, random, time

import numpy as np
import torch

from .core import RULES, ROOT, guard, rules
from .fun import shape
from .measure import OPEN, WEIGHT, a_side, baseline, duels, peek, play, rate, report, score, skill, stats
from .net import fast, load
from .show import replays
from .space import MAIN, NOW, SPACE, describe, mutate, ok, parse, training_rules
from .train import STOP, Loop, check_stop, low_priority

OUT = ROOT / "reports"
KEYS = list(RULES)
# 今のルールから変えるところが多い案ほど覚えにくいので、項目ごとに点を引く
COST = dict(komi=1, komi_to=1, kingp=1, revkomi=2, hold1=2, hold2=2, limit1=2.5, limit2=2.5, nocheck=2, cdraw=2, right1=3, right2=3, changes=3, again=3, safe=1, order=2, kpass=0.5,
            free2=1.5, kingback=1.5, crown=2)


def key(r):
    return tuple(float(r[k]) for k in KEYS)


def cost(r):
    c = sum(COST[k] for k in KEYS if r[k] != NOW[k])
    return c - 2.5 * (r["limit1"] > 0 and r["limit1"] == r["limit2"])  # 同じ手数なら、覚えることは1つ


class Archive:
    """これまでに試したルール案と採点の記録"""

    def __init__(self, path):
        self.path, self.d, self.base = path, {}, None
        if path.exists():
            x = json.load(open(path, encoding="utf-8"))
            self.base = x["base"]
            for e in x["items"]:
                e["rule"] = dict(RULES, **e["rule"])  # あとから足した項目は、足す前と同じ動きになる値にする
                self.d[key(e["rule"])] = e

    def add(self, r, x, gen, base):
        e = self.d.setdefault(key(r), dict(rule=r))
        old = e.get("rows")
        # AIは強くなっていくので、前の世代の記録は直近の1回分だけ混ぜる
        e["rows"] = x if old is None else np.concatenate([old[-len(x) :], x])
        e["gen"] = gen
        return self.rescore(e, base)

    def versus(self, r, xs, base):
        """得意な人どうしの記録（PAIRS の順）を足す。前の世代の分は、半分の重みで残す"""
        e = self.d[key(r)]
        e["duel"] = [[w / 2 + float(a_side(x).sum()), n / 2 + len(x)] for (w, n), x in zip(e.get("duel", [[0, 0]] * 3), xs)]
        return self.rescore(e, base)

    def rescore(self, e, base):
        if "rows" in e:
            e["s"] = stats(e["rows"], e["rule"])
        if e.get("duel"):
            e["s"]["duel"] = [[w / n, 0.5 / math.sqrt(n)] for w, n in e["duel"]]
        e["q"] = score(e["s"], base)
        e["rank"] = e["q"]["total"] - cost(e["rule"])
        return e

    def top(self, n, gen=0):
        return sorted((e for e in self.d.values() if e["gen"] >= gen), key=lambda e: -e["rank"])[:n]

    def save(self, base, gen):
        items = [{k: v for k, v in e.items() if k != "rows"} for e in self.top(10**6)]
        self.path.parent.mkdir(exist_ok=True)
        json.dump(dict(gen=gen, base=base, items=items), open(self.path, "w", encoding="utf-8"), ensure_ascii=False)


def seeds():
    """最初に試す案: 今のルールと、そこから1か所だけ変えた案"""
    out = [dict(NOW, **{k: x}) for k in MAIN for x in SPACE[k]]
    return list({key(r): r for r in out if ok(r)}.values())


def guess(net, cands, base):
    """対局せずに、AIの予想（先手の勝率と手数）だけで付けた仮の点"""
    out = []
    for c, p in zip(cands, peek(net, cands)):
        s = dict(first=p[:, 0].tolist(), err=[0] * 3, plies=float(p[:, 1].mean()), decided=float(p[:, 1].mean()) * 0.75, short=0, abrupt=0,
                 choices=20, tension=0.5, finals=p[:, 2:].mean(0).tolist(), by_start=[dict(finals=v.tolist()) for v in p[:, 2:]])
        q = score(s, base)
        out.append(100 * sum(WEIGHT[k] * q[k] for k in ("fair", "even", "length", "finals")) - cost(c))
    return np.array(out)


def simple(ar, net, n, base):
    """今のルールの数字を少し変えるだけの単純な案を総当たりで並べ、AIの予想が良いものを、型ごとに n 個ずつ選ぶ。
    型は、変えられる向き（今のまま、順番が固定、チェスからリバーシも不可、囲碁とリバーシのあいだが不可）と、
    その4つに出口のしくみ（2回目は向きの決まりなし、チェスに変えるときキングが置いた人の色に戻る）を足したもの
    （向きがまったく自由だと、リバーシ開始で先に囲碁へ変えた側が勝ちやすいので、ここでは並べない。propose では出る）"""
    out = []
    for o, lim, ex in ((4, 0, 0), (1, 0, 0), (5, 0, 0), (6, 0, 0), (4, 0, 1), (1, 0, 1), (5, 0, 1), (6, 0, 1)):
        pool = [dict(NOW, safe=s, hold1=h * (not lim), limit2=h * lim, komi_to=t, komi=k, order=o, free2=ex, kingback=ex, kingp=kp)
                for s in (2, 4, 6) for h in SPACE["limit2" if lim else "hold1"][lim:] for t in (0, 1) for k in SPACE["komi"][1::2] for kp in (4, 8)]
        pool = [r for r in pool if key(r) not in ar.d]
        out += [pool[i] for i in np.argsort(-guess(net, pool, base))[:n]]
    return out


def propose(ar, net, rng, n, base, gen):
    """良かった案どうしを混ぜたり少し変えたりして、新しい案を n 個作る"""
    par = ar.top(16, gen - 2)
    pool = {}
    while len(pool) < 3000:
        r = dict(rng.choice(par)["rule"])
        if rng.random() < 0.35:
            o = rng.choice(par)["rule"]
            r = {k: r[k] if rng.random() < 0.5 else o[k] for k in KEYS}
        r = mutate(r, rng, rng.choice([0.1, 0.2, 0.35]), MAIN if rng.random() < 0.8 else None)
        if r["changes"] and ok(r) and key(r) not in ar.d:
            pool[key(r)] = r
    pool = list(pool.values())
    g = guess(net, pool, base)
    best = [pool[i] for i in np.argsort(-g)[: n * 3]]
    return rng.sample(best, n - n // 5) + rng.sample(pool, n // 5)


def learn(lp, pop, minutes, lr, rng):
    """いまの候補のルールをAIに練習させる（抜け道を見つけられるようにする）"""
    t = time.time()
    while time.time() - t < minutes * 60 and not STOP.exists():
        js = []
        for i in range(6144):
            u = rng.random()
            k, r = training_rules(rng) if u < 0.25 else (3, rules(**rng.choice(pop)))
            js.append((r, k, i % 3, i // 3 % 2))
        _, l = lp.cycle(js, lr)
    lp.busy.clear()  # 採点のあいだは手本づくりを休む
    return l


def search(o):
    seed = int(time.time())
    rng = random.Random(seed)
    lp = Loop(o.run, seed)
    ar = Archive(OUT / f"archive{o.tag}.json")
    n = lambda k: max(4, round(k * o.scale))
    gen = max([e["gen"] for e in ar.d.values()], default=0)
    t0 = time.time()
    base = ar.base or baseline([lp.f], n(400), o.sims, (2 * o.sims, o.sims))
    for e in ar.d.values():  # 採点方法を変えたときのために、前の記録も採点し直す
        ar.rescore(e, base)
    old = []
    if o.old and not ar.d:  # 前の探索（別の記録）で良かった案を、いまの採点で並べ直して、最初の世代に混ぜる
        old = Archive(OUT / o.old)
        old = [e["rule"] for e in sorted(old.d.values(), key=lambda e: cost(e["rule"]) - score(e["s"], base)["total"])[:24]]
    while (time.time() - t0) / 3600 < o.hours and not STOP.exists():
        gen += 1
        pop = [r for r in seeds() + old if key(r) not in ar.d]
        if gen > 1:
            pop += [NOW] + [e["rule"] for e in ar.top(10, gen - 1)] + simple(ar, lp.f, 3, base) + propose(ar, lp.f, rng, 16, base, gen)
        pop = list({key(r): dict(r) for r in pop}.values())
        l = learn(lp, pop, o.learn, o.lr, rng) if o.learn else None
        # まず全員を少しだけ、次に良さそうな案だけを詳しく採点する
        for r, x in zip(pop, play([lp.f], pop, n(60), o.sims, seed=seed + gen, opening=OPEN)):
            ar.add(r, x, gen, base)
        best = ar.top(12, gen)
        for e, x in zip(best, play([lp.f], [e["rule"] for e in best], n(240), o.sims, seed=seed + gen + 5000, opening=OPEN)):
            ar.add(e["rule"], x, gen, base)
        # 上位の案と今のルールは、得意な人どうしも戦わせる
        best = list({key(r): r for r in [NOW] + [e["rule"] for e in ar.top(10, gen)]}.values())
        for r, xs in zip(best, duels([lp.f], best, n(60), seed + gen + 9000, opening=OPEN)):
            ar.versus(r, xs, base)
        ar.save(base, gen)
        lp.save(f"search{o.tag}-{gen}")  # 世代ごとのAIを残す（決勝のあと、いくつものAIで確かめるのに使う）
        v = ar.d[key(NOW)]
        lp.note(gen=gen, tried=len(ar.d), speed=lp.speed, samples=lp.late, lessons=lp.lessons, loss=l and [round(q, 3) for q in l], now=round(v["q"]["total"], 1), first=[round(p, 2) for p in v["s"]["first"]],
                best=[round(e["rank"], 1) for e in ar.top(3, gen)])
        for e in ar.top(4, gen):
            report("、".join(describe(e["rule"])), e["s"], e["q"])
    lp.close()


def pick(ar, n=5):
    """決勝に残す案: 点の高い順に n 個。得意な人どうしも測ってある案から選び、変えられる向きが同じ案は2つまで、似た案ばかりにはしない"""
    out, g = [], max(e["gen"] for e in ar.d.values())
    for e in ar.top(10**6, g - 2):
        r = e["rule"]
        if len(out) < n and e.get("duel") and r != NOW and sum(q["order"] == r["order"] for q in out) < 2 and all(sum(r[k] != q[k] for k in KEYS) >= 2 for q in out):
            out.append(r)
    return out


def final(o):
    seed = int(time.time())
    rng = random.Random(seed)
    ar = Archive(OUT / f"archive{o.tag}.json")
    n = lambda k: max(4, round(k * o.scale))
    m = lambda k: max(2, round(k * o.sims / 24))
    # 型ごとに、数字だけ違う案を並べて渡せる。予選で型ごとに1つ選ぶ
    groups = [[dict(NOW, **parse(r.split())) for r in g.split(",")] for g in o.rules.split(";")] if o.rules else [[r] for r in pick(ar)]
    pop = [NOW] + sum(groups, [])
    for r in pop:
        print("決勝:", "、".join(describe(r)), flush=True)
    if o.net:  # 学び直しは済んでいるので、採点だけ
        net = [fast(load(o.net)[0])]
    else:
        lp = Loop(o.run, seed)
        learn(lp, pop, o.final, o.lr / 2, rng)
        lp.save(f"final{o.tag}")  # 決勝ごとに残す（final3.pt など）
        lp.close()
        net = [lp.f]
    check_stop()
    base = baseline(net, n(300), m(64), (m(96), m(48)))
    if any(len(g) > 1 for g in groups):
        rs = sum(groups, [])
        rank = {}
        for r, x, xs in zip(rs, play(net, rs, n(450), m(32), seed=seed, opening=OPEN), duels(net, rs, n(200), seed + 50, opening=OPEN)):
            s = stats(x, r)
            s["duel"] = [rate(a_side(y)) for y in xs]
            q = score(s, base)
            rank[key(r)] = q["total"] - cost(r)
            report("予選 " + "、".join(describe(r)), s, q)
        groups = [[max(g, key=lambda r: rank[key(r)])] for g in groups]
    pop = [NOW] + sum(groups, [])
    check_stop()

    def save():
        json.dump(dict(base=base, items=out), open(OUT / f"final{o.tag}.json", "w", encoding="utf-8"), ensure_ascii=False)
        check_stop()

    # 本番: ルールが変わらなくなったあとは、本物のAIどうしが最後まで指す
    out = [dict(rule=r, text=describe(r), s=stats(x, r), shape=shape(x, r)) for r, x in zip(pop, play(net, pop, n(1000), m(64), pro=(5000, 8, 4), opening=OPEN))]
    for e, x in zip(out, play(net, pop, n(300), (m(96), m(48)), judge=False, opening=OPEN)):
        e["s"]["skill"] = skill(x)
    for e, xs in zip(out, duels(net, pop, n(400), seed, opening=OPEN)):
        e["s"]["duel"] = [rate(a_side(x)) for x in xs]
        e["q"] = score(e["s"], base)
        report("、".join(e["text"]), e["s"], e["q"])
    save()
    for name, sims, games in (("weak", 3, n(1000)), ("strong", m(256), n(150))):
        for e, x in zip(out, play(net, pop, games, sims, 999 if name == "weak" else 16, seed=seed, opening=OPEN)):
            e[name] = stats(x)["first"]
            print(name, "、".join(e["text"]), [round(p, 2) for p in e[name]], flush=True)
        save()
    for e, r in zip(out, pop):
        e["replays"] = replays(net[0], rules(**r), m(128), n(24))
        save()
    print("決勝おわり", flush=True)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--hours", type=float, default=3)
    a.add_argument("--learn", type=float, default=8, help="1世代ごとの学習（分）")
    a.add_argument("--final", type=float, default=0, help="決勝の前の学習（分）。指定すると決勝だけ行う")
    a.add_argument("--rules", default="", help="決勝に出す案（今のルールは必ず出る）。「safe=6, safe=8; hold1=30」のように、数字だけ違う案はカンマ、別の型は ; で区切る")
    a.add_argument("--net", default="", help="決勝の学び直しを飛ばし、保存してあるこのAI（.pt）で採点だけする。採点の途中で落ちたときの続きに使う")
    a.add_argument("--sims", type=int, default=24)
    a.add_argument("--scale", type=float, default=1, help="対局数の倍率（動作確認は小さく）")
    a.add_argument("--tag", default="", help="結果ファイルの名前に足す文字")
    a.add_argument("--old", default="", help="新しく探し始めるとき、前の探索の記録（例: archive.json）で良かった案を最初に混ぜる")
    a.add_argument("--run", default="main")
    a.add_argument("--lr", type=float, default=2.5e-4)
    o = a.parse_args()
    low_priority()
    torch.backends.cudnn.benchmark = True
    STOP.unlink(missing_ok=True)
    guard(final if o.final else search, o)
