"""AIが落ち着いたかを確かめる。同じルール案を、練習をはさんで何回も測り、数字が動かなくなるかを見る。
AIの練習が足りないと、同じルールでも測るたびに先手の勝率が大きく動く（2026-12-07、今のルールのリバーシ開始で 35%→64%）。
数字が動いているあいだは、どの案が五分かを決められない。

  python -m frontier.settle "komi=1.5 komi_to=1 hold2=20 nocheck=1 safe=8; order=5" --rounds 4 --learn 20 --tag 2
  止めるとき: ai/models/stop という空のファイルを作る
結果は ai/reports/settle{tag}.json、その回のAIは ai/models/main/settle{tag}-{回}.pt
"""
import argparse, json, random, time

import numpy as np
import torch

from .core import ROOT, guard
from .measure import C, play, rate, stats
from .net import fast, load
from .space import NOW, describe, parse
from .train import check_stop, low_priority

OUT = ROOT / "reports"
PRO = (5000, 8, 4)  # もうルールが変わらなくなったあと、本物のAIが1手に考える量（決勝と同じ）
KEEP = ("first", "err", "draw", "plies", "finals", "by_start", "changer", "abrupt", "soonest", "phases", "again")
MODES = "チェス 囲碁 リバーシ".split()


def a_won(x):
    """A側の勝ち負け（本物のAIが最後まで指した結果で。勝ち1、引き分け0.5、負け0）"""
    return np.where(x[:, C["a_first"]] > 0, x[:, C["judged"]], -x[:, C["judged"]]) / 2 + 0.5


def measure(nets, pop, k, games, versus, seed):
    """nets の最後が今のAI。pop の各ルールを測り、前の回のAI・最初のAIと直接戦わせる（pop の先頭2つのルールで）"""
    net, e = nets[-1], dict(round=k, items=[])
    for r, x in zip(pop, play([net], pop, games, 64, pro=PRO, seed=seed + k)):
        s = stats(x, r)
        e["items"].append({q: s[q] for q in KEEP})
        print(f"  {'、'.join(describe(r))[:60]}\n     先手の勝率 " + " ".join(f"{MODES[m]}開始 {s['first'][m]:.1%}±{s['err'][m]:.1%}" for m in range(3))
              + f"  引き分け {s['draw']:.0%}  決着 " + " ".join(f"{MODES[m]}{p:.0%}" for m, p in enumerate(s["finals"])) + f"  最初に変えた側 {s['changer']:.0%}", flush=True)
    # 5割に近づけば、AIはもう強くなっていない
    for name, old in (("prev", nets[-2:-1]), ("first", nets[:1] if len(nets) > 2 else [])):
        if old:
            e[name] = [rate(a_won(x)) for x in play([net, old[0]], pop[:2], versus, 64, pro=PRO, sides=(0, 1), seed=seed + 100 + k)]
            print(f"  {'前の回' if name == 'prev' else '最初'}のAIとの勝率: " + "  ".join(f"{p:.1%}±{d:.1%}" for p, d in e[name]), flush=True)
    return e


