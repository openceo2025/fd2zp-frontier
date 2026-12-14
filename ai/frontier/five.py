"""変更で王手をかけ、相手の全応手に3〜5手で詰ます。3手で詰む別解も排除する。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import time

import numpy as np

from .arena import STORE, read, sha
from .core import GO, REV, TO, ROOT, State, lib, ptr, rules
from .measure import C
from .tactics import mates
from .train import check_stop, low_priority

REPORT=ROOT/"reports"/"frontier-next"


def follow(s,m):
    if m not in s.moves():raise ValueError((s.info(),m))
    t=s.copy()
    t.apply(m)
    return t


def verify(s,tree):
    data=iter(tree)
    first,side=next(data),s.info()["turn"]
    t=follow(follow(s,first),TO)
    n=next(data)
    if n!=len(t.moves()) or not 1<=n<=3:raise ValueError(n)
    mated=lambda x:x.info()["winner"]==side and x.info()["reason"]==2
    defenses=[]
    unique=set()
    ends=[]
    depth=3
    for expected in t.moves():
        r,a,k=next(data),next(data),next(data)
        if expected!=r:raise ValueError("第2手")
        u=follow(follow(t,r),a)
        unique.add(a)
        if not k:
            if not mated(u):raise ValueError("3手詰み")
            ends.append(a)
            defenses.append(0)
            continue
        depth=5
        if k!=len(u.moves()) or not 1<=k<=4:raise ValueError(k)
        defenses.append(k)
        for also in u.moves():
            q,w=next(data),next(data)
            if q!=also or not mated(follow(follow(u,q),w)):raise ValueError("5手詰み")
            ends.append(w)
    if next(data,None) is not None or depth!=5:raise ValueError("長さ不正")
    return dict(replies=defenses,different_attacks=len(unique),finishes=len(ends),
                promotions=[a>>12&7 for a in ends if a>>12])


def witness(s):
    out=np.empty(35,np.int32)
    n=lib.st_five(s.h,ptr(out))
    if not n or mates(s):return None
    tree=out[:n].tolist()
    return dict(tree=tree,**verify(s,tree))


def scan(job):
    line,r,source,index,row=job
    s=State(GO,r)
    record=None
    reached=0
    holder=None
    for i,step in enumerate(line):
        v=s.info()
        if v["phase"]==3:break
        if v["phase"]==2 and v["mode"]==REV and v["stage"]==0:
            reached=1
            if v["turn"]==holder:
                q=witness(s)
                if q:
                    history=line[:i]
                    outcome=None if row[C["reason"]]==9 else (1 if holder==1 else -1)*int(row[C["result"]])
                    record=dict(source=source,index=index,prefix=history.tolist(),
                                history=hashlib.sha256(history.tobytes()).hexdigest(),side=holder,
                                ply=v["ply"]+1,local=v["phasePly"]+1,actual=int(step),
                                switched=bool(i+1<len(line) and line[i+1]==TO),
                                result=outcome,**q)
                    break
        if v["stage"]==1 and step==TO+REV:holder=v["turn"]^1
        s.apply(step)
    return reached,record


def collect(tag,key,threads=2):
    started=time.monotonic()
    inputs={}
    tasks=[]
    spec=None
    with ThreadPoolExecutor(threads) as pool:
        for path in sorted((STORE/tag).glob("*.npz")):
            check_stop()
            cfg,x,lines=read(path)
            rule=cfg["rules"][key]
            if spec is None:spec=rule
            if spec!=rule or rule["order"]!=1 or rule["right2"]!=3:raise ValueError("rule")
            r=rules(**rule)
            inputs[path.name]=sha(path)
            j=list(cfg["rules"]).index(key)
            ids=np.flatnonzero((x[:,0]==j)&(x[:,1]==GO))
            tasks.extend(pool.submit(scan,(lines[i],r,path.name,int(i),x[i])) for i in ids)
        if not tasks:raise ValueError("no games")
        got=0
        cases=[]
        for i,f in enumerate(tasks):
            reached,case=f.result()
            got+=reached
            if case:cases.append(case)
            if (i+1)%300==0:print(key,i+1,len(cases),round(time.monotonic()-started,1),flush=True)
    return dict(source=tag,variant=key,rule=spec,games=len(tasks),reached=got,found=len(cases),
                unique=len({q["history"] for q in cases}),
                multiple=sum(len(q["replies"])>1 for q in cases),
                witness_moves_differ=sum(q["different_attacks"]>1 for q in cases),
                played=sum(q["actual"]==q["tree"][0] and q["switched"] for q in cases),
                files=inputs,cases=cases)


def main():
    low_priority()
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    for k in o.keys:
        info=collect(o.tag,k,o.threads)
        print({n:v for n,v in info.items() if n not in ("files","cases","rule")},flush=True)
        if o.report:
            path=REPORT/f"five-{o.tag}-{k}.json"
            if path.exists():
                if json.loads(path.read_text(encoding="utf8"))!=info:raise ValueError("報告済み")
            else:
                path.write_text(json.dumps(info,allow_nan=False,separators=(",",":"))+"\n",encoding="utf8")


if __name__=="__main__":main()
