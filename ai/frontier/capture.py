"""チェスから囲碁へ。どこに応じられても次に石を取れる筋を、全手番から探す。"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import ctypes as ct
from functools import lru_cache
import hashlib
import re

import numpy as np

from .arena import read,save,sha,STORE
from .core import ROOT,rules,ptr
from .evidence import files,store
from .force import proof_library
from .train import low_priority,check_stop

DIR=ROOT/"data"/"capture"
FIELDS=("token ply phase local who check moves legal best ties move guard finish "
        "replies active sites bonus self chess_take actual played").split()
K={k:i for i,k in enumerate(FIELDS+["game"])}


def fingerprint():
    return hashlib.sha256(b"".join(p.read_bytes() for p in (
        ROOT/"proof/capture.cpp",ROOT/"engine/rules.hpp"))).hexdigest()


@lru_cache(maxsize=1)
def library():
    lib=proof_library("capture",fingerprint())
    if lib.capture_width()!=len(FIELDS):
        raise ValueError("列数が一致しません")
    i=ct.c_int
    p=ct.c_void_p
    lib.capture_scan.argtypes=[p,i,p,i,p,i]
    lib.capture_scan.restype=i
    return lib


def scan(rule,start,line):
    if not (rule.dtype==np.float32 and rule.shape==(24,) and rule.flags.c_contiguous):
        raise ValueError("設定の形式")
    tokens=np.ascontiguousarray(line,dtype=np.uint16)
    data=np.empty((400,len(FIELDS)),np.int32)
    count=library().capture_scan(ptr(rule),int(start),ptr(tokens),len(tokens),ptr(data),data.size)
    if count<0:
        raise ValueError(("解析範囲外",count))
    return data[:count].copy()


def batches(tag,key,threads):
    if not 1<=threads<=6 or not all(re.fullmatch(r"[\w-]+",k) for k in (tag,key)):
        raise ValueError("調査条件")
    spec=None
    for path in sorted((STORE/tag).glob("*.npz")):
        check_stop()
        cfg,x,lines=read(path)
        if spec is not None and spec!=cfg["rules"][key]:
            raise ValueError("版が混在")
        spec=cfg["rules"][key]
        index=list(cfg["rules"]).index(key)
        ids=np.flatnonzero((x[:,0]==index)&(x[:,1]!=1))
        ids=ids[x[ids,4]!=9]
        cache=DIR/tag/key/path.name
        digest=fingerprint()+sha(path)
        if cache.exists():
            with np.load(cache,allow_pickle=False) as a:
                if str(a["digest"])!=digest:
                    raise ValueError("検算の条件が変更されました")
                data=a["data"]
        else:
            library()
            ru=rules(**spec)
            def call(j):
                a=scan(ru,int(x[j,1]),lines[j])
                return np.column_stack((a,np.full(len(a),j,dtype=np.int32)))
            with ThreadPoolExecutor(threads) as pool:
                tables=list(pool.map(call,ids))
            data=np.concatenate(tables) if tables else np.empty((0,len(K)),np.int32)
            save(cache,data=data,digest=digest)
        yield path,spec,x,lines,ids,data


def summarize(tag,key,threads):
    all_rows=[]
    games=Counter()
    offset=0
    for path,spec,x,_,ids,d in batches(tag,key,threads):
        for m in (0,2):
            games[m]+=int((x[ids,1]==m).sum())
        d[:,K["game"]]+=offset
        offset+=len(x)
        all_rows.append(d)
        print(path.name,key,len(d),int((d[:,K["best"]]>0).sum()),flush=True)
    a=np.concatenate(all_rows)
    summary={}
    for mode in (0,2):
        v=a[a[:,K["phase"]]==(1 if mode==0 else 2)]
        def count(selection):
            chosen=v[selection]
            actual=(chosen[:,K["actual"]]>=chosen[:,K["best"]])&(chosen[:,K["played"]]>0)
            return dict(opportunities=len(chosen),games=len(np.unique(chosen[:,K["game"]])),
                 one_move=int((chosen[:,K["ties"]]==1).sum()),from_check=int(chosen[:,K["check"]].sum()),
                 played=int(actual.sum()),played_games=len(np.unique(chosen[actual,K["game"]])))
        summary[str(mode)]=dict(games=games[mode],available=len(v),legal=int(v[:,K["legal"]].sum()),
             peak=int(v[:,K["best"]].max(initial=0)),
             at_least={str(i):count(v[:,K["best"]]>=i) for i in (1,2,3,4,5,8,10)})
    return dict(spec=spec,starts=summary)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    d=dict(tag=o.tag,inputs=files(STORE/o.tag),code=fingerprint(),variants={})
    for k in o.keys:
        r=summarize(o.tag,k,o.threads)
        d["variants"][k]=r
        for mode,s in r["starts"].items():
            print(k,mode,s["available"],s["peak"],[v["games"] for v in s["at_least"].values()])
    if o.report:
        store("capture-"+o.tag+"-"+"-".join(o.keys),d)


if __name__=="__main__":
    main()
