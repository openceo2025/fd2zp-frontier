"""第2ルールのリバーシで、残る一人の変更機会を両者の応手から調べる。"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import time

import numpy as np

from .core import GO, REV, TO, ROOT, State, lib, ptr, rules
from .arena import read, sha, save, STORE, check_stop, low_priority

DIR=ROOT/"data"/"door"
REPORT=ROOT/"reports"/"frontier-next"
FIELDS="forced possible reason tries_coercive tries_joint spaces owner local immediate".split()
WHY=["search","king_taken","adjacent","turns","count"]
KINDS=["closed","deniable","forced","can_reach","can_deny","undecided"]
# 同じ囲碁履歴から継承、枚数、待ち時間、早期解禁を一つずつ比べる。
OPTIONS={
    "classic":{},
    "inherit":dict(crown=1),
    "both13":dict(crown=13),
    "beta1":dict(crown=13,hold2=23),
    "five":dict(crown=13,hold2=5),
    "early":dict(crown=13,hold2=23,spark=3),
    "either":dict(crown=13,hold2=23,spark=3,response=2),
    "after":dict(crown=13,hold2=23,spark=3,response=1),
}

def ladder():
    """早過ぎる再変更を避ける場合の待ち時間と、認める枚数の比較。"""
    return {f"k{k}h{h}n{n}":dict(crown=k,hold2=h,nocheck=n)
            for n in (0,1) for k in (10,12,13,14,16)
            for h in ((5,9,13,17,21) if k==13 else (5,9))
            if (k,h,n)!=(13,5,0)}


def early_access():
    """王の最低枚数と、権利を持つ人の2回目・3回目の着手での解禁を組み合わせる。"""
    opts={f"k{k}h{h}":dict(crown=k,hold2=h) for k in (1,6,8,10,12,13) for h in (3,5)}
    opts.update({f"k{k}h3both":dict(crown=k,hold2=3,nocheck=1) for k in (8,13)})
    opts.update({f"k{k}h3natural":dict(crown=k,hold2=3,heirs=1) for k in (8,13)})
    return opts


def probe(s,r,budget):
    out=np.empty(len(FIELDS),np.int32)
    if not lib.st_door(s.h,ptr(r),budget,ptr(out)):
        raise ValueError(("囲碁からリバーシに変えた直後に限ります",s.info()))
    a,b=out[:2]
    if a==1 and b!=1 or b==0 and a!=0:
        raise ValueError("論理矛盾")
    return out


def label(row):
    a,b=row[:2]
    if b==0: return "closed"
    if a==1: return "forced"
    if a==0 and b==1:return "deniable"
    if b==1:return "can_reach"
    if a==0:return "can_deny"
    return "undecided"


def sources(tag,keys):
    paths=sorted((STORE/tag).glob("*.npz"))
    if not paths: raise ValueError(tag)
    meta={}
    specs={}
    records=[]
    for i,path in enumerate(paths):
        cfg,x,lines=read(path)
        meta[path.name]=sha(path)
        for k in keys:
            opt=cfg["rules"][k]
            if opt!=specs.setdefault(k,opt):
                raise ValueError("版が違います")
            if opt.get("right2")!=3 or opt["order"]!=1 or opt["kingp"]!=8 or opt["kpass"]!=1 or opt["changes"]!=2:
                raise ValueError("この実験で未対応のルール")
            j=list(cfg["rules"]).index(k)
            for idx in np.flatnonzero((x[:,0]==j)&(x[:,1]==GO)):
                line=lines[idx]
                to=np.flatnonzero(line==TO+REV)
                if not len(to): continue
                after=int(to[0])+1
                records.append((i,int(idx),k,line[:after],int(TO in line[after:])))
    if not records:raise ValueError("対局なし")
    return meta,specs,records


def variants(base,config):
    common=dict(base,crown=0,hold2=0,limit2=0,heirs=0,spark=0,response=0,nocheck=0)
    return {k:rules(**dict(common,**opt)) for k,opt in config.items()}


def at(s,actions):
    for m in actions:
        if m not in s.moves():raise ValueError("棋譜不整合")
        s.apply(m)
    info=s.info()
    if info["mode"]!=REV or info["phasePly"]!=0 or info["stage"]!=0 or info["phase"]!=2:
        raise ValueError("入口なし")
    return s


def process(options,specs,records,limit,threads):
    def one(a):
        i,j,k,prefix,actual=a
        s=at(State(GO,rules(**specs[k])),prefix)
        result=np.stack([probe(s,opt,limit) for opt in options.values()])
        # 元の棋譜が実際に移ったなら、不可能という証明とは両立しない。
        if actual:
            for name,v in zip(options,result):
                if v[1]==0 and name=={"v13":"classic","wave":"beta1"}.get(k):
                    raise ValueError((i,j,k,name,"証明と棋譜が矛盾"))
        return result
    with ThreadPoolExecutor(threads) as pool:
        return np.stack(list(pool.map(one,records)))


def describe(x):
    if not len(x): return dict(n=0)
    d=Counter(map(label,x))
    why=Counter(WHY[row[2]] for row in x if row[1]==0)
    n=len(x)
    return dict(n=n,counts={k:d[k] for k in KINDS},cause={k:why[k] for k in WHY},
                closed=[d["closed"],int((x[:,1]!=1).sum())],
                force=[d["forced"],int((x[:,0]!=0).sum())],
                immediate=int(x[:,8].sum()),trials=int(x[:,3:5].sum()))


def summarize(data,records,options,keys):
    out={}
    for source in keys:
        use=np.array([k==source for _,_,k,*_ in records])
        x=data[use]
        spaces=x[:,0,5]
        if not (x[:,:,5]==spaces[:,None]).all(): raise ValueError("対応が違います")
        def at_set(ids):
            return {k:describe(x[ids,j]) for j,k in enumerate(options)}
        on=at_set(np.ones(len(x),bool))
        paired={}
        comparisons=[("classic","inherit"),("inherit","both13"),("both13","beta1"),
                     ("beta1","five"),("beta1","early"),("beta1","either"),("beta1","after")]
        comparisons.extend((f"k{k}h5",f"k{k}h3") for k in (1,6,8,10,12,13))
        comparisons.extend((f"k13h{h}",f"k8h{h}") for h in (3,5))
        for a,b in comparisons:
            if a not in options or b not in options:continue
            u,v=(x[:,list(options).index(k)] for k in (a,b))
            paired[a+"-"+b]=dict(closed_to_possible=int(((u[:,1]==0)&(v[:,1]==1)).sum()),
                                 possible_to_closed=int(((u[:,1]==1)&(v[:,1]==0)).sum()),
                                 denied_to_forced=int(((u[:,0]==0)&(v[:,0]==1)).sum()),
                                 forced_to_denied=int(((u[:,0]==1)&(v[:,0]==0)).sum()))
        out[source]=dict(games=len(x),switched=sum(i for _,_,k,_,i in records if k==source),
                         spaces=np.percentile(spaces,[0,25,50,75,100]).tolist(),
                         all=on,by_spaces={"to11":at_set(spaces<=11),"12-22":at_set((12<=spaces)&(spaces<=22)),
                                           "23plus":at_set(spaces>22)},pairs=paired)
    return out


def run(o):
    low_priority()
    meta,specs,records=sources(o.tag,o.keys)
    opts=early_access() if getattr(o,"early_access",False) else dict(OPTIONS)
    if o.ladder:opts.update(ladder())
    if o.include:
        allow={"crown","hold2","heirs","spark","response","nocheck"}
        for k,v in json.loads(Path(o.include).read_text(encoding="utf-8-sig")).items():
            if k in opts or not set(v).issubset(allow):raise ValueError(k)
            opts[k]=v
    settings=variants(next(iter(specs.values())),opts)
    if o.sample:
        records=[records[i] for i in np.random.default_rng(15525).permutation(len(records))[:o.sample]]
    spec=dict(source=o.tag,inputs=meta,variants=opts,keys=o.keys,sample=o.sample,fields=FIELDS,
              algorithm=hashlib.sha256((ROOT/"engine"/"door.hpp").read_bytes()).hexdigest())
    if sorted(set(o.budgets))!=o.budgets or min(o.budgets)<1: raise ValueError("budget")
    total=len(records)
    print(total,"局",len(opts),"条件",flush=True)
    report=dict(**spec,budgets=o.budgets,results={})
    earlier=None
    for budget in o.budgets:
        batches=[]
        started=time.monotonic()
        cache=DIR/o.name/str(budget)
        for i in range(0,total,80):
            check_stop()
            part=records[i:i+80]
            path=cache/f"{i:06d}.npz"
            if path.exists():
                with np.load(path,allow_pickle=False) as a:
                    if json.loads(str(a["spec"]))!=spec:raise ValueError("再開条件不一致")
                    x=a["x"]
            else:
                x=process(settings,specs,part,budget,o.threads)
                save(path,x=x,spec=json.dumps(spec),rows=np.array([[f,j] for f,j,*_ in part]))
            batches.append(x)
            if i%800==0:print(budget,i+len(x),round(time.monotonic()-started,1),flush=True)
        data=np.concatenate(batches)
        if earlier is not None:
            mask=earlier[:,:,:2]>=0
            if not (data[:,:,:2][mask]==earlier[:,:,:2][mask]).all():
                raise ValueError("増やした探索で確定済みの結論が変化")
        earlier=data
        result=summarize(data,records,opts,o.keys)
        report["results"][str(budget)]=result
        for k,group in result.items():
            print(k,group["games"],group["switched"],group["spaces"])
            for key,t in group["all"].items():
                print(" ",key,t["closed"],t["force"],t["immediate"])
    if o.report:
        path=REPORT/f"door-{o.name}.json"
        if path.exists():
            if json.loads(path.read_text(encoding="utf8"))!=report:raise ValueError("報告済み")
        else:path.write_text(json.dumps(report,allow_nan=False,separators=(",",":"))+"\n",encoding="utf8")
    if o.verify:
        import subprocess
        path=DIR/o.name/"check.json"
        positions=[dict(key=k,moves=p.astype(int).tolist(),empty=int(d[0,5]),owner=int(d[0,6]),
                        cause=d[:,2].tolist(),immediate=d[:,8].tolist()) for (_,_,k,p,_),d in zip(records,earlier)]
        path.write_text(json.dumps(dict(options=opts,positions=positions),separators=(",",":")),encoding="utf8")
        subprocess.run(["node",str(ROOT/"proof"/"check-door.mjs"),str(path)],check=True)
    return report


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("name")
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--budgets",nargs="+",type=int,default=[256,4096])
    p.add_argument("--sample",type=int,default=0)
    p.add_argument("--include")
    p.add_argument("--ladder",action="store_true")
    p.add_argument("--early-access",action="store_true")
    p.add_argument("--verify",action="store_true",help="入口の状態・即時宣言・構造的封鎖をWeb版と照合")
    p.add_argument("--report",action="store_true")
    run(p.parse_args())
