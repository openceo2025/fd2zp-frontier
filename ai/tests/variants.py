"""ルール案の項目が、説明どおりに動くかを、でたらめな対局で確かめる。

  python tests/variants.py
"""
import pathlib, random, sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from frontier.core import CHESS, GO, KEEP, PASS, REV, RULES, TO, State, rules
from frontier.space import ONCE, mutate

rng = random.Random(4)
changes = games = 0
for n in range(int(sys.argv[1]) if len(sys.argv) > 1 else 1500):
    r = dict(RULES, safe=rng.choice([0, 1, 2, 4]), **(ONCE if rng.random() < 0.6 else {}))
    r = mutate(r, rng, 0.2, [k for k in r if k[:5] != "right"])
    start = n % 3
    s, by, modes = State(start, rules(**r)), [], [start]
    own = {4: 0, 60: 1} if start == CHESS else {}  # キングのマス → 置いた人（0=白 1=黒）
    while True:
        i, L = s.info(), [int(m) for m in s.moves()]
        if i["stage"] == 2:
            break
        assert L
        if r["kpass"] and i["mode"] == REV and not i["stage"]:
            assert PASS not in L or len(L) == 1  # 置けるのにパスはできない
        m, turn, k = rng.choice(L), i["turn"], len(by)
        if i["stage"] == 1 and TO + CHESS in L:  # チェスに変えられるのは、キングが白黒1つずつそろうときだけ
            b = s.board()
            if r["kingback"]:
                assert sorted(own.values()) == [0, 1], (own, b)
            else:
                assert b.count("K") == 1 and b.count("k") == 1, b
        if i["stage"] == 1:
            who, hold, lim = r[f"right{k + 1}"], r[f"hold{k + 1}"], r[f"limit{k + 1}"]
            assert k < r["changes"]
            assert who == 2 or (who == 3 and turn not in by) or (who == 0 and turn != i["first"]) or (who == 1 and turn == i["first"]), (r, by)
            assert i["phasePly"] >= hold
            assert (KEEP in L) == (not lim or i["phasePly"] < lim)
            for t in (x - TO for x in L if x >= TO):
                assert t not in modes
                assert (k >= 1 and r["free2"]) or {1: t == (i["mode"] + 1) % 3, 2: t == (i["mode"] + 2) % 3, 3: not (i["mode"] == CHESS and t == REV), 4: not (i["mode"] == REV and t == GO),
                        5: not (i["mode"] == CHESS and t == REV) and not (i["mode"] == REV and t == GO), 6: CHESS in (i["mode"], t)}.get(r["order"], True)
            # 変更が多いと一瞬で終わるので、ふだんは続ける
            if KEEP in L and rng.random() < 0.85:
                m = KEEP
        if not i["stage"] and m < PASS:
            if i["mode"] == CHESS:
                f, t = m & 63, m >> 6 & 63
                if f in own:
                    own[t] = own.pop(f)
            elif (m >> 6 & 7) == 0:
                own[m & 63] = turn
        s.apply(m)
        b = s.board()
        own = {q: w for q, w in own.items() if b[q] in "Kk"}  # 囲碁で取られたキング
        if m == TO + CHESS and r["kingback"]:
            assert all(b[q] == "Kk"[w] for q, w in own.items()), (own, b)  # 置いた人の色に戻っている
        if m >= TO:
            changes += 1
            by.append(turn)
            modes.append(m - TO)
            j = s.info()
            assert j["turn"] == (turn if r["again"] else turn ^ 1) and j["mode"] == m - TO
            if r["safe"]:
                assert j["stage"] != 2, (r, modes)
                if j["mode"] == CHESS:
                    king = s.board().index("kK"[j["turn"]])
                    assert all((int(x) >> 6 & 63) != king for x in s.moves()), (r, modes)  # いきなり王を取られない
                if r["safe"] >= 2 and j["mode"] == REV:
                    spots = len({x & 63 for x in map(int, s.moves()) if x != PASS})
                    assert spots >= r["safe"] - 1, (n, r, by, modes, j, s.board(), [hex(int(x)) for x in s.moves()])
    games += 1
print(f"{games}局、ルールチェンジ{changes}回: すべて説明どおり")
