"""枚数による早期の切り返しで、いままでなかった3手の勝ちが生まれるか。"""
from concurrent.futures import ThreadPoolExecutor
import argparse
import ctypes as c
import hashlib
import json

import numpy as np

from .arena import STORE,save
from .core import ROOT,ptr
from .evidence import files,store
from .force import HEADER,proof_library
from .material import BASE,TARGET,sources
from .measure import C
from .train import check_stop,low_priority

NAMES="idx ply step who less equal more old stay all nreply".split()
K={v:i for i,v in enumerate(NAMES)}


def engine():
    sha=hashlib.sha256((ROOT/"proof/material.cpp").read_bytes()+HEADER.read_bytes()).hexdigest()
    obj=proof_library("material",sha)
    f=obj.rescue_three
    if obj.rescue_width()!=len(K):raise ValueError("列数")
    f.argtypes=[c.c_void_p,c.c_int,c.c_void_p,c.c_int,c.c_void_p,c.c_int]
    f.restype=c.c_int
    return f,sha


def inspect(f,pair):
    check_stop()
    v,line=pair
    x=np.zeros((200,len(K)),np.int32)
    n=f(ptr(TARGET),int(v[C["start"]]),ptr(line),len(line),ptr(x),len(x))
    if n<1:raise ValueError(("再生",n,int(v[C["start"]])))
    if not np.all(x[:n,K["step"]]==np.arange(1,2*n,2)):raise ValueError("手数")
    return x[:n].copy()


def readback(threads,verify):
    fn,sha=engine()
    src=files(STORE/"pure")
    code=hashlib.sha256((sha+str(src)).encode()).hexdigest()
    path=BASE/("three-"+code[:20]+".npz")
    rows=sources()
    if not path.exists():
        if verify:raise ValueError("計算結果なし")
        with ThreadPoolExecutor(threads) as pool:
            parts=[]
            for i,t in enumerate(pool.map(lambda v:inspect(fn,v),rows)):
                parts.append(t)
                if i%400==399:print(i+1,len(rows),flush=True)
        save(path,sha=code,table=np.concatenate(parts),sizes=[len(t) for t in parts])
    with np.load(path) as z:
        if str(z["sha"])!=code:raise ValueError("観測記録が違います")
        x=z["table"]
        sizes=z["sizes"]
    if len(rows)!=len(sizes) or sizes.sum()!=len(x) or len(x)!=64353:raise ValueError("母数")
    return sha,src,rows,x,sizes


def summary(rows,x,sizes):
    v=np.stack([r[0] for r in rows])
    game=np.repeat(np.arange(len(rows)),sizes)
    start=v[:,C["start"]]
    lost=v[:,C["result"]]*v[:,C["who1"]]>0
    step=x[:,K["step"]]
    lt,eq,gt,old,stay=(x[:,K[name]]>=0 for name in ("less","equal","more","old","stay"))
    if np.any((lt|eq|gt)!=(x[:,K["all"]]>0)) or np.any(old&(step<23)):raise ValueError("勝ち筋の内訳")
    def games(mask):
        return np.bincount(game[mask],minlength=len(rows))>0
    def count(mask):
        return [int(np.sum(mask&(start==j))) for j in range(3)]
    def analyze(mask):
        at=mask&~(old|stay)
        return dict(opportunities=int(mask.sum()),games=count(games(mask)),extra=int(at.sum()),
                    new=count(games(at)),lost=count(games(at)&lost),
                    not_elsewhere=count(games(at)&~games(old)),early=count(games(at&(step<=15))),
                    lost_early=count(games(at&(step<=15))&lost))
    result={"regular":analyze(old),"all":analyze(lt|eq|gt)}
    for k,t in (("after",lt),("even",lt|eq),("lead",gt),("open",lt|eq|gt)):
        for j in (1,3,5):
            result[k+str(j)]=analyze(old|(t&(step>=j)))
    hits=[]
    for i in np.flatnonzero((lt|eq)&(step>=3)&~(old|stay)):
        g=game[i]
        move=x[i,K["less" if lt[i] else "equal"]]
        hits.append(dict(game=int(g),start=int(start[g]),lost=bool(lost[g]),ply=int(x[i,K["ply"]]),
                         step=int(step[i]),who=int(x[i,K["who"]]),move=int(move),
                         line=rows[g][1][:x[i,K["idx"]]].tolist()))
    return result,hits


def main():
    low_priority()
    p=argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    o=p.parse_args()
    sha,src,rows,x,sizes=readback(o.threads,o.verify)
    result,hits=summary(rows,x,sizes)
    for k in ("regular","even3","open3"):print(k,result[k])
    if o.report:
        store("rescue",dict(digest=sha,files=src,n=len(rows),decisions=len(x),plans=result))
        path=BASE/"rescue-lines.json"
        raw=json.dumps(hits,separators=(",",":"))+"\n"
        if path.exists() and path.read_text()!=raw:raise ValueError("棋譜が違います")
        if not path.exists():path.write_text(raw)


if __name__=="__main__":main()
