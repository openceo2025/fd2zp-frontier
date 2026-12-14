"""変更できた同一局面で切る、持つ、失うの三通りを実際に指す。A/B/Cは同一のAIと探索量で比較。
例: python -m frontier.coexist frontier.branches v13-ref baseline v13 --n 900
"""
import argparse
import json
import os
from pathlib import Path
import time

import numpy as np

from .arena import STORE,prepare,sha,pack,save,read,VERSIONS,FEATURES
from .balance import clustered_moments
from .core import ROOT,State,KEEP,TO,lib,ptr,rules,guard
from .insight import E,EVENT,data
from .measure import C
from .net import fast,load
from .play import Runner
from .train import check_stop

BASE=ROOT/"data"/"branches"


def choose(o):
    samples=[]
    manifest=[]
    for i,(path,cfg,x,lines,y,e) in enumerate(data(o.source)):
        manifest.append(dict(file=path.name,sha256=sha(path)))
        index=list(cfg["rules"]).index(o.variant)
        selected=e[:,E["sample"]]==1
        if o.discover:
            delta=e[:,E["now0"]:E["now5"]+1]-e[:,E["hold0"]:E["hold5"]+1]
            selected=(e[:,E["actual"]]==1)&(delta[:,0]<.05)&(delta[:,1:]>=.10).any(1)
        for v in e[selected]:
            j=int(v[E["game"]])
            if x[j,0]!=index or x[j,C["reason"]]==9:
                continue
            if o.phase and v[E["phase"]]!=o.phase:
                continue
            line=lines[j][:int(v[E["token"]])]
            samples.append((i,cfg["rules"][o.variant],v,line))
    if not samples:
        raise ValueError("比較できる局面なし")
    ids=np.random.default_rng(o.seed).permutation(len(samples))[:o.n]
    return [samples[i] for i in ids],manifest,len(samples)


def check(rule,line,row,n,drop):
    s=State(int(row[C["start"]]),rules(**rule))
    for j,m in enumerate(line):
        if j==n and drop>=0 and not lib.st_drop(s.h,int(drop)):
            raise ValueError("権利の取り消しに失敗")
        if m not in s.moves():
            raise ValueError(("違法手",int(m),s.info(),j))
        s.apply(m)
    info=s.info()
    value=0 if info["winner"]==2 else 1 if info["first"]==info["winner"] else -1
    if info["stage"]!=2 or info["reason"]!=row[C["reason"]] or value!=row[C["result"]]:
        raise ValueError(("終局不一致",row,info))


