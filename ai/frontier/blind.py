"""β1で、今切るか待つかの一方だけが正解になる二択を、配布AIで読む前に確定。"""
import argparse
from collections import Counter
import hashlib
import json

from .core import State
from .double import candidate, find, TAG, KEY
from .evidence import REPORT, store
from .train import check_stop, low_priority
from .trump import F, fingerprint

SEED = "frontier/852093"
FILE = "blind-pure-wave"


def digest(prefix, salt):
    return hashlib.sha256((SEED+salt+str(prefix)).encode()).hexdigest()


def game(r):
    return r["sample"],r["game"]


def board(r,ru):
    position=State(r["start"],ru)
    for a in r["prefix"]:
        position.apply(a)
    return position.board(),r["actor"]


def collect():
    old=json.loads((REPORT/"double-15-pure-wave.json").read_text(encoding="utf8"))["puzzles"]
    excluded={game(r) for r in old}
    pool=[job for job in find(None) if job[0]!=2 and game(job[1]) not in excluded]
    seen={board(r,pool[0][3]) for r in old}
    selected=[]
    # 囲碁開始・白の温存が最も少ない。同じ対局に複数あるときも出題は一度。
    for start,n in [(1,1),(2,4)]:
        for actor in (0,1):
            candidates=[j for j in pool if j[1]["start"]==start and j[1]["actor"]==actor]
            def eligible(k):
                for j in candidates:
                    if j[0]==k and game(j[1]) not in excluded:
                        yield j
            def offer(j):
                return j[4]+[int(j[2][F["move"]])]
            def attempt(j):
                check_stop()
                key=board(dict(start=start,actor=actor,prefix=offer(j)),j[3])
                if key in seen:
                    return False
                q=candidate(j)
                if not q:
                    return False
                selected.append(q)
                seen.add(key)
                excluded.add(game(q))
                return True
            linked=[]
            for j in sorted(eligible(1),key=lambda x:digest(offer(x),"wait")):
                if game(j[1]) not in excluded and attempt(j):
                    linked.append(j)
                if len(linked)==n:
                    break
            if len(linked)!=n:
                raise ValueError(("温存の候補不足",start, actor))
            for j in linked:
                # 利きや手番以外の手掛かりを減らすため、応手のマス数、手数、応手数が近いもの。
                def cost(other):
                    def diff(key):
                        return abs(int(other[2][F[key]])-int(j[2][F[key]]))
                    return diff("sites"),abs(other[1]["ply"]-j[1]["ply"]),diff("replies"),digest(offer(other),"cut")
                if not any(attempt(k) for k in sorted(eligible(0),key=cost)):
                    raise ValueError(("宣言の候補不足",start, actor))
    selected.sort(key=lambda r:digest(r["prefix"],"order"))
    print("pool",Counter(j[0] for j in pool),"selected",len(selected))
    print("actual",sum(q["historical"] for q in selected),
          "leaves",sum(len(r["paths"]) for q in selected for r in q["routes"]))
    return dict(tag=TAG,key=KEY,source=fingerprint(),seed=SEED,puzzles=selected)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    out=collect()
    if o.report:
        store(FILE,out)


if __name__=="__main__":
    main()
