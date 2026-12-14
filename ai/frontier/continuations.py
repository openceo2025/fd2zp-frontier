"""短い読みの評価が詰み相当になった手を、切り捨てのない3手・5手の別探索で照合。"""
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
from .reader import DATA, fingerprint, params, rank, selected, tactical_sets
from .train import check_stop,low_priority


def source():
    return hashlib.sha256(b"".join(p.read_bytes() for p in (
        ROOT/"proof/continuation.cpp",ROOT/"engine/rules.hpp"))).hexdigest()


@lru_cache(maxsize=1)
def library():
    lib=proof_library("continuation",source())
    p,i=ct.c_void_p,ct.c_int
    lib.continuing.argtypes=[p,i,p,i,p]
    lib.continuing.restype=i
    return lib


def verify(ru,start,line):
    a=params(ru,start,line)
    data=np.zeros(3,np.int32)
    length=library().continuing(ptr(ru),start,ptr(a),len(a),ptr(data))
    if length not in (0,3,5):
        raise ValueError(("対象外の手順",length))
    return dict(length=length,replies=int(data[0]),exception=int(data[1]),visits=int(data[2]))


def inspect(ru,pair):
    structure,record=pair
    out={}
    seen={}
    for index,which in enumerate(("attack","control")):
        item=structure[index]
        if not item:
            continue
        if record[which]["sample"]!=item["sample"] or record[which]["game"]!=item["game"]:
            raise ValueError("例の並びが異なります")
        prefix=item["prefix"]
        start=item["start"]
        reader={}
        for d in ("2","3","5"):
            e=record["estimates"][d]
            _,ranking=rank(ru,start,prefix,int(d))
            a=ranking[0]
            if which=="attack" and a[:2]!=e["action"]:
                raise ValueError("読み手が違います")
            if a[1]!=TO:
                reader[d]=dict(key="other")
                continue
            k=which,a[0]
            if k not in seen:
                seen[k]=verify(ru,start,prefix+a[:2])
            v=seen[k]
            if (v["length"]==3)!=(which=="attack" and e["hit"]):
                raise ValueError("全探索の3手と矛盾")
            reader[d]=dict(key=str(v["length"]),move=a[0],top=a[-1]>=30000,
                           tied=sum(b[-1]==a[-1] for b in ranking),**v)
        out[which]=reader
    return out


def summarize(examples):
    answer={}
    for k in ("attack","control"):
        rows=[entry[k] for entry in examples if k in entry]
        answer[k]=dict(n=len(rows))
        for d in ("2","3","5"):
            values=[v[d] for v in rows]
            answer[k][d]=dict(outcome=dict(Counter(r["key"] for r in values)),
                               rated_win=dict(Counter(r["key"] for r in values if r.get("top"))),
                               work=sum(r.get("visits",0) for r in values))
    answer["other_after_three"]=dict(Counter(r["attack"]["5"]["key"] for r in examples
                                              if r["attack"]["3"]["key"]=="3" and r["attack"]["5"]["key"]!="3"))
    return answer


def run(threads,report):
    low_priority()
    check_stop()
    library()
    ru,_=selected()
    path=DATA/("examples-"+fingerprint()[:12]+".json")
    reader=json.loads(path.read_text(encoding="utf8"))["tactical"]
    trials=list(tactical_sets(ru))
    if len(reader)!=len(trials):
        raise ValueError("対象局面数")
    with ThreadPoolExecutor(threads) as pool:
        examples=list(pool.map(lambda x: inspect(ru,x),zip(trials,reader)))
    result=dict(reader=fingerprint(),verifier=source(),**summarize(examples))
    print(json.dumps(result,ensure_ascii=False))
    if report:
        store("reader-verified",result)
        output=DATA/("verified-"+fingerprint()[:12]+"-"+source()[:12]+".json")
        output.write_text(json.dumps(examples,separators=(",",":")),encoding="utf8")
    return result


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2,choices=range(1,6))
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    run(o.threads,o.report)
