"""妨害を続けても出口を確保できるか。FRONTIER_ONE=1 python -m frontier.later pure --report"""
import argparse
import ctypes as ct
import hashlib
import json
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

import numpy as np

from .arena import save
from .core import ONE,ROOT,KEEP,ptr,rules
from .door import sources
from .evidence import store
from .force import HEADER,proof_library
from .gate import DATA,GROUPS,verify
from .one_build import plan
from .train import check_stop,low_priority

KEYS=("one3","even3","plus3","open3","before3","one5")
GOALS=("legal","safe","save")
LIMITS=("3","5","7","full")
SRC=hashlib.sha256((ROOT/"proof/later.cpp").read_bytes()+HEADER.read_bytes()).hexdigest()
WIDTH=13


@lru_cache(maxsize=1)
def compiled():
    if not ONE:raise ValueError("FRONTIER_ONE=1 が必要です")
    lib=proof_library("later",SRC)
    p,i=ct.c_void_p,ct.c_int
    lib.later_solve.argtypes=[p,p,i,i,p]
    lib.later_solve.restype=i
    return lib


@lru_cache(maxsize=16)
def params(key):
    return rules(**plan()[key])


def solve(key,line,limit):
    v=np.empty(WIDTH,np.int64)
    if not (1<=limit<=4000000) or key not in KEYS:raise ValueError("設定")
    if not len(line) or np.ndim(line)!=1 or np.min(line)<0 or np.max(line)>KEEP+3:
        raise ValueError("手順")
    line=np.ascontiguousarray(line,dtype=np.uint16)
    rc=compiled().later_solve(ptr(params(key)),ptr(line),len(line),int(limit),ptr(v))
    if rc!=1:raise ValueError((key,rc,line.tolist()))
    return v


def truth(x):
    # [入口,手数,目標]。1 証明、0 不可の証明、-1 未確定。手数が増えると達成の範囲も広がる。
    if x.ndim!=2 or x.shape[1]!=WIDTH or not len(x) or (x<0).any():raise ValueError("集計の寸法")
    raw=x[:,:12].reshape(-1,4,3)[:,:,:2]
    if (raw>7).any():raise ValueError("範囲")
    lo,hi=((raw[...,None]&[1,2,4])!=0).transpose(2,0,1,3)
    lo=np.maximum.accumulate(lo,axis=1)
    hi=np.minimum.accumulate(hi[:,::-1],axis=1)[:,::-1]
    if (lo&~hi).any():raise ValueError("成立と不成立")
    lo[:,:,0]|=lo[:,:,1]
    lo[:,:,2]|=lo[:,:,1]
    hi[:,:,1]&=hi[:,:,0]&hi[:,:,2]
    if (lo&~hi).any():raise ValueError("目標の包含")
    return np.where(lo,1,np.where(hi,-1,0))


def summary(x):
    v=truth(x)
    result={"n":len(x),"plies":x[:,[2,5,8,11]].sum(0).tolist(),"answers":int(x[:,12].sum())}
    for j,label in enumerate(LIMITS):
        result[label]={name:[int((col==z).sum()) for z in (1,0,-1)]
                       for name,col in zip(GOALS,v[:,j].T)}
    result["noOfferSaved"]=int(((v[:,-1,2]==1)&(v[:,-1,0]==0)).sum())
    result["onlyUnsafe"]=int(((v[:,-1,0]==1)&(v[:,-1,1]==0)).sum())
    return result


def previous(tag,meta,records):
    d=json.loads((ROOT/f"reports/frontier-next/gate-{tag}.json").read_text(encoding="utf8"))
    if d["inputs"]!=meta:raise ValueError("3手の入力")
    rows=[]
    for path in sorted((DATA/tag/d["src"][:12]).glob("*.npz")):
        with np.load(path,allow_pickle=False) as f:
            cfg=json.loads(str(f["cfg"]))
            part=records[len(rows):len(rows)+len(f["x"])]
            if [list(r[:3]) for r in part]!=cfg["idx"]:raise ValueError("入口の順")
            rows.extend(f["x"])
    ref=np.stack(rows)
    if len(ref)!=len(records) or hashlib.sha256(ref.tobytes()).hexdigest()!=d["sha"]:
        raise ValueError("3手の集計")
    verify(ref)
    return ref


