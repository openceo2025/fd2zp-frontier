"""最後の切り札を使わずに決める攻めと、チェスへ切る攻めの両立。"""
import argparse
import ctypes as ct
from collections import Counter,defaultdict
from functools import lru_cache
import hashlib
from pathlib import Path

import numpy as np

from .arena import STORE,read
from .core import ROOT,ptr,rules
from .evidence import files,store
from .force import proof_library
from .train import check_stop,low_priority

FIELDS="index side step empty move option now actions pure floor answers win draw mate safe least used stayed".split()
DETAIL="reply margin attack replies check".split()
C={k:i for i,k in enumerate(FIELDS)}


def fingerprint():
    return hashlib.sha256(b''.join((ROOT/p).read_bytes() for p in (
        "proof/force.cpp","engine/rules.hpp","proof/reserve.cpp"))).hexdigest()


@lru_cache(maxsize=1)
def module():
    dll=proof_library("reserve",fingerprint())
    if dll.reserve_width()!=100*len(FIELDS)+len(DETAIL):
        raise ValueError("検査表の幅")
    p,i=ct.c_void_p,ct.c_int
    dll.reserve_scan.argtypes=[p,p,i,i,i,p,i]
    dll.reserve_scan.restype=i
    return dll


def scan(ru,line,target=-1,choice=-1):
    if ru.shape!=(24,) or ru.dtype!=np.float32 or not ru.flags.c_contiguous or len(line)>810:
        raise ValueError("入力")
    seq=np.ascontiguousarray(line,dtype=np.uint16)
    values=np.zeros((900,len(FIELDS)),np.int32) if target<0 else np.zeros((64,len(DETAIL)),np.int32)
    n=module().reserve_scan(ptr(ru),ptr(seq),len(seq),target,choice,ptr(values),values.size)
    if n<0:
        raise ValueError(("検算失敗",n))
    return values[:n].copy()


def masks(a):
    if a.ndim!=2 or a.shape[1]!=len(FIELDS):
        raise ValueError("盤面")
    col=lambda k:a[:,C[k]]
    if not np.array_equal(col("mate")+col("safe"),col("answers")) or (col("floor")>col("pure")).any():
        raise ValueError("応手数か石差")
    # 「詰みを防ぐと石数で勝てる」。全応手が詰む場合を区別。
    loss=col("floor")<0
    win=(col("safe")>0)&(col("least")>0)&(col("mate")>0)
    double=loss&win
    strict=double&(col("pure")<0)
    return dict(all=np.ones(len(a),bool),option=col("option")>0,mate_now=col("now")>0,
        losing=loss,all_mate=loss&(col("mate")>0)&(col("safe")==0),
        draw_only=(col("floor")==0)&win,double=double,offered=double&(col("option")>0),
        actually_waited=double&(col("stayed")>0),strict=strict,
        strict_offer=strict&(col("option")>0),strict_played=strict&(col("stayed")>0))


def example(ru,hand,line,table,idx):
    row=table[idx]
    i=int(row[C["index"]])
    sub=table[table[:,C["index"]]==i]
    if len(sub)!=row[C["actions"]] or sub[:,C["used"]].sum()!=1:
        raise ValueError("全着手の漏れ")
    data=scan(ru,line,i,int(row[C["move"]]))
    if not(len(data)==row[C["answers"]] and sum(data[:,2]>=0)==row[C["mate"]] and
           min(data[:,1])==row[C["floor"]] and min(data[data[:,2]<0,1])==row[C["least"]]):
        raise ValueError("手順との不整合")
    return dict(source=hand,prefix=line[:i].tolist(),actual=int(line[i]),
                action=dict(zip(FIELDS,row.tolist())),immediate=int(sub[:,C["now"]].sum()),
                replies=[dict(zip(DETAIL,r.tolist())) for r in data])


def counts(n,events,places):
    return {k:dict(actions=events[k],states=places[k],games=n[k]) for k in events}


def examine(tag,keys):
    plan=None
    tables=defaultdict(list)
    links=defaultdict(list)
    cases=[]
    total=Counter();cut=Counter()
    for path in sorted((STORE/tag).glob("*.npz")):
        check_stop()
        cfg,x,lines=read(path)
        if plan is None:
            plan=cfg["rules"]
        if list(cfg["rules"].items())!=list(plan.items()):
            raise ValueError("試験の中で版が違います")
        for k,r in plan.items():
            if keys and k not in keys: continue
            if r["order"]!=1 or r["limit2"] or r["limit1"] or r.get("crown",0)<1 or r["changes"]!=2:
                continue
            ru=rules(**r)
            candidates=np.flatnonzero((x[:,0]==list(plan).index(k))&(x[:,1]==1))
            for j in candidates:
                if x[j,4]==9:
                    cut[k]+=1
                    continue
                idx=total[k];total[k]+=1
                if x[j,7]==1: continue
                table=scan(ru,lines[j])
                if not len(table): continue
                tables[k].append(table)
                links[k].append(np.full(len(table),idx,dtype=int))
                for ix in np.flatnonzero(masks(table)["double"]):
                    v=example(ru,[path.name,int(j)],lines[j],table,int(ix))
                    cases.append(dict(key=k,**v))
    if not total or (keys and set(total)!=set(keys)):
        raise ValueError("対象の対局がありません")
    summary={}
    for k,t in total.items():
        a=np.concatenate(tables[k]) if tables[k] else np.empty((0,len(FIELDS)),int)
        ids=np.concatenate(links[k]) if links[k] else np.empty(0,int)
        positions=ids*1000+a[:,C["index"]]
        ways=masks(a)
        no_fast=~np.isin(positions,positions[ways["mate_now"]])
        ways["strict_no_immediate"]=ways["strict"]&no_fast
        d=counts({v:len(np.unique(ids[m])) for v,m in ways.items()},
                 {v:int(m.sum()) for v,m in ways.items()},
                 {v:len(np.unique(positions[m])) for v,m in ways.items()})
        summary[k]=dict(n=t,cut=cut[k],**d)
    return dict(tag=tag,files=files(STORE/tag),proof=fingerprint(),rules={k:plan[k] for k in summary},
                counts=summary,examples=cases)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--keys",nargs="+")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if Path(o.tag).name!=o.tag: p.error("試験名")
    low_priority()
    d=examine(o.tag,o.keys)
    for k,r in d["counts"].items():
        if r["double"]["states"] or k in ("wave","k3h3"):
            print(k,r["all"],r["double"],r["strict"],r["actually_waited"],flush=True)
    print("count",len(d["examples"]))
    if o.report:
        store("reserve-"+o.tag+("-"+"-".join(o.keys) if o.keys else ""),d)


if __name__=="__main__":
    main()