def run(samples,spec,nets):
    jobs,lines,salts,drop=[],[],[],[]
    for i,(_,r,v,start) in enumerate(samples):
        mode,side=int(v[E["start"]]),int(v[E["side"]])
        for action in range(3):
            salt=i+1
            ru=rules(**r)
            ru[23]=VERSIONS[spec.get("features","cycle-1")]
            jobs.append((ru,i*3+action,mode,int(side==int(mode!=0))))
            lines.append(np.append(start,np.uint16(TO+int(v[E["target"]]) if action==0 else KEEP)))
            salts.append(salt)
            drop.append(side if action==2 else -1)
    seed=spec["seed"]
    r=Runner(2*min(1536,max(96,(len(jobs)+1)//2)),2,int(os.getenv("FRONTIER_THREADS",12)),seed)
    lib.fr_research(r.h,seed)
    r.config(sims=spec["sims"],noise_plies=0,noise=0,nets=(0,len(nets)-1),keep=1,judge=3 if spec["teachers"] else 0,
             consult=3 if spec["teachers"] else 0,effort=(2000,6,1),max_ply=0)
    r.jobs(jobs,loop=False)
    r.prefixes(lines,salts,drop)
    x=r.run_all(nets,log=150)
    if spec["teachers"]:
        x=r.verdicts(x,effort=(20000,10,16),play=(5000,8,4))
    else:
        x[:,C["judged"]]=np.nan
    order=x[:,C["job"]].argsort()
    x=x[order]
    if not np.array_equal(x[:,C["job"]],np.arange(len(jobs))):
        raise ValueError("欠測")
    records=[r.line(int(j)) for j in order]
    for i,line in enumerate(records):
        if not np.array_equal(line[:len(lines[i])],lines[i]):
            raise ValueError(("局面が一致しません",i))
        if i<24 or i>=len(records)-24:
            check(samples[i//3][1],line,x[i],len(lines[i]),drop[i])
    counts=np.zeros(2,np.uint64)
    lib.ma_count(ptr(counts))
    if counts[1]:
        raise ValueError(("手本のエラー",counts))
    return dict(x=x,events=np.stack([v[2] for v in samples]),schema=EVENT,
                sources=np.array([v[0] for v in samples]),calls=counts,evals=r.evals,**pack(records))


def compare(pts,groups):
    if not len(pts):
        return dict(n=0)
    # 同じ元対局で2度測った場合を考慮した平均の標準誤差（対局をクラスターとする）。
    def interval(a):
        return clustered_moments(a,groups)
    a,b,c=pts.T
    return dict(n=len(a),games=len(np.unique(groups)),play=interval(a),keep=interval(b),lose=interval(c),
                now=interval(a-b),later=interval(b-c),total=interval(a-c),
                flips=int(((a==1)&(b==0)).sum()),backfires=int(((a==0)&(b==1)).sum()),
                helped=int((a>b).sum()),hurt=int((a<b).sum()),same=int((a==b).sum()),
                saving_wins=int(((b==1)&(c==0)).sum()),
                harmed_by_saving=int(((b==0)&(c==1)).sum()))


def shallow(gap,actual,pts,groups):
    """短い読みで選んだ判断を、より重いAIが指し切った得点と照合。分岐後の勝者は選択に使わない。"""
    out={}
    a,b,c=pts.T
    surface=gap[:,0]>=.1
    current=np.where(surface,a,b)
    for j,label in enumerate(("0","2","3","5")):
        take=gap[:,j]>=.1
        noticed=(gap[:,0]<.05)&take
        score=np.where(take,a,b)
        out[label]=dict(switches=int(take.sum()),score=clustered_moments(score,groups),
                        over_surface=clustered_moments(score-current,groups),
                        over_no_option=clustered_moments(score-c,groups),
                        over_recorded=clustered_moments(score-np.where(actual,a,b),groups),
                        newly_seen=compare(pts[noticed],groups[noticed]))
    return out


def stats(tag):
    shards=[]
    for path in sorted((BASE/tag).glob("*.npz")):
        with np.load(path,allow_pickle=False) as f:
            meta=json.loads(str(f["cfg"]))
            x,e,source=f["x"],f["events"],f["sources"]
            scores=(np.where(x[:,2],x[:,3],-x[:,3]).reshape(-1,3).astype(float)+1)/2
            done=(x[:,C["reason"]].reshape(-1,3)!=9).all(1)
            group=(source.astype(np.int64)<<32)+e[:,E["game"]].astype(np.int64)
            shards.append((e,scores,group,done))
    e,scores,group,done=[np.concatenate(a) for a in zip(*shards)]
    take=lambda mask: compare(scores[done&mask],group[done&mask])
    risk=e[:,E["positional"]]
    low,high=risk<=.35,risk>=.65
    bands=np.digitize(e[:,E["local"]],[16,31])
    since=e[:,E["phase"]]
    gap=e[:,E["now0"]:E["now5"]+1]-e[:,E["hold0"]:E["hold5"]+1]
    visible=(gap[:,0]<.05)&(gap[:,3]>=.10)
    retained=take(visible)
    policy=shallow(gap[done],e[done,E["actual"]]>0,scores[done],group[done])
    decisions=e[:,E["actual"]]>0
    return dict(trials=len(e),cut=int((~done).sum()),settings=meta,all=take(done),behind=take(low),ahead=take(high),
                policy=policy,used_behind=take(decisions&low),held_behind=take(~decisions&low),
                used_ahead=take(decisions&high),held_ahead=take(~decisions&high),
                mode_timing=[[take((e[:,E["mode"]]==m)&(bands==k)&low) for k in range(3)] for m in range(3)],
                even=take(~high&~low),observed=take(e[:,E["actual"]]==1),passed=take(e[:,E["actual"]]==0),
                revealed=retained,by_start=[take(e[:,E["start"]]==i) for i in range(3)],
                by_mode=[take(e[:,E["mode"]]==i) for i in range(3)],timing=[take(bands==k) for k in range(3)],
                below_by_time=[take(low&(bands==k)) for k in range(3)],
                by_phase=[dict(all=take(since==p),behind=take((since==p)&low),ahead=take((since==p)&high),
                               earlier=[take((since==p)&(bands==k)&low) for k in range(3)]) for p in (1,2)])


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("source")
    p.add_argument("variant")
    p.add_argument("--net",default="main/check5")
    p.add_argument("--opponent")
    p.add_argument("--n",type=int,default=1200)
    p.add_argument("--per",type=int,default=1000)
    p.add_argument("--sims",type=int,default=24)
    p.add_argument("--phase",type=int,default=0)
    p.add_argument("--seed",type=int,default=79111)
    p.add_argument("--teachers",action="store_true")
    p.add_argument("--discover",action="store_true")
    o=p.parse_args()
    prepare()
    pop,source,eligible=choose(o)
    initial=BASE/o.tag/"000000.npz"
    features=read(initial)[0].get("features") if initial.exists() else FEATURES
    models=[ROOT/"models"/(name+".pt") for name in (o.net,o.opponent) if name]
    nets=[fast(load(p)[0]) for p in models]
    print("対象",eligible,"抽出",len(pop),flush=True)
    for i in range(0,len(pop),o.per):
        check_stop()
        path=BASE/o.tag/f"{i:06d}.npz"
        spec=dict(**vars(o),manifest=source,checkpoints=[sha(p) for p in models],available=eligible,total=len(pop))
        if features is not None:
            spec["features"]=features
        spec.update(seed=o.seed+i,offset=i)
        if path.exists():
            old=read(path)[0]
            if any(old[k]!=v for k,v in spec.items()):
                raise ValueError("条件の不一致")
            continue
        t=time.monotonic()
        d=run(pop[i:i+o.per],spec,nets)
        spec.update(seconds=time.monotonic()-t,dll=Path(lib._name).name)
        save(path,cfg=json.dumps(spec,ensure_ascii=False),**d)
        print(path.name,len(d["x"]),round(spec["seconds"],2),"seconds",flush=True)
    report=stats(o.tag)
    (BASE/o.tag/"results.json").write_text(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False),encoding="utf-8")
    for name in ("all","behind","ahead","even","observed","passed","revealed"):
        v=report[name]
        print(name,v["n"],[round(v[a]["value"]*100,2) for a in ("play","keep","lose","now","later")] if v["n"] else [])


if __name__=="__main__":
    guard(main)
