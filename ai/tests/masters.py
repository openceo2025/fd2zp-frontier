"""本物のAI（Fairy-Stockfish・Edax・KataGo）に局面が正しく伝わっているかを確かめる。"""
import pathlib, subprocess, sys, time

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from frontier.core import CHESS, GO, MODES, REV, ROOT, State, lib, ptr


def uci(m):
    sq = lambda s: "abcdefgh"[s & 7] + str((s >> 3) + 1)
    return sq(m & 63) + sq(m >> 6 & 63) + " qrbn"[m >> 12 & 7].strip()


def moves_match(n=1500):
    """チェス: 動かせる手の一覧が、Fairy-Stockfish と同じか"""
    ps = {}
    for v in ("frontier", "chess"):
        p = ps[v] = subprocess.Popen([str(ROOT / "teachers/stockfish/fairy-stockfish.exe")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=ROOT)
        p.stdin.write(f"setoption name VariantPath value engine/frontier.ini\nsetoption name UCI_Variant value {v}\n")
    same = skip = 0
    for i in range(n):
        s = State()
        if not s.setup(CHESS, i):
            continue
        mv = s.moves()
        b, t = s.board(), s.info()["turn"]
        king = b.index("k" if t == 0 else "K")
        if any((m >> 6 & 63) == king for m in mv):
            skip += 1  # 王を取れる形は自分で答える
            continue
        p = ps["chess" if s.info()["phase"] == 1 else "frontier"]
        p.stdin.write(f"position fen {s.fen()}\ngo perft 1\n")
        p.stdin.flush()
        got = set()
        while True:
            l = p.stdout.readline().strip()
            if l.startswith("Nodes searched"):
                break
            if ": " in l and l.split(":")[0].replace("q", "").isalnum():
                got.add(l.split(":")[0])
        want = {uci(int(m)) for m in mv}
        if got != want:
            print("ちがう", s.fen(), "余分", got - want, "不足", want - got)
            sys.exit(1)
        same += 1
    print(f"チェスの手の一覧: {same}局面すべて一致（王を取れる形 {skip}局面は対象外）")


def ask(ss, e=(5000, 8, 1)):
    n = len(ss)
    h = np.array([s.h for s in ss], np.uint64)
    out, best, own = np.zeros((n, 5), np.float32), np.zeros(n, np.uint16), np.zeros((n, 2), np.uint64)
    e = np.array(e, np.float32)
    lib.ma_ask(ptr(h), n, ptr(e), ptr(out), ptr(best), ptr(own))
    return out, best, own


def few():
    """リバーシ: 石が3個しかない局面でも、Edax が落ちずに答えるか"""
    s, i, c = State(), 0, np.zeros(2, np.uint64)
    while not s.setup(REV, i):
        i += 1
    s.set("." * 28 + "P" + "." * 6 + "pp" + "." * 27, 0)
    out, best, own = ask([s])
    lib.ma_count(ptr(c))
    if c[1] or best[0] not in s.moves():
        print("石が3個の局面に答えられない", c, best)
        sys.exit(1)
    print("石が3個のリバーシ: 答えた", np.round(out[0], 2), hex(best[0]))


if __name__ == "__main__":
    moves_match()
    few()
    for mode in (REV, CHESS, GO):
        ss = []
        i = 0
        while len(ss) < (400 if mode == GO else 2000):
            s = State()
            i += 1
            if s.setup(mode, i):
                ss.append(s)
        ask(ss[:40])
        t = time.time()
        out, best, own = ask(ss)
        print(MODES[mode], f"{len(ss) / (time.time() - t):.0f}局面/秒  形勢の平均 {out[:, 0].mean():+.3f}  大差 {np.mean(np.abs(out[:, 0]) > .9):.0%}  引き分け見込み {out[:, 1].mean():.2f}")
        for s, o, b in list(zip(ss, out, best))[:3]:
            print("  ", s.info()["turn"], s.board(), np.round(o, 2), hex(b))
    c = np.zeros(2, np.uint64)
    lib.ma_count(ptr(c))
    print("聞いた数", c[0], "おかしな答え", c[1])
