"""ルール案の採点。同じAIどうしを何百局も戦わせて、公平さ・長さ・奥深さ・3つのルールの使われ方を数字にする。
ルールチェンジが残っている間は統合AIが指し、もう変わらなくなった局面の勝敗は、本物の KataGo・Edax・Fairy-Stockfish が判定する。

  python -m frontier.measure hold1=30 komi=9.5      今のルールと、そこを変えた案を比べる（項目の名前は space.py）
"""
import json, math, sys

import numpy as np
import torch

from .core import MODES, ROOT, RULES, State, lib, ptr, rules
from .balance import GAP, point
from .net import fast, load
from .play import COLS, Runner
from .space import NOW, describe, parse

C = {k: i for i, k in enumerate(COLS)}
SINGLE = dict(RULES, changes=0)
# 点数の重み。ここを変えると、何を大事にするかが変わる（進め方と目標は 2026-12-06 にユーザーが決めた）
# 五分であること  fair: 先手と後手が五分か  even: どのルールから始めても先手の勝率が同じか（定跡ができず、好みで選べるように）  deep: 奥深さ  length: 手数
# 面白さ          finals: どのルールでも決着するか  duel: 得意なルールが違う人どうしが五分か
WEIGHT = dict(fair=0.22, even=0.18, deep=0.12, length=0.08, finals=0.22, duel=0.18)
FINALS = 0.20  # 目標: チェス・囲碁・リバーシのどれも、決着の2割以上を受け持つ
DUEL = 0.05    # 目標: 得意な人どうしの勝率が45〜55%
UNKNOWN = 0.5  # 得意な人どうしをまだ測っていない案の duel の点（今のルールがこのくらい）
ABRUPT = 50  # ルールを変えてから6手以内に終わる対局が1割あるごとに、この1割の点を引く（抜け穴で勝つゲームにしないため）
SOON = 30    # 変えられるようになったとたんに変える対局が25%を超えた分に掛けて引く（変える時期が散らばらなくなるため）
BASE, HI = 32, 128  # 得意な人の代わりのAI: 得意なルールの局面では、ふだんの4倍読む
PAIRS = ((0, 1), (0, 2), (1, 2))  # 得意な人どうしの組み合わせ
# 序盤を1〜8手ばらけさせる（でたらめに始める対局の割合、手数の上限、その中で一様に選ぶ割合）。2026-12-08 から探索と決勝で使う。
# AIが1つだと、そのAIの得意な進行ひとつで数字が決まってしまう（同じルールでリバーシ開始の先手の勝率が 17〜77% と動いた）
OPEN = (1.0, 8, 0.1)


