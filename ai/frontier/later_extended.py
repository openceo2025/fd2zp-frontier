"""一枚返しの未解決局面と、全期間で防がれた局面を再検査する。"""
import argparse
import hashlib
import json
import time

import numpy as np

from .later import (ROOT,GROUPS,SRC,solve,sources,truth,output,cross,store,save,check_stop,low_priority,
                    previous,check)

KEYS=("one3","plus3","open3")
BASE=65536
MORE=4000000


def load(tag,records,key):
    f=ROOT/f"reports/frontier-next/later-{tag}-{BASE}.json"
    info=json.loads(f.read_text(encoding="utf8"))
    path=ROOT/"data/later"/tag/SRC[:12]/str(BASE)/key
    parts=[]
    for name in sorted(path.glob("*.npz")):
        with np.load(name,allow_pickle=False) as p:parts.append(p["x"])
    x=np.concatenate(parts)
    if (len(x)!=len(records) or info["source"]!=SRC or
        info["results"][key]["sha"]!=hashlib.sha256(x.tobytes()).hexdigest()):raise ValueError(tag)
    return x


def run(tag,report=False):
    meta,_,records=sources(tag,GROUPS[tag])
    ref=previous(tag,meta,records)
    data={k:load(tag,records,k) for k in KEYS}
    summary={}
    begin=time.monotonic()
    for key,x in data.items():
        v=truth(x)
        rows=[]
        for j in np.flatnonzero((v<0).any((1,2))|(v[:,-1,2]==0)):
            check_stop()
            line=records[j][3]
            cfg=dict(index=int(j),budget=MORE,key=key,source=SRC,line=line.tolist())
            p=ROOT/"data/later"/tag/SRC[:12]/str(MORE)/key/f"{j:05d}.npz"
            if not p.exists():
                y=solve(key,line,MORE)
                save(p,cfg=json.dumps(cfg),x=y)
            with np.load(p,allow_pickle=False) as f:
                if json.loads(str(f["cfg"]))!=cfg:raise ValueError("別の対局")
                y=f["x"]
            new=truth(y[None,:])[0]
            if ((v[j]!=-1)&(new!=v[j])).any():raise ValueError(("再検査",key,j,v[j],new))
            rows.append(dict(index=int(j),initial=x[j].tolist(),extended=y.tolist()))
            x[j]=y
            print(tag,key,j,new[-1],round(time.monotonic()-begin,1),flush=True)
        check(key,truth(x),ref)
        summary[key]=dict(groups=output(x,list(range(len(x))),records),rows=rows,
                          sha=hashlib.sha256(x.tobytes()).hexdigest())
    cross(data)
    if report:
        store("later-extended-"+tag,dict(inputs=meta,source=SRC,initial=BASE,extended=MORE,
                                        results=summary,order=["yes","no","unknown"]))
        if tag=="pure":
            cases=[]
            a=truth(data["one3"])[:,-1,2]
            b=truth(data["plus3"])[:,-1,2]
            for i in np.flatnonzero((a==0)|(b==0)):
                cases.append(dict(index=int(i),key=records[i][2],line=records[i][3].tolist(),
                                  results={k:truth(x[i:i+1])[0].tolist() for k,x in data.items()}))
            store("later-lines",dict(source=SRC,cases=cases))
    return data,records


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",choices=GROUPS)
    p.add_argument("--report",action="store_true")
    opt=p.parse_args()
    low_priority()
    run(opt.tag,opt.report)
