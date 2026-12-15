"""囲碁を指して変え、リバーシの3手で勝ち切る。"""
import argparse
from collections import Counter
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import time

import numpy as np

from .arena import read, STORE, V13, sha, save
from .core import GO, ROOT, KEEP, PASS, TO, rules, ptr
from .evidence import store
from .force import proof_library
from .train import check_stop, low_priority

KEYS="ply side sites offer wins example width actual chosen threshold prev alts avoid preempt ends empty".split()
C={k:i for i,k in enumerate(KEYS)}
DIR=ROOT/"data"/"shore"
TRIAL=rules(**dict(V13,safe=5,crown=3,limit2=0,hold2=3))
SRC=hashlib.sha256(b"".join(p.read_bytes() for p in
                     [ROOT/"engine"/"rules.hpp",ROOT/"proof"/"shore.cpp"])).hexdigest()


@lru_cache(maxsize=1)
def library():
    dll=proof_library("shore",SRC)
    p,i=ct.c_void_p,ct.c_int
    dll.shore.argtypes=[p,p,i,p,i]
    dll.shore.restype=i
    if dll.shore_width()!=len(KEYS):
        raise ValueError("記録の幅")
    return dll


def scan(line):
    line=np.ascontiguousarray(line,dtype="<u2")
    if not len(line) or line.ndim!=1 or len(line)>802:
        raise ValueError("棋譜")
    out=np.empty((len(line)*4,len(KEYS)),np.int32)
    n=library().shore(ptr(TRIAL),ptr(line),len(line),ptr(out),out.size)
    if n<0 or n%4:
        raise ValueError(("局面の不一致",n))
    a=out[:n].copy()
    if (np.diff(a[:,C["wins"]].reshape(-1,4),axis=1)>0).any():
        raise ValueError("勝ちの数")
    return a


def describe(rows,n):
    c=C
    first=rows[rows[:,c["wins"]]>0]
    first=first[np.unique(first[:,-1],return_index=True)[1]]
    prev=first[first[:,c["prev"]]==1]
    actual=rows[rows[:,c["actual"]]==1]
    return dict(games=n,positions=len(rows),points=int(rows[:,c["sites"]].sum()),
                legal=int(rows[:,c["offer"]].sum()),open=int((rows[:,c["offer"]]>0).sum()),
                actions=int(rows[:,c["wins"]].sum()),contexts=int((rows[:,c["wins"]]>0).sum()),
                opportunities=len(first),firstBlack=int(first[:,c["side"]].sum()),
                early=int((first[:,c["ply"]]<=20).sum()),sample=len(prev),
                avoid=int((prev[:,c["avoid"]]>0).sum()),preempt=int((prev[:,c["preempt"]]>0).sum()),
                anyEscape=int(((prev[:,c["avoid"]]+prev[:,c["preempt"]])>0).sum()),
                otherEnd=int((prev[:,c["ends"]]>0).sum()),
                withPass=int((first[:,c["example"]]==PASS).sum()),
                widths=dict(Counter(map(int,first[:,c["width"]]))),
                firstTaken=int(first[:,c["actual"]].sum()),anyTaken=len(actual),
                sparse=int((first[:,c["empty"]]>=30).sum()),
                turns=list(map(int,first[:,c["ply"]][:32])))


def accepts(k,u,tag):
    if tag=="pure" and k not in ("v13","wave"):
        return False
    return all(u.get(a,0)==V13[a] for a in
               "order kingp kpass changes again right1 right2 limit1 hold1 safe revkomi".split())


def analyze(tag,report):
    tic=time.time()
    inputs={}
    total=0
    entries=[]
    proofs=[]
    paths=sorted((STORE/tag).glob("*.npz"))
    if not paths:
        raise ValueError(tag)
    nskip=0
    for file,p in enumerate(paths):
        check_stop()
        cfg,x,lines=read(p)
        inputs[p.name]=sha(p)
        keys=list(cfg["rules"])
        keep={i for i,k in enumerate(keys) if accepts(k,cfg["rules"][k],tag)}
        samples=[int(i) for i in np.flatnonzero(x[:,1]==GO) if int(x[i,0]) in keep]
        folder=DIR/tag/SRC
        path=folder/p.name
        if not samples:continue
        conditions=dict(src=SRC,rule=TRIAL.tolist(),file=inputs[p.name],ids=samples)
        if not path.exists():
            rows=[]
            for j,i in enumerate(samples):
                if j%100==0:check_stop()
                r=scan(lines[i])
                rows.append(np.column_stack((r,np.full(len(r),j,np.int32))))
            save(path,cfg=json.dumps(conditions),x=np.concatenate(rows))
        with np.load(path,allow_pickle=False) as z:
            if json.loads(str(z["cfg"]))!=conditions:raise ValueError("測定条件が不一致")
            a=z["x"]
        if not np.array_equal(np.unique(a[:,-1]),np.arange(len(samples))):
            raise ValueError("検査できなかった対局")
        nskip+=int((a[:,C["ply"]]>396).sum()//4)
        for row in a[(a[:,C["wins"]]>0)&(a[:,C["threshold"]]==4)]:
            i=samples[int(row[-1])]
            steps=lines[i]
            prefix=steps[steps<KEEP][:int(row[C["ply"]])-1].tolist()
            proofs.append(dict(file=file,row=i,key=keys[int(x[i,0])],moves=prefix,**dict(zip(KEYS,map(int,row)))))
        a[:,-1]+=total
        entries.append(a)
        total+=len(samples)
        print(tag,file+1,total,len(proofs),round(time.time()-tic,1),flush=True)
    a=np.concatenate(entries)
    stats={h:describe(a[a[:,C["threshold"]]==h],total) for h in range(4,8)}
    data=dict(inputs=inputs,code=SRC,rule=TRIAL.tolist(),games=total,beyond=nskip,results=stats,examples=proofs)
    for h,t in stats.items():
        print(h,*(t[k] for k in ("games","contexts","opportunities","firstTaken","avoid","preempt")))
    if report:
        store("shore-"+tag,data)
    return data


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    low_priority()
    for tag in args.tags:
        analyze(tag,args.report)
