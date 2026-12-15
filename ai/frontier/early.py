"""最初にチェスへ移れるのはどちらか。リバーシの第4手までの有限木。"""
import argparse
import ctypes as ct
import hashlib
import json

import numpy as np

from .arena import save,V13
from .core import ROOT,ptr,rules
from .evidence import store
from .force import proof_library
from .train import check_stop,low_priority


def source():
    return hashlib.sha256(b"".join(p.read_bytes() for p in (
        ROOT/"proof"/"early.cpp",ROOT/"proof"/"force.cpp",ROOT/"engine"/"rules.hpp"))).hexdigest()


def calculate(both):
    opts=dict(V13,limit2=0,crown=1,hold1=0,hold2=3,nocheck=int(both))
    sha=source()
    path=ROOT/"data"/"early"/f"{sha}-{int(both)}.npz"
    if not path.exists():
        lib=proof_library("early",sha)
        p,i=ct.c_void_p,ct.c_int
        lib.early_tree.argtypes=[p,p,i]
        lib.early_tree.restype=i
        r=rules(**opts)
        x=np.empty((1000000,11),dtype=np.int32)
        n=lib.early_tree(ptr(r),ptr(x),len(x))
        if not 0<n<=len(x):
            raise ValueError(("棋譜の検査",n))
        save(path,cfg=json.dumps(opts),x=x[:n])
    with np.load(path,allow_pickle=False) as z:
        if json.loads(str(z["cfg"]))!=opts:
            raise ValueError("条件")
        return z["x"]


def forced(parent,levels,eligible,goal,who):
    """どちらかが先に切れる瞬間まで。1は黒、0は白。手を指す側によって存在と全称を切り替える。"""
    can=np.zeros(len(parent),bool)
    outcomes=[]
    for ply in (4,3,2,1):
        own=(ply%2)==who
        i=levels[ply-1]
        win=np.where(eligible[i],goal[i]&own,can[i])
        if ply==1:
            return bool(win.any() if own else win.all()),outcomes[::-1]
        group=parent[i]
        g,starts=np.unique(group,return_index=True)
        if (np.diff(group)<0).any() or (g<0).any():
            raise ValueError("木の並び")
        reduce=np.logical_or if own else np.logical_and
        can[g]=reduce.reduceat(win,starts)
        outcomes.append(int(can[g].sum()))
    raise ValueError("空の木")


def stats(x,k,opening):
    parent,depth,amount,valid,mate,check,end=x[:,:7].T
    levels=[np.flatnonzero(depth==s) for s in range(1,5)]
    eligible=(valid>0)&(amount>=k)&(depth>=opening)
    tactic=eligible&(mate>0)
    first=np.zeros(len(x),bool)
    reachable=np.zeros(len(x),bool)
    for s,i in enumerate(levels):
        reachable[i]=True if not s else (reachable[parent[i]]&~eligible[parent[i]])
        first[i]=eligible[i]&reachable[i]
    byDepth=[]
    for i in levels:
        row=dict(lines=len(i),offers=int(eligible[i].sum()),first=int(first[i].sum()),
                 causesCheck=int((eligible[i]&(check[i]>0)).sum()),forcesMate=int(tactic[i].sum()),
                 quietMate=int((tactic[i]&(check[i]==0)).sum()),
                 ends=int(end[i].sum()),withoutEarlier=int(reachable[i].sum()),
                 firstForcesMate=int((tactic[i]&first[i]).sum()))
        byDepth.append(row)
    ownership={}
    for who,side in enumerate(("W","B")):
        ok,sub=forced(parent,levels,eligible,eligible,who)
        w,m=forced(parent,levels,eligible,tactic,who)
        ownership[side]=dict(canForceFirst=ok,canForceMateAtFirst=w,firstByNode=sub,mateByNode=m)
    if all(v["canForceFirst"] for v in ownership.values()):
        raise ValueError("同時に先着")
    last=levels[3]
    origin=parent[last[tactic[last]]]
    packed=np.unique(origin)
    ids=np.flatnonzero(tactic)
    return dict(minimum=k,fromMove=opening,byDepth=byDepth,ownership=ownership,
                beforeFourth=int(len(packed)),
                earliestExample=x[ids[0],7:].tolist() if len(ids) else None)


def analyze(report):
    doc=dict(hash=source(),results={})
    for both in (False,True):
        check_stop()
        x=calculate(both)
        rows={}
        for k in range(1,5):
            for t in (1,2,3,4):
                z=stats(x,k,t)
                rows[f"k{k}a{t}"]=z
                if t in (1,3):
                    print(both,k,t,[v["offers"] for v in z["byDepth"]],z["beforeFourth"],
                          [k for k,v in z["ownership"].items() if v["canForceFirst"]],flush=True)
        doc["results"]["both" if both else "own"]=rows
        if both:
            m=(x[:,2]>=3)&(x[:,4]==1)
            doc["winsBoth"]=[line[line>=0].tolist() for line in x[m,7:]]
            continue
        if int(x[:,4].sum())<=10000:
            doc["wins"]=[line[line>=0].tolist() for line in x[x[:,4]==1,7:]]
        else:
            ids=np.flatnonzero(x[:,4]==1)
            doc["subset"]=True
            doc["wins"]=[line[line>=0].tolist() for line in x[ids[::1+len(ids)//10000],7:]]
    if report:store("early-4",doc)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    low_priority()
    analyze(p.parse_args().report)
