"""AIどうしの対局を棋譜で見る。もうルールが変わらなくなったあとは、本物のAI（Fairy-Stockfish・KataGo・Edax）が指す。

  python -m frontier.show 012 sims=200             今のルールで。0=チェス開始 1=囲碁開始 2=リバーシ開始。並べれば全部
  python -m frontier.show 0 hold1=30 komi=9.5      ルールを変えて
"""
import sys

import numpy as np
import torch

from .core import KEEP, MODES, PASS, REASONS, ROOT, TO, State, rules
from .net import fast, load
from .play import Runner
from .space import NOW, parse

STRONG = (20000, 12, 64)  # 本物のAIが1手に考える量（チェスの局面数、リバーシの手数、囲碁の局面数）
SQ = [f"{'abcdefgh'[i & 7]}{(i >> 3) + 1}" for i in range(64)]


def text(m):
    if m == PASS:
        return "パス"
    if m >= TO:
        return f"【{MODES[m - TO]}に変更】"
    if m & 0x8000:
        return "KQRBNP"[m >> 6 & 7].replace("P", "") + SQ[m & 63]
    return SQ[m & 63] + SQ[m >> 6 & 63] + " QRBN"[m >> 12 & 7].strip()


def grid(s):
    b = s.board()
    return "\n".join("    " + " ".join(b[r * 8 : r * 8 + 8]) for r in range(7, -1, -1))


def show(start, rule, line, res):
    s, out, n = State(start, rule), [], 0
    print(f"── {MODES[start]}開始  結果: {['引き分け', '先手の勝ち', '後手の勝ち'][int(res[3])]}（{REASONS[int(res[4])]}）  {int(res[8])}手  ルール {int(res[7])}つ")
    for m in line:
        i = s.info()
        if m != KEEP:
            if not i["stage"]:
                n += 1
            out.append(text(m) if i["stage"] else f"{n}{'白黒'[i['turn']]}{text(m)}")
        s.apply(m)
        if m >= TO:
            print(" ".join(out))
            print(grid(s))
            out = []
    print(" ".join(out))
    print(grid(s), flush=True)


def replays(net, rule, sims=128, n=24):
    """開始ルールごとに1局ずつ、平均的な長さの対局を選び、1手ごとの盤面にする（結果のページで使う）"""
    r = Runner(n * 6, 2, 12, seed=5)
    r.config(sims=sims, noise_plies=14, keep=1, consult=3, pro=2, effort=STRONG)
    r.jobs([(rule, 0, m, 1) for m in range(3) for _ in range(n)], loop=False)
    x, out = r.run_all([net]), []
    for m in range(3):
        ids = [i for i in range(len(x)) if x[i][1] == m]
        most = np.median([x[i][7] for i in ids])  # 使ったルールの数がふつうの対局から選ぶ
        ids = [i for i in ids if x[i][7] == most] or ids
        mid = np.median([x[i][8] for i in ids])
        i = min(ids, key=lambda i: abs(x[i][8] - mid))
        s, steps = State(m, rule), []
        steps.append([s.board(), m, "はじまり", -1])
        for mv in r.line(i):
            q = s.info()
            s.apply(mv)
            if mv == KEEP:
                continue
            t = text(mv) if q["stage"] else "白黒"[q["turn"]] + " " + text(mv)
            at = -1 if mv >= PASS else int(mv & 63 if mv & 0x8000 else mv >> 6 & 63)
            steps.append([s.board(), s.info()["mode"], t, at])
        out.append(dict(start=m, result=int(x[i][3]), reason=REASONS[int(x[i][4])], score=float(x[i][21]), steps=steps))
    return out


if __name__ == "__main__":
    torch.backends.cudnn.benchmark = True
    kw = parse(sys.argv[2:])
    sims, n, run = int(kw.pop("sims", 200)), int(kw.pop("n", 2)), [a for a in sys.argv[2:] if "=" not in a]
    net = fast(load(ROOT / "models" / (run[0] if run else "main") / "latest.pt")[0])
    starts = [int(c) for c in sys.argv[1]]
    r, v = Runner(n * len(starts) * 2, 2, 8, seed=int(kw.pop("seed", 1))), rules(**dict(NOW, **kw))
    r.config(sims=sims, noise_plies=12, keep=1, consult=3, pro=2, effort=STRONG)
    r.jobs([(v, 0, m, 1) for m in starts for _ in range(n)], loop=False)
    x = r.run_all([net])
    for i in sorted(range(len(x)), key=lambda i: x[i][1]):
        show(int(x[i][1]), v, r.line(i), x[i])
