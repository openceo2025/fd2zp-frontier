"""14手の決着。TypeScript と別の C++ 判定でも期限内の勝ちを確認する。"""
import argparse
from collections import Counter

from .arena import sha
from .core import ROOT,State,REV,TO,KEEP,rules
from .reader import rank,fingerprint
from .evidence import store
from .route_plan import plan
from .train import low_priority
import json


REPORT=ROOT/"reports/frontier-next/queens.json"


def notation(n):
    def at(t):
        return "abcdefgh"[t%8]+str(t%64//8+1)
    return ("—" if n==49152 else "KQRBNP"[n//64%8]+at(n) if n>32767 else
            at(n)+"–"+at(n//64)+("="+"KQRBNP"[n>>12] if n>>12 else ""))


def actions(s):
    if s.info()["stage"]==2:return
    for u in s.moves():
        t=s.copy()
        t.apply(u)
        if t.info()["stage"]==1:
            for v in t.moves():
                y=t.copy()
                y.apply(v)
                yield (int(u),int(v)),y
        else:
            yield (int(u),-1),t


def show(key):
    return [notation(key[0]),bool(key[1]>=TO)]


def white(s):
    return s.info()["winner"]==0


def tree(s):
    # 白は全て調べる。白が勝てないことを示す黒の受けは一つで十分。
    nodes=Counter()
    found=[]
    for p,x in actions(s):
        nodes["white"]+=1
        if x.info()["stage"]==2:
            if white(x):found.append(dict(first=show(p),defenses=[]))
            continue
        lines=[]
        for b,y in actions(x):
            nodes["black"]+=1
            mates=[]
            for f,z in actions(y):
                nodes["last"]+=1
                if white(z):
                    mates.append(show(f))
            if not mates and not white(y):break
            lines.append(dict(black=show(b),wins=mates))
        else:
            if not lines:raise ValueError("応手なし")
            found.append(dict(first=show(p),defenses=lines))
    return dict(counts=dict(nodes),wins=found)


def check():
    web=json.loads(REPORT.read_text(encoding="utf8"))
    spec=plan()["reply15f4"][REV]
    if not(spec["crown"]==web["rule"]["chessMinimum"]==8 and spec["hold2"]==web["rule"]["secondFrom"]==15):
        raise ValueError("応答15の設定")
    r=rules(**spec)
    line=[]
    s=State(REV,r)
    boards=[s.copy()]
    for a,b in web["path"]:
        act=(-1 if b is None else TO+b)
        next_state=next(v for k,v in actions(s) if k==(a,act))
        line.append(a)
        if act!=-1:line.append(act)
        s=next_state
        boards.append(s.copy())
    if not white(s) or s.info()["reason"]!=2:raise ValueError("白のチェックメイトではない")
    dual={}
    before={p["black"][0]:p for p in web["defenses"]}
    for move,t in actions(boards[10]):
        k=notation(move[0])
        if k in dual or move[1]!=-1:raise ValueError("11手目はリバーシの着手だけ")
        dual[k]=a=tree(t)
        b=before[k]
        if b["win"]!=[x["first"] for x in a["wins"]] or a["counts"]["white"]!=b["whiteCandidates"]:
            raise ValueError(("判定の違い",k))
        if a["wins"] and a["wins"][0]["defenses"]!=[dict(black=["g3–g2",False],wins=[["f4–h4",False]])]:
            raise ValueError("唯一の詰み")
    if set(dual)!=set(before):raise ValueError("11手目の手の数")
    # f5をポーンに替えた場合の白の同じ王手に対する黒王の全応手。
    key=[["Pf5",True],["g3–g2",False],["f4–h4",False]]
    t=boards[11]
    for target in key:
        t=next(u for q,u in actions(t) if show(q)==target)
    escapes=sorted(show(q) for q,v in actions(t))
    if escapes!=[["h3–g3",False],["h3–h4",False]]:raise ValueError(escapes)
    study={}
    for n in (10,11):
        study[n+1]={}
        for w in (2,6):
            row=study[n+1][w]={}
            for d in (1,2,3,5):
                threats,candidates=rank(r,REV,line[:n],d,w)
                choice=show(candidates[0])
                row[d]=dict(chosen=choice,units=threats,considered=[show(v) for v in candidates])
                if n==11 and (choice==["Nf5",True])!=(d>=3):raise ValueError((w,d,choice))
    print("defenses",len(dual),[k for k,v in dual.items() if v["wins"]],"pawn",escapes)
    for n,parts in study.items():print(n,[[(v["chosen"],v["units"])for v in x.values()]for x in parts.values()])
    return dict(spec=spec,source=sha(REPORT),reader=fingerprint(),checked=dual,other=escapes,short=study)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    opts=p.parse_args()
    low_priority()
    out=check()
    if opts.report:store("queens-proof",out)
