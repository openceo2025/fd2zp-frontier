"""β1・囲碁5手。別の序盤で確認し、場所と駒種を直交させる。"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import numpy as np

from .arena import STORE,prepare,read,save,sha,verify
from .core import GO,PASS,KEEP,TO,ROOT,State,lib,rules
from .evidence import files,store
from .measure import C
from .net import fast,load
from .pressure import WEIGHTS
from .repertoire import COUNT,GROUPS,fragment,interval,load_source,run
from .train import check_stop

BASE=ROOT/"data"/"go-origin"
SEED=417059
KEY="wave"
ORDER=("AA","BB","AB","BA")


def position(ru,line):
    s=State(GO,ru)
    for t in line:
        if t not in s.moves():raise ValueError("違法な手")
        s.apply(t)
    return s


def plain(seq):
    moves=[u for u in seq if u!=KEEP]
    return len(moves)==5 and all(0x8000<=u<PASS for u in moves)


def transplant(ru,spots,pieces):
    if not plain(spots) or not plain(pieces):return None
    s=State(GO,ru)
    path=[]
    for square,kind in zip([t for t in spots if t!=KEEP],[t for t in pieces if t!=KEEP],strict=True):
        move=(square&63)|(kind&~63)
        if move not in s.moves():return None
        path.append(move)
        s.apply(move)
        if s.info()["stage"]==2:return None
        if s.info()["stage"]==1:
            if KEEP not in s.moves():return None
            s.apply(KEEP)
            path.append(KEEP)
    if s.info()["mode"]!=GO or s.info()["ply"]!=5:raise ValueError("着手数が不正です")
    return tuple(path)


def design():
    plan,groups=load_source("pure",[KEY],GROUPS)
    ru=rules(**plan[KEY])
    cohorts=[]
    sources={}
    for g in GROUPS:
        raw=sorted(groups[KEY,g,GO])
        if len(raw)!=600 or len({h for h,_,_ in raw})!=600:raise ValueError("出典の件数")
        old={fragment(s,5) for _,s,_ in raw[:COUNT]}
        current=[fragment(s,5) for _,s,_ in raw[COUNT:]]
        sources[g]=dict(n=len(current),distinct=len(set(current)),same=sum(s in old for s in current),
                        overlapping=len(set(current)&old),switches=sum(max(s)>=TO for s in current),
                        kings=sum((m>>6)&7==0 for s in current for m in s if 0x8000<=m<PASS))
        cohorts.append(current)
    items=[]
    exclusions=Counter()
    copies=Counter()
    for i,(a,b) in enumerate(zip(*cohorts,strict=True),start=COUNT):
        bucket=dict(AA=a,BB=b)
        if any(position(ru,s).info()["stage"]!=0 or sum(t<KEEP for t in s)!=5 for s in bucket.values()):
            raise ValueError("5手直後から続けられない局があります")
        if plain(a) and plain(b):
            if transplant(ru,a,a)!=a or transplant(ru,b,b)!=b:
                raise ValueError("元の手順が不変になりません")
            c,d=transplant(ru,a,b),transplant(ru,b,a)
            if c and d:
                bucket.update(AB=c,BA=d)
                copies[len({a,b,c,d})]+=1
            else:exclusions["illegal"]+=1
        else:exclusions["not_five_placements"]+=1
        for k,s in bucket.items():
            position(ru,s)
            items.append(dict(i=i,key=KEY,line=s,start=GO,salt=i+1,source=k))
    return plan,items,dict(sources=sources,excluded=dict(exclusions),distinct_in_four=dict(copies))


def play(plan,items,name,o):
    path=ROOT/"models"/(WEIGHTS[name]+".pt")
    common=dict(model=name,sha=sha(path),dll=Path(lib._name).name,seed=SEED,cpu=o.cpu,
                sims=8,plan=plan,sources=files(STORE/"pure"),features="cycle-2")
    answers=[]
    net=None
    folder=BASE/("tiny" if o.smoke else "new")/name
    for i in range(0,len(items),192):
        check_stop()
        chunk=items[i:i+192]
        cfg=dict(common=common,offset=i,hash=hashlib.sha256(json.dumps(chunk,sort_keys=True).encode()).hexdigest())
        dest=folder/f"{i:05d}.npz"
        if not dest.exists():
            if o.verify:raise ValueError(("欠番",dest))
            if net is None:net=fast(load(path,"cpu")[0],False)
            save(dest,cfg=json.dumps(cfg),**run(cfg,chunk,net))
        original,x,lines=read(dest)
        if cfg!=original:raise ValueError("設定変更")
        for j,(q,v,line) in enumerate(zip(chunk,x,lines,strict=True)):
            if (v[C["job"]]!=j or v[C["start"]]!=GO or v[C["a_first"]]!=q["i"]%2 or
                tuple(line[:len(q["line"])])!=q["line"]):raise ValueError("対局の取り違え")
            verify(plan[KEY],v,line)
            answers.append(np.nan if v[C["reason"]]==9 else .5+.5*float(v[C["result"]]))
        print(name,len(answers),len(items),flush=True)
    return dict(params=common,files=files(folder)),answers


def contrast(a,w):
    w=np.array(w,dtype=float)[None,:,None]
    if a.ndim!=3 or a.shape[1:]!=(w.size,2):raise ValueError("対局の形")
    keep=np.isfinite(a).all(axis=(1,2))
    y=a[keep]
    if len(y)<2:raise ValueError("完走不足")
    d=(y*w).sum(axis=1)
    m=interval(d.mean(axis=1))
    return dict(n=len(a),missing=int((~keep).sum()),mean=m,
                models=[interval(v) for v in d.T],scores=y.mean(axis=0).tolist(),
                low=float(np.where(np.isfinite(a),a*w,np.minimum(w,0)).sum(axis=1).mean()),
                high=float(np.where(np.isfinite(a),a*w,np.maximum(w,0)).sum(axis=1).mean()))


def analyze(items,scores):
    pool={}
    for r,values in zip(items,scores,strict=True):
        group=pool.setdefault(r["i"],{})
        if r["source"] in group:raise ValueError("組の重複")
        group[r["source"]]=values
    if any(set(g) not in (set(ORDER[:2]),set(ORDER)) for g in pool.values()):raise ValueError("組の欠落")
    pairs=np.array([[g[k] for k in ORDER[:2]] for g in pool.values()])
    cross=np.array([[g[k] for k in ORDER] for g in pool.values() if len(g)==4])
    original=contrast(pairs,[1,-1])
    passed=original["mean"]["low"]>0 and original["mean"]["value"]>=.05 and all(m["value"]>0 for m in original["models"])
    total=contrast(cross,[1,-1,0,0])
    location=contrast(cross,[.5,-.5,.5,-.5])
    kind=contrast(cross,[.5,-.5,-.5,.5])
    interaction=contrast(cross,[1,1,-1,-1])
    if abs(total["mean"]["value"]-location["mean"]["value"]-kind["mean"]["value"])>1e-12:
        raise ValueError("分解の誤り")
    return dict(n=scores.size,cut=int((~np.isfinite(scores)).sum()),order=ORDER,models=list(WEIGHTS),
                primary=original,confirmed=passed,subset=total,location=location,kind=kind,interaction=interaction)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--cpu",type=int,default=2,choices=range(1,5))
    p.add_argument("--smoke",action="store_true")
    p.add_argument("--verify",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    prepare(o.cpu)
    ruleset,items,meta=design()
    print(meta,len(items),flush=True)
    if o.smoke:items=[q for q in items if q["i"]<COUNT+5]
    rec,y=zip(*(play(ruleset,items,k,o) for k in WEIGHTS))
    result=analyze(items,np.stack(y,axis=1))
    print(result["n"],result["confirmed"],[(k,result[k]["mean"]) for k in ["primary","location","kind","interaction"]])
    if o.report and not o.smoke:store("go-origin",dict(inputs=rec,design=meta,result=result))


if __name__=="__main__":
    main()
