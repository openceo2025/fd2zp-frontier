"""同じ色の並びと最後の一手で、駒種によって宣言の正解が反転する作例。
初回は pure の棋譜から。以後は同梱した元の手順だけで再現もできる。
"""
import argparse
from itertools import combinations
import json
from .arena import read, STORE
from .core import ROOT, State, rules, PASS
from .design import window
from .trump import probe

DEST = ROOT/"reports/frontier-next/kind-pair.json"

# 元の対局、途中までの記録数、最初に差し替える2箇所、追加で交換する2箇所、
# 最後の着手、最初の案での正解は今切るか。宣言を含む記録の添字は0始まり。
DESIGNS = [
    ("1-1-000-00", 2948, 76, (7,60), (1,5), 33127, False),
    ("1-1-000-00", 2958, 93, (5,30), (30,62), 33141, False),
    ("1-1-000-01", 2956, 96, (3,72), (6,22), 33096, True),
]


def swap(line, ij):
    a, b = ij
    t = line.copy()
    x, y = t[a], t[b]
    if not (32768 <= x < PASS and 32768 <= y < PASS and x//64 != y//64):
        raise ValueError("置いた駒の種類")
    if sum(v <= PASS for v in t[a:b]) % 2:
        raise ValueError("異なる手番")
    t[a], t[b] = y//64*64+x%64, x//64*64+y%64
    return t


def score(ru, p, m):
    row = next((a for a in probe(ru,1,p)[0] if a[0] == m), None)
    if row is None:
        return None
    if row[1] == 1 and row[3] and row[6] == 0 and row[7]:
        return True
    if row[1] == 1 and row[4] and row[6] and row[9]:
        return False
    return None


def neighbours(ru,prefix,m):
    """再探索用。選んだ初期手順の近傍、同じ人の2手だけを交換。"""
    hands = [i for i,t in enumerate(prefix) if t<=PASS]
    for parity in range(2):
        for a,b in combinations(hands[parity::2],2):
            if PASS in (prefix[a],prefix[b]) or prefix[a]//64 == prefix[b]//64:
                continue
            try:
                yieldable = score(ru,swap(prefix,(a,b)),m)
            except ValueError:
                continue
            if yieldable is not None:
                yield (a,b),yieldable


def build(local=False, search=False):
    ru = rules(**window()["wave"])
    cases=[]
    prior = None if local else json.loads(DEST.read_text(encoding="utf8"))
    for i,(stem,game,k,first,second,m,fire) in enumerate(DESIGNS):
        if local:
            cfg,_,lines = read(STORE/"pure"/(stem+".npz"))
            if not (rules(**cfg["rules"]["wave"]) == ru).all():
                raise ValueError("別の試験版")
            raw = list(map(int,lines[game][:k]))
        else:
            raw = prior[i]["origin"]
        if len(raw)!=k:
            raise ValueError("手順の長さ")
        one = swap(raw,first)
        two = swap(one,second)
        if search and dict(neighbours(ru,one,m)).get(second) is not (not fire):
            raise ValueError("近傍に解がありません")
        if score(ru,one,m) is not fire or score(ru,two,m) is not (not fire):
            raise ValueError("5手の判定が一致しません")
        boards = []
        for seq in (one,two):
            s=State(1,ru)
            for t in seq+[m]:
                if t not in s.moves():
                    raise ValueError("再生不能")
                s.apply(t)
            boards.append(s.board())
        changed = [j for j,(x,y) in enumerate(zip(*boards)) if x!=y]
        if not changed or any(x.isupper()!=y.isupper() or x.islower()!=y.islower()
                              for x,y in zip(*boards)):
            raise ValueError("色の並び")
        cases.append(dict(stem=stem,game=game,origin=raw,first=list(first),second=list(second),
                          move=m,change=fire,changed=changed))
    return cases


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--source",action="store_true",help="元の全対局も参照")
    p.add_argument("--search",action="store_true")
    o=p.parse_args()
    result=build(o.source,o.search)
    if DEST.exists():
        if result!=json.loads(DEST.read_text(encoding="utf8")):
            raise ValueError("保存済みの問題と不一致")
    elif o.source:
        with DEST.open("x",encoding="utf8") as out:
            json.dump(result,out,separators=(",",":"))
            out.write("\n")
    print("Replayed",len(result),"pairs", [e["changed"] for e in result])


if __name__=="__main__":
    main()
