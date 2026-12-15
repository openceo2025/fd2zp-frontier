"""王手なしの王の選択と、それを温存して後で使える場合の保証。FRONTIER_ONE=1"""
import argparse
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import time

import numpy as np

from .arena import save
from .core import ROOT,ONE,KEEP,ptr
from .door import sources
from .evidence import store
from .force import proof_library,HEADER
from .later import check_stop,low_priority,params,truth,GROUPS
from .regent import parts

HORIZONS=("3","5","7","9","11","15","23","full")
KEYS=("one3","plus3","open3")
INDEX=[0,1,2,7]
SRC=hashlib.sha256(b"".join(p.read_bytes() for p in (ROOT/"proof/guarded.cpp",ROOT/"proof/regent.cpp",
                                                     ROOT/"proof/force.cpp",HEADER))).hexdigest()


FIXED=(b"if(!choice.alternative(s,base,alt)||alt.inCheck(owner^1))return false;",
       b"if(!choice.alternative(s,base,alt)||alt.inCheck(owner^1)||alt.kingSq(owner^1)!=base.kingSq(owner^1))return false;")
ANCHOR=hashlib.sha256(SRC.encode("ascii")+b"".join(FIXED)).hexdigest()


@lru_cache(maxsize=2)
def compiled(fixed=False):
    if not ONE:raise ValueError("FRONTIER_ONE=1")
    lib=proof_library("guarded",ANCHOR,replacement=FIXED) if fixed else proof_library("guarded",SRC)
    p,i=ct.c_void_p,ct.c_int
    lib.guarded_solve.argtypes=[p,p,i,i,i,p]
    lib.guarded_solve.restype=i
    return lib


def solve(k,line,budget,choice=True,fixed=False):
    if not len(line) or np.ndim(line)!=1 or np.min(line)<0 or np.max(line)>KEEP+3:raise ValueError("指し手")
    if k not in KEYS or not 1<=budget<=20000000:raise ValueError("規則・上限")
    x=np.empty((len(HORIZONS),5),np.int64)
    a=np.ascontiguousarray(line,dtype=np.uint16)
    rc=compiled(fixed).guarded_solve(ptr(params(k)),ptr(a),len(a),budget,int(bool(choice)),ptr(x))
    if rc!=1:raise ValueError(("手順",rc))
    return x


def tighten(a):
    """手数が長い方で達成できる目標は短い手数の目標を含む。"""
    if a.shape[-2:]!=(len(HORIZONS),2) or np.min(a)<0 or np.max(a)>2:raise ValueError("範囲")
    x=np.array(a)
    x[...,0]=np.maximum.accumulate(a[...,0],axis=-1)
    x[...,1]=np.minimum.accumulate(a[...,::-1,1],axis=-1)[...,::-1]
    if np.any(x[...,0]>x[...,1]):raise ValueError("証明の矛盾")
    return x


def interval(y):
    if not np.isin(y,(-1,0,1)).all():raise ValueError("証明の書式")
    # 列の順は合法な宣言、即詰み回避、即詰み回避またはリバーシ非敗。
    b=np.zeros((len(y),len(HORIZONS),2),int)
    b[:,:,1]=2
    b[:,INDEX,0]=(y[:,:,1]==1)*2+((y[:,:,1]!=1)&(y[:,:,2]==1))
    b[:,INDEX,1]=2*(y[:,:,1]!=0)+((y[:,:,1]==0)&(y[:,:,2]!=0))
    return tighten(b)


def combine(a,b):
    lo=np.maximum(a[...,0],b[...,0])
    hi=np.minimum(a[...,1],b[...,1])
    return tighten(np.stack([lo,hi],axis=-1))


