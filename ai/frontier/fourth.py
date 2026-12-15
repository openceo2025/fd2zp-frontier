"""同じリバーシの第4手、宣言だけ変えて再開する。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import time

import numpy as np

from .arena import pack,read,save,sha
from .core import KEEP,TO,REV,State,rules
from .design import deuce
from .evidence import store
from .reader import DATA,WIDTH,fingerprint,library,match,replay
from .train import check_stop,low_priority

SEED=51733241
N=32
SPEC=deuce()["k3h3"]


def sources():
    ru=rules(**SPEC)
    positions={}
    files={}
    for d in (3,5):
        p=DATA/"adjacent"/f"k3h3-{d}-{d}.npz"
        files[p.name]=sha(p)
        cfg,x,lines=read(p)
        if (cfg["rules"]!=SPEC or cfg["version"]!=fingerprint() or cfg["n"]!=128 or
            cfg["width"]!=WIDTH or cfg["varied"]!=10):
            raise ValueError("親の比較条件が違います")
        ids=np.flatnonzero(x[:,0]==REV)
        if len(ids)!=128:raise ValueError("件数")
        for i in ids:
            line=lines[i]
            pos=int(np.flatnonzero(line<KEEP)[3])+1
            k=tuple(map(int,line[:pos]))
            if k not in positions:
                t=State(REV,ru)
                for v in k:
                    if v not in t.moves():raise ValueError("不正な手順")
                    t.apply(v)
                if set(t.moves())!={KEEP,TO} or t.info()["turn"]!=0:
                    raise ValueError("白の宣言でない")
                positions[k]=dict(prefix=list(k),n3=0,n5=0,used=0)
            item=positions[k]
            item[f"n{d}"]+=1
            item["used"]+=int(line[pos]==TO)
    if len(positions)!=29:raise ValueError("異なる観測標本")
    return files,list(positions.values())


def new_game(ru,prefix,d,job):
    i,f,seed=job
    first=prefix+[TO if f else KEEP]
    info,line=match(ru,REV,first,d,d,WIDTH,10,seed)
    winner,reason,ply,final,phases,t1,t2,nodes=info
    black=.5 if winner==2 else float(winner==1)
    return [REV,d,d,black,reason,ply,final,phases,t1,t2,nodes,seed],first+line


def one(index,item,ru,d,workers,verify):
    jobs=[(i,f,SEED+index*1000+i) for i in range(N) for f in (0,1)]
    cfg=dict(version=fingerprint(),rules=SPEC,prefix=item["prefix"],width=WIDTH,varied=10,jobs=jobs,d=d)
    p=DATA/"fourth"/f"{index:02}-{d}.npz"
    if not p.exists():
        games=list(workers.map(lambda j:new_game(ru,item["prefix"],d,j),jobs))
        save(p,cfg=json.dumps(cfg),x=np.array([g[0] for g in games]),**pack([g[1] for g in games]))
    meta,x,lines=read(p)
    if meta!=json.loads(json.dumps(cfg)) or len(x)!=len(jobs):
        raise ValueError("記録の形式")
    for (i,f,seed),row,line in zip(jobs,x,lines,strict=True):
        prefix=item["prefix"]+[TO if f else KEEP]
        if (line[:len(prefix)].tolist()!=prefix or list(row[:3])!=[REV,d,d] or
            int(row[-1])!=seed or len(line)<=len(prefix)):
            raise ValueError("対応が壊れています")
        if verify:replay(ru,row,line)
    y=(1-x[:,3]).reshape(N,2)
    bad=x[:,4].reshape(N,2)==9
    return dict(file=sha(p),n=N,cut=bad.sum(axis=0).tolist(),
                unique=[len({line.tobytes() for line in lines[f::2]}) for f in range(2)],
                common=int((~bad.any(axis=1)).sum()),white=y.tolist(),missing=bad.tolist(),
                finals=[[int((x[f::2,6]==m).sum()) for m in range(3)] for f in range(2)])


def metrics(rows,depth,weights):
    w=np.asarray(weights,dtype=float)
    if (w<0).any() or w.sum()<=0 or len(w)!=len(rows):raise ValueError("重み")
    w/=w.sum()
    y=np.array([r[str(depth)]["white"] for r in rows])
    missing=np.array([r[str(depth)]["missing"] for r in rows],bool)
    ok=~missing.any(axis=2)
    n=ok.sum(axis=1)
    if (n[w>0]==0).any():raise ValueError("完走不足")
    mean=(y*ok[:,:,None]).sum(axis=1)/np.maximum(n,1)[:,None]
    delta=mean[:,1]-mean[:,0]
    p=w@mean
    def bound(maximize):
        extremes=np.array([0.,1.]) if maximize else np.array([1.,0.])
        v=np.where(missing,extremes,y).mean(axis=1)
        return float(w@(v[:,1]-v[:,0]))
    return dict(positions=int((w>0).sum()),hold=float(p[0]),use=float(p[1]),value=float(p[1]-p[0]),
                bounds=[bound(False),bound(True)],positive=float(w@(delta>0)),negative=float(w@(delta<0)),
                byPosition=delta.tolist())


def run(threads,report,verify):
    if report and not verify:raise ValueError("保存の前に棋譜を再生してください")
    files,items=sources()
    ru=rules(**SPEC)
    library()
    started=time.time()
    with ThreadPoolExecutor(threads) as pool:
        for i,item in enumerate(items):
            for d in (3,5):
                check_stop()
                item[str(d)]=one(i,item,ru,d,pool,verify)
            print(i+1,len(items),round(time.time()-started,1),flush=True)
    summary={}
    for d in (3,5):
        t={k:metrics(items,d,w) for k,w in (("equal",[1]*len(items)),("from3",[r["n3"] for r in items]),
                                          ("from5",[r["n5"] for r in items]))}
        print(d,*(tuple(round(v[k]*100,1) for k in ("hold","use","value")) for v in t.values()))
        summary[str(d)]=t
    if report:
        store("fourth-k3h3",dict(files=files,params=SPEC,reader=fingerprint(),n=N,seed=SEED,
                               width=WIDTH,summary=summary,observations=items))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2,choices=range(1,5))
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    args=p.parse_args()
    low_priority()
    run(args.threads,args.report,args.verify)
