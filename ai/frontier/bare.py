"""白が王だけになるリバーシ開始の初手変更。Web版の検算、240局の再生。"""
import argparse
from collections import Counter
import json
from statistics import median

import numpy as np

from .arena import STORE,read,sha,verify
from .core import ROOT,State,TO,KEEP,rules
from .debut import notation
from .evidence import files,store
from .train import low_priority,check_stop


def solve(s,left,cache):
    i=s.info()
    if i["stage"]==2:
        return [-1,4,0][i["winner"]]
    k=(s.board(),i["turn"],i["stage"],i["ply"],left)
    if k in cache:return cache[k]
    if i["stage"]==1:
        assert i["turn"]==0 and set(s.moves())=={KEEP,TO+1}
        t=s.copy()
        t.apply(TO+1)
        c=t.board()
        assert t.info()["turn"]==1
        result=sum(z.islower()-z.isupper() for z in c)
        if left:
            t=s.copy()
            t.apply(KEEP)
            result=min(result,solve(t,left,cache))
    elif not left:
        result=4
    else:
        v=[]
        for m in s.moves():
            t=s.copy()
            t.apply(m)
            v.append(solve(t,left-1,cache))
        result=(max if i["turn"] else min)(v)
    cache[k]=result
    return result


def crosscheck(ru,bare):
    s=State(2,ru)
    assert set(s.moves())==set(m for x in bare for m in x["placements"])
    count=0
    for card in bare:
        check_stop()
        for m in card["placements"]:
            t=s.copy()
            t.apply(m)
            assert TO in t.moves()
            t.apply(TO)
            assert t.board()==card["board"]
        cache={}
        for d in [3,5,7]:
            fixed=card["depths"][str(d)]
            expect={r["first"].replace("–",""):r["cost"] for r in fixed["outcomes"]}
            results={}
            for mv in t.moves():
                u=t.copy()
                u.apply(mv)
                results[notation([int(mv)])]=solve(u,d-1,cache)
            if results!=expect or min(results.values())!=fixed["cost"]:
                raise ValueError((d,card["at"],results,expect))
        count+=len(cache)
    return count


def details(lines):
    def wdl(a):
        return [sum(r["outcome"]==v for r in a) for v in (1,0,-1)]
    return dict(n=len(lines),wdl=wdl(lines),by_final=[wdl([r for r in lines if r["final"]==m]) for m in range(3)],
                by_place={at:wdl([r for r in lines if r["move"][2:]==at]) for at in ["d3","c4","f5","e6"]},
                first=Counter(r["move"] for r in lines),
                replies=Counter(r["move"][2:]+" "+r["reply"] for r in lines),
                go_start=Counter(r["lead"] for r in lines if r["final"]==1),
                turns=[min(r["ply"] for r in lines),median(r["ply"] for r in lines),max(r["ply"] for r in lines)])


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    reference=ROOT/"reports/frontier-next/bare.json"
    bare=json.loads(reference.read_text(encoding="utf8"))
    rule=json.loads((STORE/"deuce.json").read_text(encoding="utf8"))["k1h3"]
    assert rule["crown"]==1 and rule["hold2"]==3
    ru=rules(**rule)
    cached=crosscheck(ru,bare)
    total=[]
    groups={}
    for g in ("0-0","1-1"):
        batch=[]
        for f in sorted((STORE/"deuce").glob(g+"-*.npz")):
            check_stop()
            cfg,x,records=read(f)
            assert rule==cfg["rules"]["k1h3"]
            idx=list(cfg["rules"]).index("k1h3")
            for pos in np.where((x[:,0]==idx)&(x[:,1]==2))[0]:
                r=x[pos]
                l=list(map(int,records[pos]))
                verify(rule,r,l)
                assert l[1]==TO and r[9]==1 and r[4]!=9 and r[5]!=2
                t=State(2,ru)
                t.apply(l[0])
                t.apply(l[1])
                assert t.board()==next(c["board"] for c in bare if l[0] in c["placements"])
                lead=None
                if r[5]==1:
                    for m in l[2:]:
                        t.apply(m)
                        if m==TO+1:break
                    assert t.info()["mode"]==1
                    lead=sum(z.islower()-z.isupper() for z in t.board())
                row=dict(move=notation(l[:1]),reply=notation(l[2:3]),outcome=int(r[3]),final=int(r[5]),lead=lead,ply=int(r[10]))
                batch.append(row)
        assert len(batch)==120
        groups[g]=details(batch)
        total.extend(batch)
    out=dict(source=sha(reference),files=files(STORE/"deuce"),rules=rule,states=cached,
             groups=groups,all=details(total))
    print(cached,out["all"])
    if o.report:store("bare-checked",out)


if __name__=="__main__":main()