def again(o):
    """保存してあるAIで測り直す。AIが1つだと、そのAIの得意な進行ひとつで数字が決まってしまうので、
    AIをいくつも使い、序盤もばらけさせて、数字がAIによらず同じになるかを見る"""
    low_priority()
    if o.final:  # 決勝の結果のファイルから、残った案を読む
        items = json.load(open(OUT / o.final, encoding="utf-8"))["items"]
        extra = [dict(NOW, **e["rule"]) for e in items if dict(NOW, **e["rule"]) != NOW]
    else:
        extra = [dict(NOW, **parse(s.split())) for s in o.rules.split(";") if s.strip()]
    pop = [NOW] + extra
    nets = [fast(load(p)[0]) for p in o.nets]
    k = len(nets)
    pairs = [(i, j) for i in range(k) for j in range(i + 1, k)] if o.cross else [(i, i) for i in range(k)]
    opening = (1.0, o.opening, 0.1) if o.opening else (0.0, 12, 0.25)
    out = dict(nets=[str(p) for p in o.nets], cross=o.cross, opening=o.opening, games=o.games, rules=[dict(rule=r, text=describe(r)) for r in pop], pairs=[])
    for i, j in pairs:
        check_stop()
        xs = play([nets[i]] if i == j else [nets[i], nets[j]], pop, o.games, 64, pro=PRO, sides=(0, int(i != j)), opening=opening, seed=7 + 10 * i + j)
        e = dict(a=i, b=j, items=[])
        for x, r in zip(xs, pop):
            s = stats(x, r)
            e["items"].append(dict({q: s[q] for q in KEEP}, a_wins=rate(a_won(x))))
        out["pairs"].append(e)
        print(f"AI {i} 対 {j}: " + "  ".join("/".join(f"{p:.0%}" for p in t["first"]) for t in e["items"]), flush=True)
        json.dump(out, open(OUT / f"settle{o.tag}.json", "w", encoding="utf-8"), ensure_ascii=False)
    if not out["pairs"]:
        print("組み合わせがありません（違うAIどうしで戦わせるには、AIが2つ以上いる）", flush=True)
        return
    for n, r in enumerate(pop):
        f = np.array([e["items"][n]["first"] for e in out["pairs"]])
        fin = np.array([e["items"][n]["finals"] for e in out["pairs"]]).mean(0)
        from .balance import point
        ok = point(f.mean(0))["point_ok"] and fin.min() >= 0.2
        print("■", "、".join(describe(r)))
        print(f"   目標（先手得点率47〜53%、開始間の差3ポイント以内、決着どれも20%以上）: {'入っている' if ok else '入っていない'}  決着 " + " ".join(f"{MODES[m]}{fin[m]:.0%}" for m in range(3)))
        print("   先手の勝率（組み合わせの平均 ± 組み合わせによる散らばり）: " + "  ".join(f"{MODES[m]}開始 {f[:, m].mean():.1%}±{f[:, m].std():.1%}（{f[:, m].min():.0%}〜{f[:, m].max():.0%}）" for m in range(3)), flush=True)


def main(o):
    from .improve import learn
    from .train import STOP, Loop
    low_priority()
    STOP.unlink(missing_ok=True)
    seed = int(time.time())
    rng = random.Random(seed)
    n = lambda k: max(4, round(k * o.scale))
    pop = [NOW] + [dict(NOW, **parse(s.split())) for s in o.rules.split(";") if s.strip()]
    out = dict(seed=seed, learn=o.learn, rules=[dict(rule=r, text=describe(r)) for r in pop], rounds=[])
    lp = Loop(o.run, seed)
    nets = []
    for k in range(o.rounds + 1):
        if k:
            learn(lp, pop, o.learn, o.lr / 2, rng)
            lp.save(f"settle{o.tag}-{k}")
            if STOP.exists():
                break
        nets.append(lp.f)
        print(f"{k}回目（練習 {o.learn * k:g}分）", flush=True)
        out["rounds"].append(measure(nets, pop, k, n(500), n(100), seed))
        json.dump(out, open(OUT / f"settle{o.tag}.json", "w", encoding="utf-8"), ensure_ascii=False)
    lp.close()
    print("おわり", flush=True)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("rules", nargs="?", default="", help="測るルール案（今のルールは必ず入る）。; で区切る。最初の案は、AIどうしを直接戦わせるのにも使う")
    a.add_argument("--rounds", type=int, default=4)
    a.add_argument("--learn", type=float, default=20, help="1回ごとの練習（分）")
    a.add_argument("--scale", type=float, default=1, help="対局数の倍率（動作確認は小さく）")
    a.add_argument("--tag", default="", help="結果ファイルの名前に足す文字")
    a.add_argument("--run", default="main")
    a.add_argument("--lr", type=float, default=2.5e-4)
    a.add_argument("--nets", nargs="*", help="練習をせずに、保存してあるAI（.pt の並び）で測り直す")
    a.add_argument("--cross", action="store_true", help="--nets のAIを、違うAIどうしの総当たりで戦わせる（付けなければ同じAIどうし）")
    a.add_argument("--opening", type=int, default=0, help="--nets のとき、序盤を何手までばらけさせるか（0 ならふつうどおり）")
    a.add_argument("--final", default="", help="--nets のとき、決勝の結果（例: final3.json）に残った案を測る")
    a.add_argument("--games", type=int, default=300, help="--nets のとき、1つの組み合わせ・1つのルール・1つの開始ルールあたりの局数")
    o = a.parse_args()
    torch.backends.cudnn.benchmark = True
    guard(again if o.nets else main, o)
