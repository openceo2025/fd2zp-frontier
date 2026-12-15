"""別のAIが作った囲碁→リバーシの入口を固定し、3手目からの変更に必要な枚数だけを比較する。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import partial
import hashlib
import json
import time

import numpy as np

from .arena import V13,STORE,save
from .entry_study import take,unique
from .evidence import store
from .intro import scan,library,fingerprint,COLS
from .train import check_stop,low_priority

LEVELS=(1,2,3,4,5,6,8,10,13)
OPTIONS={f"k{k}":dict(V13,limit2=0,hold2=3,crown=k) for k in LEVELS}
OPTIONS["both"]=dict(OPTIONS["k3"],nocheck=1)
BASE="k3"


def one(spec,line):
    r=scan(spec,line)
    return [r[k] for k in ("moves","mate","disc","force","win_first")]


def summary(x):
    moves,mate,disc,force,_=x.T
    def count(v):
        return int(np.count_nonzero(v))
    if not ((force<=moves)&(force>=mate)&(force>=disc)&(moves>0)).all():
        raise ValueError("勝ち手の集計")
    mixed=(force>0)&(mate==0)&(disc==0)
    return dict(n=len(x),by_mate=count(mate),by_disc=count(disc),forced=count(force),forced_rate=count(force)/len(x),
                mixed_only=count(mixed),both_routes=count((mate>0)&(disc>0)),one=count(force==1),
                every=count(moves==force),any_narrow=count((force>0)&(force*10<=moves)),
                fraction=float(np.mean(force/moves)),total=int(moves.sum()),win_count=int(force.sum()))


def compare(a,b):
    if a.shape!=b.shape or not np.array_equal(a[:,[0,2]],b[:,[0,2]]):
        raise ValueError("石数の勝ち手が一致しません")
    return dict(lost=int(np.sum((a[:,3]>0)&(b[:,3]==0))),
                added=int(np.sum((a[:,3]==0)&(b[:,3]>0))),
                larger=int(np.sum(b[:,3]>a[:,3])),smaller=int(np.sum(b[:,3]<a[:,3])))


def calculate(tag,previous,seen,threads,report):
    meta,allrows=take(tag)
    records,n=unique(allrows,seen)
    if not records:
        raise ValueError("新たな入口がありません")
    print(tag,n,flush=True)
    digest=hashlib.sha256()
    for item in records:
        digest.update(np.array(item[3],"<u2").tobytes())
    info=dict(source=tag,earlier=previous,inputs=meta,count=n,order=digest.hexdigest(),solver=fingerprint(),
              columns=["moves","mate","disc","force","win_first"],options=OPTIONS)
    mark=hashlib.sha256(json.dumps(info,sort_keys=True).encode()).hexdigest()
    folder=STORE.parent/"intro"/tag/mark
    begin=time.monotonic()
    results={}
    with ThreadPoolExecutor(max_workers=threads) as pool:
        for name,spec in OPTIONS.items():
            values=[]
            for i in range(0,len(records),128):
                check_stop()
                q=records[i:i+128]
                path=folder/f"{name}_{i:05d}.npz"
                cfg=dict(hash=mark,key=name,first=i)
                if not path.exists():
                    rows=np.array(list(pool.map(partial(one,spec),[r[3] for r in q])),np.int32)
                    save(path,cfg=json.dumps(cfg),x=rows)
                with np.load(path,allow_pickle=False) as z:
                    if cfg!=json.loads(str(z["cfg"])) or z["x"].shape!=(len(q),5):
                        raise ValueError(path)
                    values.append(z["x"])
            results[name]=np.vstack(values)
            r=summary(results[name])
            print(tag,name,round(time.monotonic()-begin,1),r["forced"],r["by_mate"],r["mixed_only"],r["every"],flush=True)
    for x,y in zip(LEVELS,LEVELS[1:]):
        a,b=results[f"k{x}"],results[f"k{y}"]
        if compare(a,b)["larger"] or np.any(b[:,1]>a[:,1]):
            raise ValueError("同一の盤で最低枚数だけを上げて勝ち筋が増えました")
    out=dict(info=info,results={k:dict(**summary(v),relative=compare(results[BASE],v)) for k,v in results.items()})
    if report:
        store(f"intro-fixed-{tag}",out)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--threads",type=int,default=1)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if o.tags[0]!="pure" or len(o.tags)!=len(set(o.tags)) or any(not t.replace("-","").isalnum() for t in o.tags):
        raise ValueError("タグの順")
    low_priority()
    library()
    seen=set()
    for i,tag in enumerate(o.tags):
        calculate(tag,o.tags[:i],seen,o.threads,o.report)


if __name__=="__main__":
    main()
