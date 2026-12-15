"""三つの開始の内訳。宣言者の条件付き得点、2番目の時間、初手。"""
import argparse
from collections import Counter

import numpy as np

from .arena import read, STORE
from .bridge import validate_sources
from .cup import RUNS
from .evidence import store,files
from .measure import C
from .train import low_priority


def points(x,changer=None):
    if not len(x):return None
    y=x[:,C["result"]].astype(float)
    if changer:
        sign=x[:,C[changer]]
        if (abs(sign)!=1).any():raise ValueError("変更者不明")
        y*=sign
    return float(.5+.5*y.mean())


def triplet(x):
    return np.percentile(x,[25,50,75]).tolist() if len(x) else []


def route(rows):
    x=rows[rows[:,C["reason"]]!=9]
    f=x[x[:,C["phases"]]>=2]
    z=f[f[:,C["phases"]]==3]
    if not (z[:,C["who1"]]==-z[:,C["who2"]]).all():raise ValueError("変更権")
    if not np.all((x[:,C["len1"]]+x[:,C["len2"]]+x[:,C["len3"]])==x[:,C["plies"]]):
        raise ValueError("手数")
    by=[]
    for code in (0,1,-1):
        r=x[x[:,C["who1"]]==code]
        by.append(dict(firstChanger=code,n=len(r),score=points(r)))
    last=f[:,C["len2"]].copy()
    last[f[:,C["phases"]]==3]=z[:,C["len3"]]
    def duration(y,cell):
        return {str(n):int((y[:,C[cell]]<=n).sum()) for n in (1,3,5,9)}
    return dict(assigned=len(rows),n=len(x),score=points(x),plies=triplet(x[:,C["plies"]]),by=by,
                first=len(f),firstAt=triplet(f[:,C["len1"]]),firstOwner=points(f,"who1"),
                middle=triplet(f[:,C["len2"]]),brief=duration(f,"len2"),last=triplet(last),
                both=len(z),early=duration(z,"len2"),afterBoth=duration(z,"len3"),
                secondOwner=points(z,"who2"),earlier=triplet(z[:,C["len2"]]),
                third=triplet(z[:,C["len3"]]))


def openings(rows,actions):
    done=rows[:,C["reason"]]!=9
    if len(rows)!=len(actions):raise ValueError("初手")
    samples=rows[done]
    actions=np.array(actions)[done]
    summary={}
    for m in range(3):
        ix=samples[:,C["start"]]==m
        x=samples[ix]
        a=actions[ix]
        pieces=Counter()
        if m:
            for v in a:
                if v==0xc000:pieces["pass"]+=1
                elif v>>15 and (v>>6 & 7)<6:pieces["KQRBNP"[v>>6 & 7]]+=1
                else:raise ValueError("初手の駒種")
        summary[m]=dict(route=route(x),pieces=dict(pieces),common=Counter(a.tolist()).most_common(6))
    return summary


def review(tag,report=False):
    opts,_,data=validate_sources(tag,set())
    start={}
    for path in sorted((STORE/tag).glob("*.npz")):
        g=path.stem[:3]
        cfg,x,lines=read(path)
        if list(cfg["rules"])!=list(opts) or g not in data or len(lines)!=len(x):raise ValueError("復元")
        for idx in np.argsort(x[:,C["uid"]]):
            row,line=x[idx],lines[idx]
            k=(g,int(cfg["seed"]),int(row[C["uid"]]))
            if k in start or not len(line):raise ValueError("対局番号")
            start[k]=(row,line[0])
    result={}
    for i,k in enumerate(opts):
        per={}
        pooled=[]
        for g,allrows in data.items():
            a=allrows[allrows[:,0]==i]
            b=[v for key,v in start.items() if key[0]==g and v[0][0]==i]
            raw=np.stack([v[0] for v in b])
            same=np.array_equal(a,raw,equal_nan=True)
            if not same:raise ValueError(("保存順",a.shape,raw.shape))
            per[g]=openings(raw,[v[1] for v in b])
            pooled.append(a)
        x=np.concatenate(pooled)
        result[k]=dict(all=route(x),start=[route(x[x[:,1]==m])for m in range(3)],groups=per)
        overall=result[k]["all"]
        print(k,overall["n"],overall["first"],overall["both"],overall["firstOwner"],flush=True)
    if report:store("routes-"+tag,dict(sources=files(STORE/tag),rules=opts,results=result))
    return result


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",choices=RUNS)
    p.add_argument("--report",action="store_true")
    opt=p.parse_args()
    low_priority()
    review(opt.tag,opt.report)
