"""白コミを増やした効果を、同じ棋譜の再採点と別の棋譜を選ぶ影響に分ける。"""
import argparse
from collections import defaultdict
from itertools import combinations
import re

import numpy as np

from .arena import STORE,read
from .contrast import read as grouped
from .evidence import files,store
from .komi import rescore,us
from .measure import C
from .repertoire import fragment,interval


def pairs(plan):
    sets=defaultdict(list)
    for i,(key,p) in enumerate(plan.items()):
        if p.get("komi_to"):
            continue
        rest=tuple((k,v) for k,v in sorted(p.items()) if k!="komi")
        sets[rest].append((p["komi"],i,key))
    return [(a,b) for q in sets.values() for a,b in combinations(sorted(q),2) if a[0]!=b[0]]


def align(x,lines,size,i,j):
    if len(x)!=len(lines) or len(x)%size:
        raise ValueError("試合数")
    expected=np.arange(len(x))
    ids=x[:,C["uid"]].astype(int)
    order=np.argsort(ids)
    if not np.array_equal(ids[order],expected+1) or not np.array_equal(x[order,0],expected%size):
        raise ValueError("同じ種が対応しません")
    lo=order[i::size]
    hi=order[j::size]
    if not np.array_equal(x[lo,1:3],x[hi,1:3]):
        raise ValueError("開始・手番が違います")
    return lo,hi


def split(a,b,c,d):
    """行が手順(L,H)、列が再採点コミ(低,高)。a, b, c, d は白の得点。"""
    if np.any(a>b) or np.any(c>d):
        raise ValueError("手順固定で白に不利になっています")
    rate=.5*((b-a)+(d-c))
    path=.5*((d-b)+(c-a))
    if not np.allclose(rate+path,d-a):
        raise ValueError("合計が違います")
    return rate,path


def report(plan,lo,hi,records,start):
    rows=[(l,r,left,right) for l,r,left,right in records if l[1]==start]
    done=[r for r in rows if r[0][4]!=9 and r[1][4]!=9]
    low,high=np.array([v[0] for v in done]),np.array([v[1] for v in done])
    def apply(x,source,k):
        p=plan[source]
        return .5+.5*us(x)*rescore(x,p,plan[k]["komi"],p["revkomi"],0)
    a,b=apply(low,lo,lo),apply(low,lo,hi)
    c,d=apply(high,hi,lo),apply(high,hi,hi)
    rate,path=split(a,b,c,d)
    same={}
    for limit in (1,5,0):
        prefix=[(fragment(l,limit),fragment(r,limit)) for _,_,l,r in done]
        same[str(limit)]=sum(x==y for x,y in prefix)
    # 同じ初手で、宣言だけが変わったか。
    firstOnly=sum(l[0]==r[0] and fragment(l,1)!=fragment(r,1) for _,_,l,r in done)
    reverse=(d-a)<0
    def white(z):
        return [(p[3]*us(p[None])[0]+1)/2 if p[4]!=9 else None for p in z]
    low_full,high_full=white([r[0] for r in rows]),white([r[1] for r in rows])
    def extreme(best):
        return float(np.mean([(w if w is not None else int(best))-(v if v is not None else int(not best))
                              for v,w in zip(low_full,high_full)]))
    return dict(n=len(rows),paired=len(done),cutsOnEither=len(rows)-len(done),
                white=[float(t.mean()) for t in (a,b,c,d)],total=interval(d-a),
                range_if_cut=[extreme(False),extreme(True)],fixed=interval(rate),different=interval(path),
                same=same,firstDeclarationOnly=int(firstOnly),whiteBetter=int((d>a).sum()),
                whiteWorse=int(reverse.sum()),endingChanged=int((low[:,5]!=high[:,5]).sum()))


def compare(tag,partial=False):
    plan,env,_=grouped(tag)
    selected=pairs(plan)
    if not selected or any(not v["settings"].get("paired_variants") for v in env.values()):
        raise ValueError("乱数を対応させたコミ違いの組がありません")
    full=defaultdict(list)
    for file in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(file)
        group="-".join(file.stem.split("-")[:2])
        if not partial and sum(z[1] for z in env[group]["blocks"])!=sum(z[1] for z in next(iter(env.values()))["blocks"]):
            raise ValueError("対戦組が不揃いです")
        for (_,i,k),(_,j,m) in selected:
            left,right=align(x,lines,len(plan),i,j)
            full[group,k,m].extend((x[a],x[b],lines[a],lines[b]) for a,b in zip(left,right))
    results={}
    for (group,k,m),records in full.items():
        rows=[report(plan,k,m,records,start) for start in range(3)]
        results.setdefault(group,{})[k+"-"+m]=dict(low=k,high=m,points=[plan[k]["komi"],plan[m]["komi"]],rows=rows)
    return dict(protocol=env,results=results,inputs=files(STORE/tag))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--report",action="store_true")
    p.add_argument("--partial",action="store_true")
    args=p.parse_args()
    if not re.fullmatch(r"[\w-]+",args.tag) or args.report and args.partial:
        raise ValueError("未完の比較は出力しません")
    doc=compare(args.tag,args.partial)
    for k,pairs_ in doc["results"].items():
        for name,x in pairs_.items():
            for m,v in enumerate(x["rows"]):
                print(k,name,m,v["paired"],*[round(v[r]["value"]*100,2) for r in ("total","fixed","different")],v["same"])
    if args.report:
        store("komi-flow-"+args.tag,doc)
