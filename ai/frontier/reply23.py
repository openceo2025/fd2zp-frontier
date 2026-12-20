"""応答15で権利がなければ負ける盤を、応答23でも救えるか。"""
import argparse
import json

import numpy as np

from .arena import STORE
from .chances import first_indices
from .core import rules
from .evidence import files, REPORT, store
from .force import K
from .train import check_stop, low_priority
from .trump import samples, DEST, F, fingerprint, probe


def describe(a):
    offered = a[:, F["offer"]] > 0
    if not a[:, F["cLoss"]].all():
        raise ValueError("権利がなければ全手で負けることが前提")
    now = bool(a[offered, F["a5"]].any())
    wait = bool(a[:, F["b5"]].any())
    lose = bool(a[offered, F["aLoss"]].all() and a[:, F["bLoss"]].all())
    if lose and (now or wait):
        raise ValueError("勝敗の矛盾")
    return dict(offer=bool(offered.any()), now=now, wait=wait, win=now or wait, lose=lose)


def analyze(tag):
    key = "reply15f4"
    base = json.loads((REPORT / ("chances-"+tag+".json")).read_text(encoding="utf8"))
    if base["sources"] != files(STORE/tag) or base["proof"] != fingerprint():
        raise ValueError("第149節と入力が異なる")
    rows = []
    later = None
    for stem, spec, x, lines, table, digest in samples(tag, key):
        check_stop()
        if spec["hold2"] != 15 or spec["response"] != 1 or spec["spark"] != 4:
            raise ValueError("応答15が前提")
        later = dict(spec, hold2=23)
        ru = rules(**later)
        first = {i for i,p,w in first_indices(table) if p==2 and w=="1-15"}
        for k in range(0, len(table), 160):
            block = table[k:k+160]
            with np.load(DEST/tag/key/f"{stem}-{k}.npz", allow_pickle=False) as z:
                if str(z["digest"]) != digest+fingerprint():
                    raise ValueError("古い検査")
                a = z["rows"]
            for i, old in enumerate(np.split(a, np.cumsum(block[:-1,K["moves"]]))):
                if i+k not in first or not old[:, F["cLoss"]].all():
                    continue
                r = block[i]
                j, index = int(r[K["game"]]), int(r[K["decision"]])
                start = int(x[j,1])
                if start != 1:
                    raise ValueError("囲碁開始が前提")
                new, nodes = probe(ru, start, lines[j][:index])
                before, after = describe(old), describe(new)
                if not np.array_equal(new[:,F["move"]], old[:,F["move"]]):
                    raise ValueError("変更前の着手が違う")
                # 相手の権利は使用済み。本人の選択肢を減らして新たに勝てることはない。
                if (any(after[q] and not before[q] for q in ("now","wait","offer"))
                        or (before["lose"] and not after["lose"])):
                    raise ValueError("権利の包含関係に矛盾")
                rows.append(dict(file=stem, row=j, step=int(r[K["step"]]), nodes=nodes,
                                 answer15=before, answer23=after))
    totals = {name:{k:sum(r[name][k] for r in rows)
              for k in ("offer","now","wait","win","lose")} for name in ("answer15","answer23")}
    sent = base["groups"]["2"]["windows"]["1-15"]
    if (len(rows),totals["answer15"]["win"]) != (sent["loseWithoutRight"],sent["lossToWinEither"]):
        raise ValueError("元の集計と不一致")
    return dict(tag=tag,proof=base["proof"],sources=base["sources"],settings=later,
                n=len(rows),totals=totals,records=rows)


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",choices=["trial3","trial64","trial256"])
    p.add_argument("--report",action="store_true")
    opt=p.parse_args()
    low_priority()
    out=analyze(opt.tag)
    print(out["n"],out["totals"])
    if opt.report:
        store("reply23-"+opt.tag,out)
