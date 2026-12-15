"""リバーシ3手目に、王を継ぐ駒を二択にした場合の全応手検査。"""
import argparse
import ctypes as ct
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import hashlib
import json
import time

import numpy as np

from .arena import save
from .core import ROOT,EVEN,KEEP,rules,ptr
from .design import even
from .door import sources
from .evidence import store
from .fifth import DIR as PREV,validate as fifth
from .force import HEADER,proof_library
from .gate import GROUPS
from .later import previous
from .train import check_stop,low_priority

TESTS=("even3","one3","plus3","open3")
METRICS=("safe","win","mate","tight","possible","winSafe","winMove","tightMove")
WORK=("first","second","third","legal","alternate","escapeOnly","mateOnly")
SRC=hashlib.sha256(b"".join(s.read_bytes() for s in (ROOT/"proof/regent.cpp",ROOT/"proof/force.cpp",HEADER))).hexdigest()
WIDTH=len(TESTS)*2*len(METRICS)+len(WORK)


QUIET=(b"if(alternative(t,base,alt)){",b"if(alternative(t,base,alt) && !alt.inCheck(alt.turn)){")
GUARD=hashlib.sha256(SRC.encode("ascii")+b"".join(QUIET)).hexdigest()


FIXED=(QUIET[0],b"if(alternative(t,base,alt) && !alt.inCheck(alt.turn) && alt.kingSq(alt.turn)==base.kingSq(alt.turn)){")
ANCHOR=hashlib.sha256(SRC.encode("ascii")+b"".join(FIXED)).hexdigest()


@lru_cache(maxsize=3)
def compiled(guard=False):
    if not EVEN:raise ValueError("FRONTIER_EVEN=1")
    if guard=="fixed":lib=proof_library("regent",ANCHOR,replacement=FIXED)
    else:lib=proof_library("regent",GUARD if guard else SRC,replacement=QUIET if guard else None)
    if lib.regent_size()!=WIDTH:raise ValueError("項目の数")
    p,i=ct.c_void_p,ct.c_int
    lib.regent_solve.argtypes=[p,p,i,p]
    lib.regent_solve.restype=i
    return lib


def solve(line,guard=False):
    if not len(line) or np.ndim(line)!=1 or np.min(line)<0 or np.max(line)>KEEP+3:raise ValueError("手順")
    param=rules(**even()["open3"])
    m=np.ascontiguousarray(line,dtype=np.uint16)
    x=np.empty(WIDTH,np.int32)
    rc=compiled(guard).regent_solve(ptr(param),ptr(m),len(m),ptr(x))
    if rc!=1:raise ValueError(("問題の入口",rc))
    return x


def parts(x):
    if x.ndim!=2 or x.shape[1]!=WIDTH or not len(x) or (x<0).any():raise ValueError("集計")
    a=x[:,:-len(WORK)].reshape(len(x),len(TESTS),2,len(METRICS))
    b=x[:,-len(WORK):]
    s,w,m,n,p,t,u,v=a.transpose(3,0,1,2)
    if (m>w).any() or (m>s).any() or (w+n>p).any() or (p>b[:,0,None,None]).any() or (
          s>b[:,0,None,None]).any():raise ValueError("成立数")
    for z in (s,w,m,n+w,p):
        if (z[:,:,0]>z[:,:,1]).any() or (z[:,:2]>z[:,2:3]).any() or (z[:,2]>z[:,3]).any():
            raise ValueError("包含")
    for z,h in ((s,t),(w,u),(n,v)):
        if np.any((z>0)!=(h>0)) or np.any((z>0)&((h<0x8000)|(h>=0xc000))):raise ValueError("着手")
    if np.any(b[:,4]>b[:,3]) or np.any(b[:,5:]>b[:,4:5]):raise ValueError("候補")
    return a,b


def verify(x,g,f):
    a,b=parts(x)
    t=a[:,:,0]
    clean=np.column_stack([g[:,1]<=0,g[:,3]==1,g[:,4]<=0,g[:,1]<=64])
    if not np.array_equal(t[:,:,0]>0,clean):raise ValueError("旧版での即詰み")
    if not np.array_equal(t[:,:,[1,2,3,4,6,7]],f[:,:,[0,1,2,3,4,6]]):raise ValueError("旧版での強制勝ち")


