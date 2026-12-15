"""通る順番が固定なので、各開始で到達しない種目の解禁条件は対局に影響しない。

同じ腕を何十回も再利用して標本数を増やさない。組合せを決め、別の乱数で指す。
FRONTIER_TWIN=1 python -m frontier.route_plan --run --report
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from itertools import product
import json
import time

import numpy as np

from .arena import pack,read,save
from .core import CHESS,GO,REV,ROOT,TWIN,rules,rules_dict
from .evidence import store
from .reader import DATA,WIDTH,DEPTHS,library,game_seed,complete,fingerprint,replay
from .train import low_priority,check_stop
from .twin_build import plan as pairs,headers,export
from .one_build import plan as one


SEED=3827411
N=240
FOLDER=DATA/"routes"
BASE=["v13","wave","reply15f4","plus3-q"]
PRIMARY="mh23c13k25"
FIXED=[PRIMARY,"ah23c13k25"]


def plan():
    """1案の開始別の構成。通常の手数、最低枚数、コミは3種とも変えない。"""
    tw=pairs()
    beta=tw["wave"]
    out={"v13":[one()["v13"]]*3,"wave":[beta]*3,
         "reply15f4":[dict(beta,hold2=15,crown=8,spark=4,response=1)]*3,
         "plus3-q":[tw["plus3-q"]]*3}
    for kind,take,h,c,k in product(("m","a"),("","r"),(15,23),(8,13),(2.,2.5)):
        label=f"{kind}{take}h{h}c{c}k{round(k*10)}"
        basic=dict(beta,hold2=h,crown=c,komi=k)
        outside=dict(basic,spark=4,response=1) if take else basic
        # 「3手目から」は、2番目のリバーシでしか有効にならない。
        inside=dict(basic,even_from=3,count_test=6 if kind=="m" else 3,quiet_king=True)
        out[label]=[outside,inside,outside]
    if len(out)!=36:raise ValueError("組合せ数")
    return out


def identifier(x):
    return hashlib.sha256(json.dumps(x,sort_keys=True).encode()).hexdigest()[:16]


def routes():
    if not TWIN:raise ValueError("FRONTIER_TWIN=1 required")
    cards={}
    jobs={}
    for key,route in plan().items():
        parts=[]
        for mode,spec in enumerate(route):
            ru=rules(**spec)
            if not np.array_equal(ru,rules(**rules_dict(ru))):
                raise ValueError(("往復で条件が変化",key))
            code=str(mode)+"-"+identifier(spec)
            if code in jobs and jobs[code]!=(mode,spec):raise ValueError("設定ハッシュ")
            jobs[code]=(mode,spec)
            parts.append(code)
        cards[key]=parts
    return cards,jobs


def read_arm(mode,spec,d,code,version,pool):
    ru=rules(**spec)
    path=FOLDER/(code+"-"+str(d)+".npz")
    cfg=dict(reader=version,rule=spec,mode=mode,width=WIDTH,depth=d,noise=10,n=N,seed=SEED)
    seeds=[game_seed(SEED,mode,d,d,i) for i in range(N)]
    check_stop()
    if not path.exists():
        if pool is None:raise FileNotFoundError(path)
        games=list(pool.map(lambda s:complete(ru,mode,d,d,s),seeds))
        save(path,cfg=json.dumps(cfg),x=np.array([t[0] for t in games]),**pack([t[1]for t in games]))
    settings,x,lines=read(path)
    if (settings!=cfg or len(x)!=N or len(lines)!=N or
          not np.array_equal(x[:,-1],seeds) or not (x[:,:3]==[mode,d,d]).all()):
        raise ValueError("条件、番号、座席を確認")
    for row,line in zip(x,lines,strict=True):
        replay(ru,row,line)
    return x,hashlib.sha256(path.read_bytes()).hexdigest()


def measure(x):
    first=[]
    lo=[]
    hi=[]
    completed=x[:,4]!=9
    for i in (CHESS,GO,REV):
        mode=x[:,0]==i
        wins=float(x[completed&mode,3].sum())
        n=int(mode.sum())
        unknown=int((mode&~completed).sum())
        first.append((wins+unknown*.5)/n)
        lo.append(wins/n)
        hi.append((wins+unknown)/n)
    finals=[float(np.sum((x[:,6]==i)&completed))/len(x) for i in range(3)]
    gap=max(hi[i]-lo[j] for i in range(3) for j in range(3) if i!=j)
    miss=max(.47-min(lo),max(hi)-.53,gap-.03,.2-min(finals))
    return dict(games=len(x),cut=int(sum(~completed)),first=first,limits=[lo,hi],finals=finals,
                gap=max(first)-min(first),gap_upper=gap,excess=round(miss,9),point=miss<=1e-10,
                switched=[float(np.mean(x[:,7]==i)) for i in (1,2,3)],
                median=[float(np.median(x[x[:,0]==i,5])) for i in range(3)])


def collect(cards,records):
    results={}
    for name,parts in cards.items():
        rows={d:np.concatenate([records[k,d]for k in parts])for d in DEPTHS}
        by_depth={str(d):measure(x) for d,x in rows.items()}
        worst=max(v["excess"]for v in by_depth.values())
        merged=measure(np.concatenate(list(rows.values())))
        results[name]=dict(worst=worst,depth=by_depth,merged=merged)
        if merged["point"] or name in FIXED+BASE:
            print(name, np.round(np.array(merged["first"])*100,2),round(100*merged["gap"],2),
                  np.round(np.array(merged["finals"])*100,2),round(worst*100,2),flush=True)
    selected=list(FIXED)
    for group in ("mh","mrh","ah","arh"):
        rest=(k for k in results if k.startswith(group) and k not in selected)
        selected.append(min(rest,key=lambda k:(results[k]["worst"],results[k]["merged"]["excess"],k)))
    return results,selected


def run(threads,report,play):
    cards,jobs=routes()
    version=[fingerprint(),headers().name]
    print("plans",len(cards),"arms",len(jobs),"actual games",len(jobs)*len(DEPTHS)*N,version,flush=True)
    records={}
    digests={}
    library()
    t=time.time()
    with ThreadPoolExecutor(threads) as pool:
        for i,(key,(mode,spec)) in enumerate(jobs.items()):
            for d in DEPTHS:
                records[key,d],digests[key+"-"+str(d)]=read_arm(mode,spec,d,key,version,pool if play else None)
            print(f"arm {i+1}/{len(jobs)} {key}  {time.time()-t:.1f}s",flush=True)
    results,selected=collect(cards,records)
    print("selected",selected)
    if report:
        store("route-reader",dict(lookup=cards,arms=jobs,versions=version,digests=digests,n=N,
             seed=SEED,depths=DEPTHS,games=len(jobs)*len(DEPTHS)*N,results=results,selected=selected))
        specs=plan()
        export("route-choices",{k:specs[k] for k in BASE+selected})


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--run",action="store_true")
    p.add_argument("--report",action="store_true")
    p.add_argument("--threads",type=int,choices=range(1,6),default=3)
    opts=p.parse_args()
    low_priority()
    if opts.report or opts.run:run(opts.threads,opts.report,opts.run)
    else:
        cards,jobs=routes()
        print("plans",len(cards),"arms",len(jobs),"games",len(jobs)*len(DEPTHS)*N)
