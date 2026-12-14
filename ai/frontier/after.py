"""実際に選んだ手（変更しない手を含む）の後、あと4手ですべての応手に勝てるか。"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import ctypes as ct
from functools import lru_cache
import hashlib
import json

import numpy as np

from .core import ROOT, TO, ptr
from .evidence import store
from .force import proof_library
from .reader import DATA, fingerprint, params, selected, tactical_sets
from .train import check_stop,low_priority


def source():
    return hashlib.sha256(b"".join(p.read_bytes() for p in (
        ROOT/"proof/after.cpp",ROOT/"engine/rules.hpp"))).hexdigest()


@lru_cache(maxsize=1)
def library():
    lib=proof_library("after",source())
    p,i=ct.c_void_p,ct.c_int
    lib.after_play.argtypes=[p,i,p,i,i,p]
    lib.after_play.restype=i
    return lib


def forced(ru,start,line,step):
    a=params(ru,start,line+step)
    data=np.zeros(3,np.int32)
    length=library().after_play(ptr(ru),start,ptr(a),len(a),len(line),ptr(data))
    if length not in (0,1,3,5):
        raise ValueError(("対象外の手順",length))
    return dict(length=length,reply=[v for v in data[:2].tolist() if v>=0],visits=int(data[2]))


def batch():
    ru,_=selected()
    path=DATA/("examples-"+fingerprint()[:12]+".json")
    reader=json.loads(path.read_text(encoding="utf8"))["tactical"]
    trials=list(tactical_sets(ru))
    if len(reader)!=len(trials):
        raise ValueError("対象局面数")
    jobs=[]
    for i,((item,_,_),r) in enumerate(zip(trials,reader)):
        if item["sample"]!=r["attack"]["sample"] or item["game"]!=r["attack"]["game"]:
            raise ValueError("対象が変わりました")
        q=r["estimates"]
        if not q["3"]["hit"] or q["5"]["hit"]:
            continue
        a=q["5"]
        jobs.append((i,item,[m for m in a["action"] if m>=0],a["high"]))
    return ru,jobs


def inspect(ru,job):
    i,item,step,high=job
    result=forced(ru,item["start"],item["prefix"],step)
    return dict(i=i,change=step[-1]==TO,high=high,action=step,**result)


def run(threads,report):
    low_priority()
    check_stop()
    library()
    ru,jobs=batch()
    with ThreadPoolExecutor(threads) as pool:
        examples=list(pool.map(lambda x: inspect(ru,x),jobs))
    result=dict(reader=fingerprint(),verifier=source(),n=len(jobs),
                outcomes={k:dict(Counter(r["length"] for r in examples if r["change"]==v))
                          for k,v in (("change",True),("stay",False))},
                rated_win=dict(Counter(r["length"] for r in examples if r["high"])),
                examined=sum(r["visits"] for r in examples))
    print(result)
    if report:
        store("reader-held",result)
        output=DATA/("held-"+fingerprint()[:12]+"-"+source()[:12]+".json")
        output.write_text(json.dumps(examples,separators=(",",":")),encoding="utf8")
    return result


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2,choices=range(1,6))
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    run(o.threads,o.report)
