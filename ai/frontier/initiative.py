"""今切るための手を作る、見送る、権利なし、自由。着手前の同一局面から指し切る。
例: python -m frontier.coexist frontier.initiative base-before baseline v13 --n 80
"""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import time

import numpy as np

from .arena import VERSIONS,STORE,prepare,sha,pack,save,read,feature_version
from .balance import moments
from .branches import check
from .core import ROOT,TO,lib,ptr,rules,guard
from .measure import C
from .net import fast,load
from .play import Runner
from .train import check_stop,low_priority

BASE=ROOT/"data"/"initiative"
FIELDS="active side phase mode ply risk window strength due can actual used wait total terminal token game start".split()
I={k:i for i,k in enumerate(FIELDS)}
ACTIONS=("switch","wait","drop","normal")


def scan(rule,start,line):
    buf=np.zeros((len(line),len(FIELDS)-3),np.float32)
    line=np.ascontiguousarray(line,np.uint16)
    fail=lib.fr_premove(ptr(rule),int(start),ptr(line),len(line),ptr(buf))
    if fail:
        raise ValueError(("棋譜が再生できません",fail))
    return buf


def census(source,variant,threads=3,limit=False,seed=0):
    """局・区間・事前の形勢で1つの枠。局ごとに可能だった手番から1つを無作為抽出。"""
    pop=defaultdict(list)
    totals=defaultdict(lambda:dict(active=0,possible=0,times=0,offers=0,
                                  delay=0,declared=0,natural_end=0,forced_only=0))
    rng=np.random.default_rng(seed)
    manifest=[]
    gid=0
    rule=None
    for path in sorted((STORE/source).glob("*.npz")):
        cfg,x,lines=read(path)
        if not rule:
            rule=cfg["rules"][variant]
            if rule["order"]!=1 or rule["right2"]!=3 or rule["right1"]!=2 or rule["changes"]!=2:
                raise ValueError("各自1回・一巡の案のみ")
        if cfg["rules"][variant]!=rule:
            raise ValueError("版が異なります")
        manifest.append(dict(file=path.name,sha256=sha(path)))
        sel=(x[:,0]==list(cfg["rules"]).index(variant))&(x[:,4]!=9)
        indices=np.flatnonzero(sel)
        indices=indices[np.argsort(x[indices,25])]
        ru=rules(**rule)
        def job(j):
            return scan(ru,int(x[j,1]),lines[j])
        with ThreadPoolExecutor(threads) as pool:
            for j,turns in zip(indices,pool.map(job,indices),strict=True):
                gid+=1
                groups=defaultdict(list)
                for z in np.flatnonzero((turns[:,0]>0)&(turns[:,8]==int(limit))):
                    t=turns[z]
                    # 期限の回避は実際に延期と変更を選べる局面だけ。任意の変更と混ぜない。
                    cell=(int(t[2]),int(t[6]),int(t[5])) if not limit else (2,2,int(t[5]))
                    groups[cell].append(z)
                for cell,ids in groups.items():
                    t=turns[ids]
                    ok=(t[:,9]>0)&(t[:,12]>0)
                    d=totals[cell]
                    d["active"]+=1
                    d["possible"]+=int(ok.any())
                    d["times"]+=len(ids)
                    d["offers"]+=int(ok.sum())
                    d["delay"]+=int((ok & (t[:,10]==0) & (t[:,14]==0)).sum())
                    d["declared"]+=int((ok & (t[:,11]>0)).sum())
                    d["natural_end"]+=int((ok & (t[:,14]>0)).sum())
                    d["forced_only"]+=int(((t[:,9]>0)&~ok).sum())
                    if ok.any():
                        pos=int(rng.choice(np.array(ids)[ok]))
                        event=np.array([*turns[pos],pos,gid,x[j,1]],np.float32)
                        pop[cell].append((event,lines[j][:pos],len(manifest)-1,int(x[j,25])))
    if not gid:
        raise ValueError("対局なし")
    if not limit:
        for p in (1,2):
            for w in range(3):
                for k in range(3):
                    _=totals[p,w,k]
    return dict(pop),{"/".join(map(str,k)):v for k,v in sorted(totals.items())},manifest,gid,rule