def compare(tag,meta,records):
    g=previous(tag,meta,records)
    d=json.loads((ROOT/f"reports/frontier-next/fifth-{tag}.json").read_text(encoding="utf8"))
    if d["inputs"]!=meta:raise ValueError("元の入力")
    rows=[]
    for path in sorted((PREV/tag/d["source"][:12]).glob("*.npz")):
        with np.load(path,allow_pickle=False) as p:rows.extend(p["x"])
    x=np.stack(rows)
    if len(x)!=len(g) or hashlib.sha256(x.tobytes()).hexdigest()!=d["sha"]:raise ValueError("元の集計")
    f,_=fifth(x)
    return g,f[:,[0,1,4,5]]


def table(x,records):
    a,b=parts(x)
    out={}
    for key in dict.fromkeys(r[2] for r in records):
        idx=np.asarray([i for i,r in enumerate(records) if r[2]==key])
        block=dict(n=len(idx),work=dict(zip(WORK,b[idx].sum(0).tolist())))
        for setting,counts in zip(TESTS,a[idx].transpose(1,3,0,2),strict=True):
            s,w,m,t,p=counts[:5]
            row={}
            for metric,z in (("safe",s),("won",w),("mate",m),("tightOrWon",w+t),("possible",p)):
                row[metric]=(z>0).sum(0).tolist()
                row[metric+"First"]=idx[(z[:,0]==0)&(z[:,1]>0)][:12].tolist()
            block[setting]=row
        out[key]=block
        print(key,block["plus3"],flush=True)
    return out


def guard_check(tag,x,fixed=False):
    reference="regent-quiet" if fixed else "regent"
    base=GUARD if fixed else SRC
    unbounded=json.loads((ROOT/f"reports/frontier-next/{reference}-{tag}.json").read_text(encoding="utf8"))
    parts0=[]
    for path in sorted((ROOT/"data/regent"/tag/base[:12]).glob("*.npz")):
        with np.load(path,allow_pickle=False) as prev:parts0.append(prev["x"])
    y=np.concatenate(parts0)
    if hashlib.sha256(y.tobytes()).hexdigest()!=unbounded["sha"]:raise ValueError("二択対照")
    a,b=parts(x)
    c,d=parts(y)
    if not np.array_equal(a[:,:,0],c[:,:,0]) or np.any(b>d):raise ValueError("一択の結果と手数")
    if np.any(a[:,:,:,:3]>c[:,:,:,:3]) or np.any(a[:,:,:,4]>c[:,:,:,4]) or np.any(
            a[:,:,:,1]+a[:,:,:,3]>c[:,:,:,1]+c[:,:,:,3]):raise ValueError("王手を含む二択")


def run(tag,threads=2,report=False,guard=False):
    meta,_,records=sources(tag,GROUPS[tag])
    g,f=compare(tag,meta,records)
    source=ANCHOR if guard=="fixed" else GUARD if guard else SRC
    cfg=dict(inputs=meta,source=source,rule=even()["open3"])
    if not 1<=threads<=4:raise ValueError("並列数")
    compiled(guard)
    begin=time.monotonic()
    rows=[]
    with ThreadPoolExecutor(threads) as pool:
        for j in range(0,len(records),20):
            check_stop()
            part=records[j:j+20]
            info=dict(cfg,idx=[list(r[:3]) for r in part])
            name=ROOT/"data/regent"/tag/source[:12]/f"{j:05d}.npz"
            if not name.exists():
                x=np.stack(list(pool.map(lambda r:solve(r[3],guard),part)))
                verify(x,g[j:j+len(x)],f[j:j+len(x)])
                save(name,cfg=json.dumps(info),x=x)
            with np.load(name,allow_pickle=False) as f0:
                if json.loads(str(f0["cfg"]))!=info or len(f0["x"])!=len(part):raise ValueError("条件")
                rows.extend(f0["x"])
            if j%100==0:print(tag,len(rows),round(time.monotonic()-begin,1),flush=True)
    x=np.stack(rows)
    verify(x,g,f)
    if guard:guard_check(tag,x,guard=="fixed")
    results=table(x,records)
    if report:store(("regent-fixed-" if guard=="fixed" else "regent-quiet-" if guard else "regent-")+tag,dict(cfg,results=results,order=["usual","either"],
                                       sha=hashlib.sha256(x.tobytes()).hexdigest()))
    return x,records


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+",choices=list(GROUPS))
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    choices=p.add_mutually_exclusive_group()
    choices.add_argument("--guard",action="store_true")
    choices.add_argument("--fixed",dest="guard",action="store_const",const="fixed")
    opt=p.parse_args()
    low_priority()
    for tag in opt.tags:run(tag,opt.threads,opt.report,opt.guard)