def check(key,v,ref):
    if key=="one5":tests={0:np.zeros(len(ref),bool),1:np.zeros(len(ref),bool)}
    elif key=="even3":tests={0:ref[:,0]<=0,1:ref[:,1]<=0,2:ref[:,5]<=0}
    else:
        a,b={"one3":(3,1),"plus3":(4,0),"open3":(1,64),"before3":(2,0)}[key]
        tests={1:ref[:,a]<=b}
    for g,expected in tests.items():
        bad=(v[:,0,g]!=-1)&(v[:,0,g]!=expected)
        if bad.any():raise ValueError(("gate",key,g,np.flatnonzero(bad)[:10].tolist()))


def cross(data):
    for k,j in [("one5","one3"),("one3","plus3"),("even3","plus3"),("even3","before3"),
                ("plus3","open3"),("before3","open3")]:
        if k in data and j in data:
            # 両規則の入口は同じ。解禁条件が緩くなっても見送りは選べる。
            a,b=truth(data[k]),truth(data[j])
            if ((a==1)&(b==0)).any():raise ValueError(("解禁範囲",k,j))

def output(x,idx,records):
    v=truth(x)
    result={}
    for k in dict.fromkeys(r[2] for r in records):
        keep=[i for i,j in enumerate(idx) if records[j][2]==k]
        if not keep:continue
        stats=summary(x[keep])
        for key,goal,val in [("unsafe",1,0),("lost",2,0),("pending",2,-1)]:
            stats[key+"First"]=[int(idx[i]) for i in keep if v[i,-1,goal]==val][:12]
        result[k]=stats
    return result


def witness(data,records):
    # 初回の全期間で SAVE の不成立まで確定したものだけ。同じ入口を別規則でも再検査。
    limit=262144
    items=[]
    for i in np.flatnonzero(truth(data["one3"])[:,-1,2]==0):
        line=records[i][3]
        result={k:truth(solve(k,line,limit)[None,:])[0].tolist() for k in KEYS}
        if result["one3"][-1][2]!=0:raise ValueError("再検査")
        items.append(dict(index=int(i),key=records[i][2],line=line.tolist(),results=result))
    store("later-witness",dict(source=SRC,cases=items))


def run(tag,threads=2,limit=65536,report=False,keys=KEYS):
    if not 1<=threads<=4 or limit not in (16384,65536,262144,1048576,4000000):
        raise ValueError("探索の設定")
    meta,_,records=sources(tag,GROUPS[tag])
    ref=previous(tag,meta,records)
    compiled()
    begin=time.monotonic()
    cfg=dict(inputs=meta,source=SRC,budget=limit)
    idx=list(range(len(records)))
    data={}
    results={}
    for k in keys:
        rows=[]
        with ThreadPoolExecutor(threads) as pool:
            for j in range(0,len(records),50):
                check_stop()
                part=records[j:j+50]
                info=dict(cfg,key=k,rules=plan()[k],idx=[list(r[:3]) for r in part])
                name=ROOT/"data/later"/tag/SRC[:12]/str(limit)/k/f"{j:05d}.npz"
                if not name.exists():
                    x=np.stack(list(pool.map(lambda r:solve(k,r[3],limit),part)))
                    check(k,truth(x),ref[j:j+len(x)])
                    save(name,cfg=json.dumps(info),x=x)
                with np.load(name,allow_pickle=False) as f:
                    if json.loads(str(f["cfg"]))!=info or len(f["x"])!=len(part):raise ValueError("集計が異なる")
                    rows.extend(f["x"])
                if (j+50)%500==0:print(k,j+50,round(time.monotonic()-begin,1),flush=True)
        data[k]=x=np.stack(rows)
        v=truth(x)
        check(k,v,ref)
        results[k]=dict(rule=plan()[k],groups=output(x,idx,records),
                        sha=hashlib.sha256(x.tobytes()).hexdigest())
        print(tag,k,round(time.monotonic()-begin,2),[(key,v["full"]) for key,v in results[k]["groups"].items()],flush=True)
    cross(data)
    if report:
        if tuple(keys)!=KEYS:raise ValueError("全案を照合してください")
        store(f"later-{tag}-{limit}",dict(cfg,results=results,order=["yes","no","unknown"]))
        if tag=="pure" and limit==65536:witness(data,records)
    return data,records


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",choices=GROUPS)
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--budget",type=int,default=65536)
    p.add_argument("--report",action="store_true")
    p.add_argument("--keys",nargs="+",choices=KEYS,default=KEYS)
    opt=p.parse_args()
    low_priority()
    run(opt.tag,opt.threads,opt.budget,opt.report,opt.keys)