def play(nets, cands, games, sims=32, noise_plies=16, slots=4096, seed=11, log=None, judge=True, pro=None, effort=(2000, 6, 1), focus=((0, 0, 0), (0, 0, 0)), sides=(0, 0), opening=(0.0, 12, 0.25)):
    """cands の各ルールで、開始ルールごとに games 局。戻り値はルール案ごとの記録の表。
    pro に深さを渡すと、もうルールが変わらなくなったあとは、本物のAIどうしが最後まで指す。
    focus は得意なルール（A側, B側 それぞれ、チェス・囲碁・リバーシの局面で読む回数。0 なら sims のまま）。
    sides は A側とB側が使うAI（nets の何番目か）。別々のAIを戦わせるときに使う。
    opening は序盤のばらけさせ方（でたらめに始める対局の割合、その手数の上限、その中で一様に選ぶ割合）"""
    n = len(cands) * games * 3
    per = max(96, min(slots // 2, (n + 1) // 2))
    r = Runner(per * 2, 2, 20, seed=seed)
    r.config(sims=sims, noise_plies=noise_plies, max_ply=240, judge=0 if not judge else 3 if pro else 2, consult=3, effort=effort, focus=focus, nets=sides, rand_p=opening[0], rand_max=opening[1], wild=opening[2])
    v = [rules(**c) for c in cands]
    r.jobs([(v[i], i, m, g % 2) for g in range(games) for i in range(len(cands)) for m in range(3)], loop=False)
    x = r.run_all(nets, log)
    x[:, C["judged"]] = x[:, C["result"]]
    if judge:
        x = r.verdicts(x, play=pro)
    return [x[x[:, 0] == i] for i in range(len(cands))]


def mean(x):
    return float(x.mean()) if len(x) else 0.0


def elo(p):
    p = min(max(p, 0.01), 0.99)
    return 400 * math.log10(p / (1 - p))


def rate(v):
    """勝率と、その誤差"""
    return [mean(v), float(v.std() / math.sqrt(len(v))) if len(v) else 0.5]


def a_side(x):
    """A側の勝ち負け（勝ち1、引き分け0.5、負け0）"""
    return np.where(x[:, C["a_first"]] > 0, x[:, C["result"]], -x[:, C["result"]]) / 2 + 0.5


def only(m):
    """ルール m だけ深く読む（play の focus に渡す）"""
    return tuple(HI if k == m else 0 for k in range(3))


def duels(nets, cands, games, seed=31, **kw):
    """得意なルールが違う人どうしを戦わせる。戻り値は、案ごとに PAIRS の順の記録（A側が、組の左のルールが得意な側）"""
    out = [[] for _ in cands]
    for a, b in PAIRS:
        for i, x in enumerate(play(nets, cands, games, BASE, judge=False, focus=(only(a), only(b)), seed=seed + a * 3 + b, **kw)):
            out[i].append(x)
    return out


def stats(x, r=None):
    """1つのルール案の記録を、読める数字にまとめる。r（ルール）を渡すと、変えられるようになったとたんに変える割合も出す"""
    ph = x[:, C["phases"]].astype(int)
    last = x[np.arange(len(x)), C["len1"] + np.maximum(ph, 1) - 1]
    n = x[:, [C["chess"], C["go"], C["reversi"]]]
    n = n / np.maximum(n.sum(1, keepdims=True), 1)  # 1局の手数のうち、それぞれのルールで指した割合
    d = dict(mix=mean(-(n * np.log(np.maximum(n, 1e-9))).sum(1)) / math.log(3), share=n.mean(0).tolist() if len(n) else [0] * 3, abrupt=mean((ph > 1) & (last <= 6)), games=len(x), draw=mean(x[:, C["result"]] == 0), plies=mean(x[:, C["plies"]]), decided=mean(x[:, C["decided"]]),
             short=mean(x[:, C["plies"]] < 20), long=mean(x[:, C["plies"]] > 140),
             phases=mean(x[:, C["phases"]]), all3=mean(x[:, C["phases"]] == 3),
             choices=mean(np.exp(x[:, C["log_legal"]] / np.maximum(x[:, C["decisions"]], 1))),
             think=mean(np.exp(x[:, C["entropy"]] / np.maximum(x[:, C["decisions"]], 1))),
             tension=mean(x[:, C["tension"]]), swings=mean(x[:, C["swings"]]),
             finals=[mean(x[:, C["final"]] == m) for m in range(3)])
    who = x[:, C["who1"]]
    d["changer"] = mean((x[:, C["judged"]] * who)[who != 0] / 2 + 0.5)  # 最初にルールを変えた側の勝率
    d["again"] = mean(x[ph == 3][:, C["len2"]] <= 2)  # 2つめのルールが2手以内で終わる割合
    if r is not None:
        d["soonest"] = mean(x[ph >= 2][:, C["len1"]] <= r["hold1"] + 1)
    d["first"], d["err"], d["own"], d["by_start"] = [], [], [], []
    for m in range(3):
        y = x[x[:, C["start"]] == m]
        p = y[:, C["judged"]] / 2 + 0.5
        d["own"].append(mean(y[:, C["result"]] / 2 + 0.5))  # 最後まで統合AIが指したときの勝率（見比べる用）
        d["first"].append(mean(p))
        d["err"].append(float(p.std() / math.sqrt(max(len(p), 1))) if len(p) else 0.5)
        d["by_start"].append(dict(plies=mean(y[:, C["plies"]]), draw=mean(y[:, C["result"]] == 0), phases=mean(y[:, C["phases"]]), finals=[mean(y[:, C["final"]] == k) for k in range(3)]))
    if all(np.any(x[:, C["start"]] == m) for m in range(3)):
        d["balance"] = point(d["first"])
        d["played_balance"] = point(d["own"])
    return d


def skill(x):
    """よく読む側（A）の勝率"""
    r = np.where(x[:, C["a_first"]] > 0, x[:, C["result"]], -x[:, C["result"]])
    return mean(r / 2 + 0.5)


def baseline(nets, games=400, sims=32, strong=(48, 24)):
    """チェスだけ・囲碁だけ・リバーシだけを同じAIで遊んだときの数字。奥深さと長さの物差し"""
    x = play(nets, [SINGLE], games, sims, judge=False)[0]
    y = play(nets, [SINGLE], games, strong, judge=False)[0]
    out = {}
    for m in range(3):
        a = stats(x[x[:, C["start"]] == m])
        a["first"] = a["first"][m]
        a["skill"] = skill(y[y[:, C["start"]] == m])
        out[MODES[m]] = a
    return out


def score(s, base):
    """0〜1 の6つの点と、合計点（100点満点）"""
    b = list(base.values())
    avg = lambda k: sum(q[k] for q in b) / 3
    bad = sum(max(0, (p - 0.5) ** 2 - e * e) for p, e in zip(s["first"], s["err"])) / 3
    fair = max(0, 1 - math.sqrt(bad) / 0.25)
    gap = point(s["first"])["gap"]
    even = max(0, 1 - max(0, gap - GAP) / 0.12)
    parts = [min(1.2, s["choices"] / avg("choices")), min(1.2, s["tension"] / avg("tension"))]
    if "skill" in s:
        parts += [max(0, min(1.2, elo(s["skill"]) / (sum(elo(q["skill"]) for q in b) / 3)))] * 2
    deep = min(1, sum(parts) / len(parts))
    # 人間は勝負が決まると投了することが多いので、「決まるまで」と「最後まで」の間をとる
    plen = lambda q: max(1, (q["plies"] + q["decided"]) / 2)
    over = max(0, math.log(min(map(plen, b)) / plen(s)), math.log(plen(s) / max(map(plen, b))))
    length = math.exp(-2 * over) * (1 - s["short"])
    # どのルールでも決着するか。開始ルールごとに見て、1つのルールでばかり決着する（8割を超える）分も引く
    by = [q["finals"] for q in s.get("by_start", []) if "finals" in q]
    finals = 0.75 * min(1, min(s["finals"]) / FINALS) + 0.25 * (1 - sum(max(0, max(v) - 0.8) for v in by) / 0.6)
    duel = UNKNOWN
    if s.get("duel"):  # 得意な人どうしの勝率が、5割からどれだけ離れているか（局数が少ないせいで出る差は引く）
        off = math.sqrt(sum(max(0, (p - 0.5) ** 2 - e * e) for p, e in s["duel"]) / len(s["duel"]))
        duel = max(0, 1 - max(0, off - DUEL) / 0.10)
    q = dict(fair=fair, even=even, deep=deep, length=length, finals=finals, duel=duel)
    return dict(q, total=max(0, 100 * sum(WEIGHT[k] * q[k] for k in q) - ABRUPT * s["abrupt"] - SOON * max(0, s.get("soonest", 0) - 0.25)))


def peek(net, cands, batch=8192):
    """対局せずに、開始局面を見たAIの予想だけで当たりをつける。(先手の勝ちやすさ, 手数, 終わるルール) を開始ルールごとに返す"""
    n = len(cands) * 3
    pl, gl = np.zeros((n, 24), np.int64), np.zeros((n, 64), np.float32)
    for i, c in enumerate(cands):
        v = rules(**c)
        for m in range(3):
            s = State(m, v)
            lib.st_feat(s.h, pl[i * 3 + m :].ctypes.data, gl[i * 3 + m :].ctypes.data)
    out = []
    with torch.no_grad():
        for k in range(0, n, batch):
            p, g = torch.from_numpy(pl[k : k + batch]).cuda(), torch.from_numpy(gl[k : k + batch]).cuda()
            x = net.planes(p).float().to(memory_format=torch.channels_last)
            v = net.trunk(x.half(), g.half())[2].float()
            w = v[:, :3].softmax(1)
            out.append(torch.cat([(0.5 + (w[:, 0] - w[:, 2]) / 2)[:, None], v[:, 4:5] * 50, v[:, 5:8].softmax(1)], 1).cpu())
    return torch.cat(out).numpy().reshape(len(cands), 3, 5)


def report(name, s, q=None):
    print(f"■ {name}")
    print("  先手の勝率: " + "  ".join(f"{MODES[m]}開始 {s['first'][m]:.1%}±{s['err'][m]:.1%}" for m in range(3)) + f"  差 {max(s['first']) - min(s['first']):.1%}  引き分け {s['draw']:.1%}" + (f"  （統合AIだけで指すと {' / '.join(f'{p:.0%}' for p in s['own'])}）" if "own" in s else ""))
    print(f"  手数 {s['plies']:.0f}（決着まで{s['decided']:.0f}）  使うルールの数 {s['phases']:.2f}  変えてすぐ終わる {s['abrupt']:.0%}  終わるルール " + " ".join(f"{MODES[m]}{s['finals'][m]:.0%}" for m in range(3)))
    print(f"  選べる手 {s['choices']:.1f}  迷う手 {s['think']:.2f}  接戦度 {s['tension']:.2f}  逆転 {s['swings']:.2f}" + (f"  強い側の勝率 {s['skill']:.1%}" if "skill" in s else ""))
    if "changer" in s:
        print(f"  最初に変えた側の勝率 {s['changer']:.0%}  2つめのルールが2手以内で終わる {s['again']:.0%}" + (f"  変えられるようになったとたんに変える {s['soonest']:.0%}" if "soonest" in s else "")
              + ("  得意な人どうし " + " ".join(f"{MODES[a]}対{MODES[b]} {p:.0%}±{e:.0%}" for (a, b), (p, e) in zip(PAIRS, s["duel"])) if s.get("duel") else ""))
    if q:
        print("  点数: " + "  ".join(f"{k} {v:.2f}" if k != "total" else f"合計 {v:.1f}" for k, v in q.items()))
    sys.stdout.flush()


def measure(nets, cands, games, base, sims=32, strong=(48, 24), **kw):
    """まとめて採点する"""
    a = [stats(x, c) for c, x in zip(cands, play(nets, cands, games, sims, **kw))]
    if strong:
        for s, x in zip(a, play(nets, cands, games, strong, **kw)):
            s["skill"] = skill(x)
    return [(s, score(s, base)) for s in a]


if __name__ == "__main__":
    torch.backends.cudnn.benchmark = True
    net = fast(load(ROOT / "models" / "main" / "latest.pt")[0])
    kw = parse(sys.argv[1:])
    games = int(kw.pop("games", 400))
    base = baseline([net], games)
    for k, s in base.items():
        print(f"{k}だけ: 先手 {s['first']:.1%}  手数 {s['plies']:.0f}（決着まで{s['decided']:.0f}）  選べる手 {s['choices']:.1f}  強い側の勝率 {s['skill']:.1%}  引き分け {s['draw']:.1%}")
    cands = [NOW] + ([dict(NOW, **kw)] if kw else [])
    for c, (s, q) in zip(cands, measure([net], cands, games, base)):
        report("、".join(describe(c)), s, q)
