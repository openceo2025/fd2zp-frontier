"""対局・手番の人・時期ごとに最初のリバーシ→チェスの機会を数える。

force と trump の証明済みの結果を読み、時期による分母の違いを分ける。
同じ人に機会が何度も来ても、長引いた対局に大きな重みを与えない。
"""
import argparse
from collections import Counter

import numpy as np

from .arena import STORE
from .evidence import files, store
from .force import K
from .trump import DEST, F, samples, fingerprint

WINDOWS = ("1-15", "16-30", "31+")
MEASURES = ("opportunities", "three", "now", "wait", "both", "needRightToWinByWaiting",
            "loseWithoutRight", "lossToWinNow", "lossToWinLater", "lossToWinEither",
            "mustCutToAvoidLoss", "mustWaitToAvoidLoss", "holdNarrows", "heldAndNarrowed")


def facts(a, actual, changed):
    """全着手での最善を比較。勝ちが証明できないことと、負けの証明を区別する。"""
    offer = a[:, F["offer"]] > 0
    if not offer.any() or (a[:, F["move"]] == actual).sum() != 1:
        raise ValueError("着手または変更の選択肢")
    now = bool(a[offer, F["a5"]].any())
    wait = bool(a[:, F["b5"]].any())
    never = bool(a[:, F["c5"]].any())
    lose = bool(a[:, F["cLoss"]].all())
    wait_loss = bool(a[:, F["bLoss"]].all())
    now_loss = bool(a[offer, F["aLoss"]].all())
    if ((never and not wait) or (wait_loss and not lose)
            or (lose and never) or (now and now_loss) or (wait and wait_loss)):
        raise ValueError("勝敗の証明が矛盾")
    # 今回は短い勝敗が付かず、相手の安全な着点が3以上から1以下になる手。
    narrow = ((a[:, F["safeSites0"]] >= 3) & (a[:, F["safeSites"]] <= 1)
              & (a[:, F["b5"]] == 0) & (a[:, F["bLoss"]] == 0))
    return dict(zip(MEASURES, map(int, (
        1, a[offer, F["a3"]].any(), now, wait, now and wait, wait and not never,
        lose, lose and now, lose and wait, lose and (now or wait),
        wait_loss and not now_loss, now_loss and not wait_loss, narrow.any(),
        not changed and (narrow & (a[:, F["move"]] == actual)).any()
    )), strict=True))


def first_indices(table):
    seen = set()
    for idx, r in enumerate(table):
        step = int(r[K["step"]])
        window = WINDOWS[int(step > 15) + int(step > 30)]
        phase = int(r[K["phase"]])
        who = int(r[K["who"]])
        uid = (int(r[K["game"]]), who, phase, window)
        if step < 1 or phase not in (1, 2) or who not in (0, 1):
            raise ValueError("手番または時期")
        if uid not in seen:
            seen.add(uid)
            yield idx, phase, window


def measure(tag, key, split=False):
    proof = fingerprint()
    pop, excluded = Counter(), Counter()
    # 解禁前と解禁手。期間内の最初の1件を選んだ後で分け、両方に加算しない。
    periods = WINDOWS if not split else ("1-14", "15")
    counts = {p: {w: Counter(dict.fromkeys(MEASURES, 0)) for w in periods} for p in (1, 2)}
    for stem, _, x, lines, table, digest in samples(tag, key):
        if np.any(x[:, 0] != 0):
            raise ValueError("確認戦の一案のみ")
        for phase in (1, 2):
            start = x[:, 1] == 3 - phase
            done = x[:, 4] != 9
            pop[phase] += int((start & done).sum())
            excluded[phase] += int((start & ~done).sum())
        # force は対局番号、対局内の着手順に行を格納する。
        ordered = np.lexsort((table[:, K["step"]], table[:, K["game"]]))
        if not np.array_equal(ordered, np.arange(len(table))):
            raise ValueError("局面の順序")
        selected = {i: (p, w) for i, p, w in first_indices(table)}
        for k in range(0, len(table), 160):
            block = table[k:k+160]
            with np.load(DEST / tag / key / f"{stem}-{k}.npz", allow_pickle=False) as z:
                if str(z["digest"]) != digest + proof:
                    raise ValueError("元の証明が古い")
                rows = z["rows"]
            ends = np.cumsum(block[:, K["moves"]])
            if ends[-1] != len(rows):
                raise ValueError("着手数")
            for i, r in enumerate(block):
                if i+k not in selected:
                    continue
                p, w = selected[i+k]
                if split:
                    if w != WINDOWS[0]:
                        continue
                    w = "15" if r[K["step"]] == 15 else "1-14"
                a = rows[ends[i-1] if i else 0:ends[i]]
                j, t = int(r[K["game"]]), int(r[K["decision"]])
                v = facts(a, lines[j][t], bool(r[K["used"]]))
                if v["three"] != int(r[K["force"]] > 0) or x[j, 1] != 3-p:
                    raise ValueError("3手詰みまたは開始の不一致")
                counts[p][w].update(v)
    if not pop[1] or not pop[2]:
        raise ValueError("確認戦の対象がありません")
    groups = {}
    for p in (1, 2):
        # 初回は両者、2回目はまだ権利のある1名。囲碁のまま終局も含む。
        seats = pop[p] * (3-p)
        if any(c["opportunities"] > seats for c in counts[p].values()):
            raise ValueError("機会が人数を上回った")
        groups[str(p)] = dict(games=pop[p], cut=excluded[p], seats=seats, windows=counts[p])
    return dict(tag=tag, key=key, sources=files(STORE/tag), proof=proof, groups=groups)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("tag", choices=["trial3", "trial64", "trial256"])
    parser.add_argument("--report", action="store_true")
    parser.add_argument('--split', action='store_true', help='最初の機会が15手ちょうどかを分ける')
    opt = parser.parse_args()
    data = measure(opt.tag, "reply15f4", opt.split)
    for p, g in data["groups"].items():
        for w, c in g["windows"].items():
            print(p, w, g["seats"], *(c[k] for k in MEASURES))
    if opt.report:
        store(("unlock-" if opt.split else "chances-") + opt.tag, data)