def sample(o):
    pop,totals,files,games,rule=census(o.source,o.variant,o.threads,o.deadline,o.seed)
    rng=np.random.default_rng(o.seed+20419)
    out=[]
    for k in sorted(pop):
        cells=pop[k]
        out.extend(cells[i] for i in rng.permutation(len(cells))[:o.per_cell])
    rng.shuffle(out)
    if not out:
        raise ValueError("選べる局面なし")
    return out,dict(games=games,totals=totals,manifest=files,rule=rule,features=feature_version(BASE/o.tag))


def run(pop,spec,nets):
    jobs,prefixes,salts,drop=[],[],[],[]
    ru=rules(**spec["rule"])
    ru[23]=VERSIONS[spec.get("features","cycle-1")]
    for j,(v,line,_,_) in enumerate(pop):
        side,start=int(v[I["side"]]),int(v[I["start"]])
        for i,control in enumerate((-2,-3,side,-1)):
            jobs.append((ru,4*j+i,start,int(side==int(start!=0))))
            prefixes.append(line)
            salts.append(spec["offset"]+j+1)
            drop.append(control)
    size=len(jobs)
    if spec["cpu"]:
        from .cpuarena import CpuRunner
        r=CpuRunner(min(192,size),spec["cpu"],spec["seed"])
    else:
        r=Runner(2*min(1536,max(96,(size+1)//2)),2,int(os.getenv("FRONTIER_THREADS",12)),spec["seed"])
    lib.fr_research(r.h,spec["seed"])
    pro=spec["teachers"]
    r.config(sims=spec["sims"],noise_plies=0,noise=0,nets=(0,len(nets)-1),keep=1,judge=3 if pro else 0,
             consult=3 if pro else 0,effort=(2000,6,1),max_ply=0)
    r.jobs(jobs,loop=False)
    r.prefixes(prefixes,salts,drop)
    x=r.run_all(nets,log=150)
    if pro:
        x=r.verdicts(x,effort=(20000,10,16),play=(5000,8,4))
    else:
        x[:,C["judged"]]=np.nan
    ids=x[:,0].argsort()
    x=x[ids]
    if not np.array_equal(x[:,0],np.arange(size)):
        raise ValueError("欠測")
    records=[r.line(int(j)) for j in ids]
    # 局面の一致とその直後の指し方は全枝、終局の再生は各バッチの両端。
    switched=[]
    for i,line in enumerate(records):
        n=len(prefixes[i])
        if len(line)<=n or not np.array_equal(line[:n],prefixes[i]):
            raise ValueError(("局面の不一致",i))
        action=len(line)>n+1 and line[n+1]>=TO
        if i%4!=3 and action!=(i%4==0):
            raise ValueError(("宣言の不一致",i))
        if spec["deadline"] and i%4==1 and len(line)<=n+1:
            raise ValueError("終局は延期に含めない")
        if i<24 or i>=size-24:
            check(spec["rule"],line,x[i],n,drop[i])
        switched.append(action)
    counters=np.zeros(2,np.uint64)
    lib.ma_count(ptr(counters))
    if counters[1]:
        raise ValueError("専用AIの異常")
    return dict(x=x,events=np.stack([a[0] for a in pop]),schema=FIELDS,
                src=np.array([a[2:] for a in pop]),switch=np.array(switched).reshape(-1,4),
                calls=counters,evals=r.evals,**pack(records))


def evaluate(x,e,changed,totals):
    scores=(.5+.5*np.where(x[:,2],x[:,3],-x[:,3])).reshape(-1,4).astype(float)
    complete=(x[:,4]!=9).reshape(-1,4).all(1)
    if not (len(scores)==len(complete)==len(e)==len(changed)):
        raise ValueError("件数不一致")
    cells={}
    for key,base in totals.items():
        phase,window,risk=map(int,key.split("/"))
        mask=(e[:,I["phase"]]==phase)&(e[:,I["window"]]==window)&(e[:,I["risk"]]==risk)
        if len(np.unique(e[mask,I["game"]]))!=mask.sum():
            raise ValueError("同一局の同じ条件を重複して抽出")
        use=mask&complete
        z=scores[use]
        p=base["possible"]/base["active"] if base["active"] else None
        row=dict(**base,availability=p,sampled=int(mask.sum()),cut=int((mask&~complete).sum()),n=len(z))
        if len(z):
            a,b,c,d=z.T
            row.update(points={k:moments(v) for k,v in zip(ACTIONS,z.T)},now=moments(a-b),
                       holding=moments(b-c),freedom=moments(d-c),earlier=moments(a-d),later=moments(b-d),
                       visible=int(changed[use,3].sum()),actual=int(e[use,I["used"]].sum()),
                       rescue=int(((a==1)&(b==0)).sum()),miss=int(((a==0)&(b==1)).sum()),
                       better=int((a>b).sum()),worse=int((a<b).sum()),
                       opportunities=p*float(np.mean(a>b)),cost=p*float(np.mean(a<b)),
                       holding_flip=int(((c==0)&(b==1)).sum()))
        cells[key]=row
    return cells


def report(tag):
    merged=[]
    specs=[]
    for path in sorted((BASE/tag).glob("*.npz")):
        with np.load(path,allow_pickle=False) as f:
            cfg=json.loads(str(f["cfg"]))
            if f["schema"].tolist()!=FIELDS or cfg["offset"]!=sum(len(x[1]) for x in merged):
                raise ValueError("局面番号の不一致")
            merged.append((f["x"],f["events"],f["switch"]))
            specs.append({k:v for k,v in cfg.items() if k not in ("offset","seconds","dll")})
    if not specs or any(s!=specs[0] for s in specs) or sum(len(x[1]) for x in merged)!=specs[0]["total"]:
        raise ValueError("未完または条件が混在")
    x,e,ch=map(np.concatenate,zip(*merged))
    data=evaluate(x,e,ch,specs[0]["totals"])
    return dict(config=specs[0],games=len(x),unique_sources=len(np.unique(e[:,I["game"]])),cells=data)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("source")
    p.add_argument("variant")
    p.add_argument("--net",default="lab/seed-b/s040")
    p.add_argument("--opponent")
    p.add_argument("--n",dest="per_cell",type=int,default=100,help="各回・各手数帯・各形勢の抽出上限")
    p.add_argument("--per",type=int,default=640)
    p.add_argument("--sims",type=int,default=24)
    p.add_argument("--seed",type=int,default=737191)
    p.add_argument("--deadline",action="store_true")
    p.add_argument("--teachers",action="store_true")
    p.add_argument("--threads",type=int,default=3)
    p.add_argument("--cpu",type=int,default=0)
    p.add_argument("--scan",action="store_true")
    o=p.parse_args()
    if o.teachers and o.cpu:
        p.error("専用AIはGPU試験のみ")
    if o.per_cell<1 or o.threads<1 or o.per<1 or not 0<=o.cpu<=6:
        p.error("件数またはスレッド数が不正")
    low_priority()
    samples,context=sample(o)
    print("元の対局",context["games"],"抽出",len(samples),flush=True)
    if o.scan:
        print(json.dumps(context["totals"],indent=2))
        return
    prepare(o.cpu)
    files=[ROOT/"models"/(k+".pt") for k in (o.net,o.opponent) if k]
    nets=[fast(load(f,"cpu" if o.cpu else "cuda")[0],half=not o.cpu) for f in files]
    for i in range(0,len(samples),o.per):
        check_stop()
        path=BASE/o.tag/f"{i:06d}.npz"
        cfg=dict(**vars(o),**context,total=len(samples),offset=i,checkpoints=[sha(p) for p in files])
        if path.exists():
            old=read(path)[0]
            if any(old[k]!=v for k,v in cfg.items()):
                raise ValueError("試験条件が違います")
            continue
        t=time.monotonic()
        d=run(samples[i:i+o.per],cfg,nets)
        cfg.update(seconds=time.monotonic()-t,dll=Path(lib._name).name)
        save(path,cfg=json.dumps(cfg,allow_nan=False,ensure_ascii=False),**d)
        print(path.name,len(d["x"]),"局",round(cfg["seconds"],2),"秒",flush=True)
    stats=report(o.tag)
    (BASE/o.tag/"results.json").write_text(json.dumps(stats,allow_nan=False,indent=2,ensure_ascii=False),encoding="utf8")
    for k,v in stats["cells"].items():
        print(k,"選べた局",v["possible"],"/",v["active"],"抽出後",v["n"],
              *[round(v[key]["value"]*100,2) for key in ("now","holding","freedom")] if v["n"] else [])


if __name__=="__main__":
    guard(main)