def reference(tag,fixed=False):
    def report(name):
        return json.loads((ROOT/f"reports/frontier-next/{name}-{tag}.json").read_text(encoding="utf8"))
    extended=report("later-extended")
    early=report("regent-fixed" if fixed else "regent-quiet")
    info,_,records=sources(tag,GROUPS[tag])
    if extended["inputs"]!=info or early["inputs"]!=info:raise ValueError("対局の入力")
    def raw(sub):
        a=[]
        for path in sorted(sub.glob("*.npz")):
            with np.load(path,allow_pickle=False) as f:a.append(f["x"])
        return np.concatenate(a)
    x=raw(ROOT/"data/regent"/tag/early["source"][:12])
    if hashlib.sha256(x.tobytes()).hexdigest()!=early["sha"]:raise ValueError("3手の記録")
    t=parts(x)[0][:,1:,:,0]
    prior={}
    for i,k in enumerate(KEYS):
        p=extended["results"][k]
        v=raw(ROOT/"data/later"/tag/extended["source"][:12]/str(extended["initial"])/k)
        for r in p["rows"]:
            if v[r["index"]].tolist()!=r["initial"]:raise ValueError(k)
            v[r["index"]]=r["extended"]
        if len(v)!=len(records) or hashlib.sha256(v.tobytes()).hexdigest()!=p["sha"]:raise ValueError(k)
        prior[k]=interval(truth(v))
        if not np.array_equal(prior[k][:,0,0]==2,t[:,i,0]>0):raise ValueError("旧版の3手")
    return records,t,prior,dict(inputs=info,base=extended["source"],early=early["source"],src=ANCHOR if fixed else SRC)


def describe(a,rows):
    out={}
    for i,k in enumerate(HORIZONS):
        lo,hi=a[rows,i].T
        out[k]=dict(safe=[int(np.sum(lo==2)),int(np.sum(hi==2))],
                    save=[int(np.sum(lo>0)),int(np.sum(hi>0))])
    rows=np.asarray(rows)
    out["unresolved"]=rows[lo!=hi].tolist()
    out["failed"]=rows[hi==0].tolist()
    out["onlyStay"]=rows[(lo>0)&(hi==1)].tolist()
    return out


def run(tag,report=False,budget=131072,fixed=False):
    records,t,prior,config=reference(tag,fixed)
    label="guarded-fixed" if fixed else "guarded"
    begin=time.monotonic()
    all_results={}
    full={}
    for j,k in enumerate(KEYS):
        base=prior[k]
        # 一択での達成は二択でも可能。不成立は引き継がない。
        cur=np.copy(base)
        cur[:,:,1]=2
        easy=t[:,j,1]>0
        cur[easy]=2
        rows=[]
        for i in np.flatnonzero(~easy):
            check_stop()
            info=dict(config,key=k,index=int(i),line=records[i][3].tolist(),budget=budget)
            path=ROOT/"data/guarded"/tag/config["src"][:12]/str(budget)/k/f"{i:05d}.npz"
            if not path.exists():
                v=solve(k,records[i][3],budget,fixed=fixed)
                normal=solve(k,records[i][3],min(budget,16384),False)
                save(path,cfg=json.dumps(info),v=v,normal=normal)
            with np.load(path,allow_pickle=False) as f:
                if json.loads(str(f["cfg"]))!=info:raise ValueError("再検査")
                v,normal=f["v"],f["normal"]
            a=combine(base[i],normal[:,:2])
            b=tighten(v[:,:2])
            if b[0,1]==2 or a[0,1]==2:raise ValueError(("3手目の不一致",k,i))
            cur[i,:,0]=np.maximum(cur[i,:,0],a[:,0])
            cur[i]=combine(cur[i],b)
            rows.append(dict(index=int(i),alternate=v.tolist(),single=normal.tolist(),bound=cur[i].tolist()))
            print(tag,k,i,cur[i,-1],round(time.monotonic()-begin,1),flush=True)
        full[k]=cur
        first={}
        for key in GROUPS[tag]:
            subset=[i for i,item in enumerate(records) if item[2]==key]
            first[key]=describe(cur,subset)
            print(tag,k,key,first[key]["full"],flush=True)
        all_results[k]=dict(summary=first,rows=rows)
    for k,n in zip(KEYS,KEYS[1:]):
        if (full[k][:,:,0]>full[n][:,:,1]).any():raise ValueError("案の包含")
    if fixed:
        twin=json.loads((ROOT/f"reports/frontier-next/guarded-{tag}-{budget}.json").read_text(encoding="utf8"))
        if twin["inputs"]!=config["inputs"]:raise ValueError("二択比較の入力")
        for k in KEYS:
            for sample in twin["results"][k]["rows"]:
                i=sample["index"]
                if (full[k][i,:,0]>np.asarray(sample["bound"])[:,1]).any():
                    raise ValueError("相手の王を替える二択との包含")
    if report:store(f"{label}-{tag}-{budget}",dict(config,budget=budget,results=all_results))
    return full


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",choices=GROUPS)
    p.add_argument("--report",action="store_true")
    p.add_argument("--budget",type=int,default=131072)
    p.add_argument("--fixed",action="store_true")
    opt=p.parse_args()
    low_priority()
    run(opt.tag,opt.report,opt.budget,opt.fixed)
