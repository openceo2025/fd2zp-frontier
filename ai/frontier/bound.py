"""即時の切り返しが全て詰む局面を、リバーシだけでも守れるか。
python -m frontier.bound --report
"""
import argparse
import ctypes as ct
from functools import lru_cache
import hashlib
import json

import numpy as np

from .core import ROOT,ptr
from .evidence import store
from .force import proof_library,HEADER
from .train import low_priority,check_stop

SOURCE=hashlib.sha256((ROOT/"proof/bound.cpp").read_bytes()+HEADER.read_bytes()).hexdigest()
INFILE=ROOT/"reports/frontier-next/ceiling-cons.json"
CAP=200_000_000


@lru_cache(maxsize=1)
def solver():
    f=proof_library("bound",SOURCE).bound_disc
    f.argtypes=[ct.c_uint64,ct.c_uint64,ct.c_int,ct.c_longlong,ct.c_void_p]
    f.restype=ct.c_int
    return f


def adjudicate(player,other,depth=-1,limit=CAP):
    data=np.zeros((64,4),np.int64)
    boards=[]
    for side in (player,other):
        if len(set(side))!=len(side) or not all(0<=at<64 for at in side):
            raise ValueError("board")
        boards.append(sum(1<<int(at) for at in side))
    n=solver()(*boards,depth,limit,ptr(data))
    if not 0<n<=64:raise ValueError("no move or invalid input")
    return [dict(zip(("move","score","visits","cache"),row)) for row in data[:n].tolist()]


def interval(a,b):
    lower=-1 if a==-2 else a
    upper=1 if b==-2 else b
    if lower>upper:raise ValueError("inconsistent bounds")
    return lower,upper


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    data=json.loads(INFILE.read_text(encoding="utf8"))
    table=[]
    for row in data:
        result={}
        assert row["stage"]==1 and row["empty"]==64-len(row["player"])-len(row["other"])
        for name,depth in (("stay",-1),("free",23)):
            check_stop()
            scored=adjudicate(row["player"],row["other"],depth)
            result[name]=scored
            print(row["id"],name,[x["score"] for x in scored],sum(x["visits"] for x in scored),flush=True)
        if [x["move"] for x in result["stay"]]!=[x["move"] for x in result["free"]]:
            raise AssertionError("moves")
        bounds=[interval(a["score"],b["score"]) for a,b in zip(result["stay"],result["free"])]
        table.append(dict(row,**result,bounds=bounds,best=[max(x) for x in zip(*bounds)]))
    if o.report:store("bound",dict(source=SOURCE,input_sha256=hashlib.sha256(INFILE.read_bytes()).hexdigest(),
                                   cap=CAP,unresolved=-2,results=table))


if __name__=="__main__":
    main()
