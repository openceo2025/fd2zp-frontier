"""「この着手で変えても、待ってもいいか」を5手の全幅探索で検算。"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import re
import time

import numpy as np

from .arena import read,save,sha,STORE
from .core import ROOT,ptr,rules
from .evidence import store
from .force import DIR,K,proof_library,fingerprint as check_source
from .train import check_stop,low_priority

DEST=ROOT/"data"/"trump"
FIELDS="move offer a3 a5 aLoss b3 b5 bLoss c5 cLoss replies sites safe safe0 safeSites safeSites0".split()
F={k:i for i,k in enumerate(FIELDS)}


def fingerprint():
    return hashlib.sha256(b"".join(p.read_bytes() for p in (
        ROOT/"proof/joker.cpp",ROOT/"engine/rules.hpp"))).hexdigest()


@lru_cache(maxsize=1)
def library():
    lib=proof_library("joker",fingerprint())
    p,i=ct.c_void_p,ct.c_int
    if lib.joker_cols()!=len(FIELDS):
        raise ValueError("列数が一致しません")
    lib.joker_proof.argtypes=[p,i,p,i,p,i,p]
    lib.joker_proof.restype=i
    return lib


def probe(ru,start,prefix):
    if not (ru.dtype==np.float32 and ru.shape==(24,) and ru.flags.c_contiguous):
        raise ValueError("対局設定")
    seq=np.ascontiguousarray(prefix,dtype=np.uint16)
    out=np.empty((600,len(FIELDS)),np.int32)
    visited=ct.c_longlong()
    n=library().joker_proof(ptr(ru),start,ptr(seq),len(seq),ptr(out),out.size,ct.byref(visited))
    if n<1:
        raise ValueError(("検査対象外",n))
    return out[:n].copy(),visited.value


def samples(tag,key):
    current=None
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        spec=cfg["rules"][key]
        if current is not None and current!=spec:
            raise ValueError("複数の版")
        current=spec
        with np.load(DIR/tag/key/(path.stem+"-full.npz"),allow_pickle=False) as z:
            digest=check_source()+sha(path)
            if str(z["digest"])!=digest:
                raise ValueError("元の検算が古い")
            table=z["block"]
        yield path.stem,spec,x,lines,table,digest


def task(ru,x,lines,r):
    j=int(r[K["game"]])
    i=int(r[K["decision"]])
    a,nodes=probe(ru,int(x[j,1]),lines[j][:i])
    if (len(a)!=r[K["moves"]] or sum(a[:,F["offer"]])!=r[K["legal"]]
            or sum(a[:,F["a3"]])!=r[K["force"]]):
        raise ValueError(("先の全手検査と一致しません",j,i))
    if np.any(a[:,F["b5"]]<a[:,F["c5"]]) or np.any(a[:,F["bLoss"]]>a[:,F["cLoss"]]):
        raise ValueError("単調性の違反")
    if np.any(a[:,F["safeSites0"]]>a[:,F["sites"]]) or np.any(a[:,F["safe0"]]>a[:,F["replies"]]):
        raise ValueError("応手数")
    return a,nodes


def calculate(tag,key,threads):
    library()
    t=time.time()
    out=[]
    places=0
    for stem,spec,x,lines,table,src in samples(tag,key):
        ru=rules(**spec)
        rows=[]
        digest=src+fingerprint()
        with ThreadPoolExecutor(threads) as pool:
            for k in range(0,len(table),160):
                check_stop()
                block=table[k:k+160]
                p=DEST/tag/key/(stem+"-"+str(k)+".npz")
                if not p.exists():
                    values=list(pool.map(lambda r:task(ru,x,lines,r),block))
                    save(p,rows=np.concatenate([a for a,_ in values]),
                         nodes=np.array([n for _,n in values],np.int64),digest=digest)
                with np.load(p,allow_pickle=False) as z:
                    if str(z["digest"])!=digest:
                        raise ValueError("条件が一致しません")
                    arr,nodes=z["rows"],z["nodes"]
                if len(arr)!=sum(block[:,K["moves"]]) or len(nodes)!=len(block):
                    raise ValueError("手数の不一致")
                data=np.split(arr,np.cumsum(block[:-1,K["moves"]]))
                rows.extend(zip(data,nodes.tolist()))
                places+=len(data)
                print(stem,k,len(table),places,round(time.time()-t,1),int(nodes.sum()),flush=True)
        for r,(a,nodes) in zip(table,rows):
            j=int(r[K["game"]])
            i=int(r[K["decision"]])
            who=int(r[K["who"]])
            out.append(dict(sample=stem,game=j,token=i,start=int(x[j,1]),actor=who,
                            ply=int(r[K["ply"]]),step=int(r[K["step"]]),phase=int(r[K["phase"]]),
                            actual=int(lines[j][i]),change=bool(r[K["used"]]),nodes=nodes,table=a))
    if not out:
        raise ValueError("対象なし")
    return out

def describe(r):
    a=r["table"]
    off=a[:,F["offer"]].astype(bool)
    aw=a[:,F["a5"]].astype(bool)
    bw=a[:,F["b5"]].astype(bool)
    cw=a[:,F["c5"]].astype(bool)
    al=a[:,F["aLoss"]].astype(bool)
    bl=a[:,F["bLoss"]].astype(bool)
    cl=a[:,F["cLoss"]].astype(bool)
    b=a[:,F["safeSites"]]
    c=a[:,F["safeSites0"]]
    count=a[:,F["sites"]]
    idx=np.flatnonzero(a[:,F["move"]]==r["actual"])
    if not off.any() or len(idx)!=1 or r["change"] and not off[idx[0]]:
        raise ValueError("実際の手")
    i=idx[0]
    actual=aw[i] if r["change"] else bw[i]
    safe=(~bl)&~bw
    return dict(
        actions=len(a), offers=int(off.sum()), actualWin=int(actual),
        a3=int(a[:,F["a3"]].any()), a=int(aw.any()), b=int(bw.any()), c=int(cw.any()),
        allAlose=int(al[off].all()), allBlose=int(bl.all()), allClose=int(cl.all()),
        sameBoth=int((aw&bw).any()),sameAonly=int((aw&~bw).any()),
        sameBonly=int((off&bw&~aw).any()), sameBNeedsRight=int((off&bw&~cw).any()),
        bothNeedRight=int((aw&bw&~cw).any()), sameOppositeA=int((aw&bl).any()),
        sameOppositeB=int((bw&al).any()), sameSaved=int((cl&~bl).any()),
        less=int((c>b).any()), squeeze=int(((c>=3)&(b<=1)).any()),
        squeezeNoWin=int((safe&(c>=3)&(b<=1)).any()),
        playedReduction=int(not r["change"] and c[i]>b[i]),
        playedWait=int(not r["change"]), playedBoth=int(aw[i] and bw[i]),
        possible=int((count>0).sum()), reducedMoves=int((c>b).sum()),
        sites=int(count.sum()), safe0=int(c.sum()), safe=int(b.sum()),
        respond=int(a[:,F["replies"]].sum()), responses0=int(a[:,F["safe0"]].sum()),
        responses=int(a[:,F["safe"]].sum()),
        changed=int(r["change"]), deliberate=int(not r["change"] and off[i]),
        loss=int(al[i] if r["change"] else bl[i]), changeableWinB=int((bw&off).any()),
        choiceSaves=int(not cl.all() and bl.all()))


def summarize(rows):
    if not rows:
        return dict(n=0)
    vals=[r["facts"] for r in rows]
    total={k:sum(d[k] for d in vals) for k in vals[0]}
    if total.pop("choiceSaves") or total["safe0"]<total["safe"]:
        raise ValueError("選択を増やすと悪くなる")
    outcomes=Counter("".join(str(d[k]) for k in ("a","b","c")) for d in vals)
    return dict(n=len(rows),games=len({(r["sample"],r["game"]) for r in rows}),
                **total, outcomes=dict(sorted(outcomes.items())),
                winMoves=sum(d["a"] or d["b"] for d in vals),
                cutOnly=sum(d["a"] and not d["b"] for d in vals),
                waitOnly=sum(d["b"] and not d["a"] for d in vals),
                threat=sum(d["b"] and not d["c"] for d in vals),
                anyBoth=sum(d["a"] and d["b"] for d in vals),
                onlyByWait=sum(d["b"] and not d["a"] and not d["c"] for d in vals),
                onlyByCutLoss=sum(d["a"] and d["allBlose"] for d in vals),
                onlyByWaitLoss=sum(d["b"] and d["allAlose"] for d in vals),
                mustKeepRight=sum(d["allClose"] and not d["allBlose"] for d in vals),
                rightStopsLoss=sum(d["allClose"] and not d["allBlose"] and not d["a"] for d in vals))


def report(tag,key,rows,saving):
    first={}
    for r in rows:
        r["facts"]=describe(r)
        first.setdefault((r["sample"],r["game"]),r)
    out=dict(tag=tag,key=key,digest=fingerprint(),nodes=sum(r["nodes"] for r in rows),
             all=summarize(rows),first=summarize(list(first.values())))
    for phase in (1,2):
        q=[r for r in rows if r["phase"]==phase]
        cat=dict(all=summarize(q),first=summarize([r for r in first.values() if r["phase"]==phase]))
        for a,b in ((1,15),(16,30),(31,400)):
            cat[str(a)]=summarize([r for r in q if a<=r["step"]<=b])
        out[str(phase)]=cat
    for k in ("all","first"):
        v=out[k]
        print(k,v["n"],"games",v["games"],v["outcomes"],"A or B",v["winMoves"],"same",v["sameBoth"],
              "hold matters",v["threat"],"only",v["onlyByWait"],"lost responses",v["safe0"]-v["safe"])
    if saving:
        store("trump-"+tag+"-"+key,out)
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("key")
    p.add_argument("--report",action="store_true")
    p.add_argument("--threads",type=int,default=2,choices=range(1,6))
    o=p.parse_args()
    if not all(re.fullmatch(r"[\w-]+",k) for k in (o.tag,o.key)):
        raise ValueError("対象")
    low_priority()
    report(o.tag,o.key,calculate(o.tag,o.key,o.threads),o.report)


if __name__=="__main__":
    main()
