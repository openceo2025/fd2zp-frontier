"""既存の棋譜を重複させずに王の継承を追試。3手、5手と終局までの3段階。"""
import argparse
import hashlib
import json

import numpy as np

from .arena import read, STORE, V13, save
from .door import sources, variants
from .evidence import store
from .rights import shape, prove, source
from .train import check_stop, low_priority


def rules_to_test(tag):
    tests=[(k,3) for k in range(1,9)] if tag=="pure" else [(3,3),(2,3),(4,3),(8,3),(3,5)]
    return {f"k{k}h{h}":dict(crown=k,hold2=h) for k,h in tests}


def unique(records,seen):
    added=[]
    old=0
    kept=set()
    for row in records:
        key=np.array(row[3],"<u2").tobytes()
        if key in seen:
            old+=1
        elif key not in kept:
            added.append(row)
            kept.add(key)
    seen.update(kept)
    return added,dict(total=len(records),repeatEarlier=old,repeatHere=len(records)-old-len(added),
                      retained=len(added))


def take(tag):
    paths=sorted((STORE/tag).glob("*.npz"))
    cfg,_,_=read(paths[0])
    if tag=="pure":
        keys=["v13","wave"]
    else:
        keys=[k for k,x in cfg["rules"].items() if x["order"]==1 and x["hold1"]==0 and x["safe"]==6
              and x["changes"]==2 and x["kingp"]==8 and x["kpass"]==1]
    m,_,rows=sources(tag,keys)
    return dict(inputs=m,keys=keys),rows


def decision(a):
    lo,hi=shape(a)["3"]["bounds"][1]
    return dict(n=len(a),guaranteed=lo,possible=hi,
                rate=lo/len(a),passes=bool(lo>=len(a)*.995),
                examples=list(map(int,np.flatnonzero(a[:,1]==0)[:8])),
                unresolved=int((a[:,8]<0).sum()),canDenyAndWin=int((a[:,8]==0).sum()))


def evaluate(tag,earlier,seen,budget,report):
    if tag in earlier:
        raise ValueError("標本の重複")
    m,records=take(tag)
    rr,counts=unique(records,seen)
    if tag=="pure":
        rr=records
    print(tag,counts,flush=True)
    testset=rules_to_test(tag)
    settings=variants(V13,testset)
    doc=dict(hash=source(),previous=earlier,meta=m,budget=budget,sample=counts,results={})
    if not rr:
        raise ValueError("追加の棋譜なし")
    mark=hashlib.sha256(json.dumps(doc,sort_keys=True).encode()).hexdigest()
    folder=STORE.parent/"entry"/tag/mark
    for name,ru in settings.items():
        data=[]
        for i in range(0,len(rr),200):
            part=rr[i:i+200]
            check_stop()
            path=folder/f"{name}_{i:05d}.npz"
            cfg=dict(rule=ru.tolist(),ids=[list(r[:2]) for r in part],hash=mark)
            if not path.exists():
                a=np.array([prove(ru,r[3],budget) for r in part])
                save(path,cfg=json.dumps(cfg),x=a)
            with np.load(path,allow_pickle=False) as z:
                a=z["x"]
                if json.loads(str(z["cfg"]))!=cfg or a.shape!=(len(part),10):
                    raise ValueError("標本が異なります")
                data.extend(a)
        a=np.array(data)
        def ref(i):
            j,k,label,steps,_=rr[i]
            return dict(index=int(i),file=j,row=k,sourceRule=label,moves=steps.tolist())
        value=decision(a)
        result=dict(rule=testset[name],stats=shape(a),decision=value,work=int(a[:,9].sum()),
                    missed=[ref(i) for i in value["examples"]],
                    winningBlocks=[ref(i) for i in np.flatnonzero(a[:,8]==0)[:10]],
                    never=[ref(i) for i in np.flatnonzero(a[:,6]==0)[:4]])
        print(name,value["guaranteed"],result["stats"]["full"]["bounds"],flush=True)
        doc["results"][name]=result
    if report:
        store("entry-"+tag,doc)
    return m


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--budget",type=int,default=8192)
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    if args.tags[0]!="pure":
        p.error("先頭はpure")
    low_priority()
    old={}
    seen=set()
    for tag in args.tags:
        old[tag]=evaluate(tag,old.copy(),seen,args.budget,args.report)
