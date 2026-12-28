"""リバーシ開始の12手目に、誰が変更の先を取れるか。3手の全合法手による追加検査。"""
import argparse
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import subprocess

import numpy as np

from . import force
from . import service_plan as p
from .core import REPLY, REV, PASS, ptr, rules
from .service_results import verified, FINALS
from .train import low_priority, check_stop

SRC=p.ROOT/"proof/service_initiative.cpp"
CHECK=p.ROOT/"proof/check-initiative.mjs"


@lru_cache(maxsize=1)
def library():
    dll=force.proof_library("service_initiative",hashlib.sha256(SRC.read_bytes()+force.HEADER.read_bytes()).hexdigest())
    dll.initiative.argtypes=[ct.c_void_p,ct.c_void_p,ct.c_int,ct.c_void_p,ct.c_int]
    dll.initiative.restype=ct.c_int
    return dll


def inspect(ru,prefix):
    if not REPLY or ru.shape!=(24,) or ru.dtype!=np.float32 or not ru.flags.c_contiguous:
        raise ValueError("ルールの符号化")
    buf=np.ascontiguousarray(prefix,np.uint16)
    if buf.shape!=(10,):raise ValueError("10手目まで必要")
    out=np.zeros((700,5),np.int32)
    n=library().initiative(ptr(ru),ptr(buf),len(buf),ptr(out),out.size)
    if n<=0:raise ValueError(("序盤の検査",n))
    return out[:n].copy()


def classify(table,played):
    actions,replies,opens,ends,next_turn=table.T
    if (len(np.unique(actions))!=len(actions) or (table<0).any() or
            (opens+ends+next_turn>replies).any() or not (actions==played).any()):
        raise ValueError("12手目の数え方")
    at=int(np.flatnonzero(actions==played)[0])
    safe=(replies>0)&(opens==0)&(ends==0)
    ensure=safe&(next_turn==replies)
    return dict(choices=len(actions),replies=int(replies.sum()),allow=bool(opens[at]),
            cannot_prevent=bool((opens>0).all()),safe=bool(safe.any()),played_safe=bool(safe[at]),
            ensure=int(ensure.sum()),played_ensure=bool(ensure[at]),
            locations=len(set(64 if code==PASS else int(code)&63 for code in actions[ensure])),
            first_action=int(actions[ensure][0]) if ensure.any() else None)


def crosscheck(examples,ru):
    payload=[]
    for bucket in examples.values():
        for row in bucket:
            table=inspect(ru,row["prefix"])
            payload.append(json.dumps(dict(prefix=row["prefix"],expected=table.tolist())))
    result=subprocess.run(["node",str(CHECK)],cwd=p.ROOT,input="\n".join(payload)+"\n",
                          text=True,encoding="utf8",capture_output=True,timeout=240)
    if result.returncode:raise ValueError(result.stderr)
    counts=json.loads(result.stdout)
    if not payload or counts["samples"]!=len(payload):raise ValueError("独立検査")
    return counts


def run(name):
    meta,_=verified(name)
    stage=p.BY_NAME[name]
    key,=meta["rules"]
    if key!="entry6-ordinary":raise ValueError(key)
    ru=rules(**meta["rules"][key])
    cache={}
    records=[]
    examples={}
    excluded=0
    for file,_ in stage.blocks():
        check_stop()
        with np.load(p.GAMES/stage.tag/file,allow_pickle=False) as data:
            x=data["x"]
            off=data["offsets"]
            moves=data["moves"]
        with np.load(force.DIR/stage.tag/key/(file[:-4]+"-short.npz"),allow_pickle=False) as data:
            if str(data["digest"])!=force.fingerprint()+meta["blocks"][file]["sha256"]:
                raise ValueError("合法手の検査元")
            entries=data["block"]
        k=force.K
        first={}
        for row in entries[entries[:,k["phase"]]==1]:
            ident=int(row[k["game"]])
            first[ident]=min(first.get(ident,999),int(row[k["ply"]]))
        for i in np.flatnonzero(x[:,1]==REV):
            if x[i,4]==9:raise ValueError("打切りの再検討が必要")
            if x[i,8]<11:
                excluded+=1
                continue
            line=moves[off[i]:off[i+1]]
            prefix=tuple(map(int,line[:10]))
            action=int(line[10])
            if prefix not in cache:cache[prefix]=inspect(ru,prefix)
            item=classify(cache[prefix],action)
            early=first.get(i)
            if (item["allow"]!=(early==12) or (early and early<12) or
                    (item["played_ensure"] and early!=13)):
                raise ValueError("機会の手数")
            item.update(ply=early,used12=bool(x[i,7]>1 and x[i,9]==12),
                        used13=bool(x[i,7]>1 and x[i,9]==13),result=int(x[i,3]))
            records.append(item)
            bucket=("forced" if item["cannot_prevent"] else "played" if item["played_ensure"] else
                    "missed" if item["allow"] and item["ensure"] else "opened" if item["allow"] else "other")
            keep=examples.setdefault(bucket,[])
            if len(keep)<4 and not any(case["prefix"]==list(prefix) for case in keep):
                keep.append(dict(file=file,row=int(i),prefix=list(prefix),action=action,**item))
    def count(test):return sum(bool(test(row)) for row in records)
    def n(k):return count(lambda row:row[k])
    def seat(side):
        row=[z for z in records if z["ply"] and z["ply"]%2==side]
        return dict(n=len(row),wins=sum(i["result"]==2*side-1 for i in row),draws=sum(i["result"]==0 for i in row))
    report=p.REPORT/("decisions-"+name+".json")
    decisions=p.read(report)
    a=decisions["access"]["starts"][REV][0]
    group=[seat(1),seat(0)]
    if (a["n"]!=len(records)+excluded or group[0]["n"]!=a["first_reached"] or group[1]["n"]!=a["second_reached"]
            or decisions["source"]!=p.sha(p.REPORT/(name+".json"))):
        raise ValueError("全数の照合")
    data=dict(stage=name,source=p.sha(report),implementation=p.sha(SRC),checker=p.sha(CHECK),
        total=a["n"],excluded=excluded,games=len(records),prefixes=len(cache),
        choices=sum(r["choices"] for r in records),replies=sum(r["replies"] for r in records),
        first_by_seat=group,first12=n("allow"),used12=n("used12"),used13=n("used13"),
        forced_white=n("cannot_prevent"),safe=n("safe"),played_safe=n("played_safe"),
        avoidable12=count(lambda r:r["allow"] and r["safe"]),
        secure=n("ensure"),played_secure=n("played_ensure"),
        unique_secure=count(lambda r:r["ensure"]==1),
        unique_location=count(lambda r:r["locations"]==1),
        gave_away=count(lambda r:r["allow"] and r["ensure"]),
        verification=crosscheck(examples,ru),examples=examples)
    print({k:v for k,v in data.items() if k not in ("examples","source","implementation","checker")})
    p.write(p.REPORT/("initiative-"+name+".json"),data,freeze=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("stages",nargs="+",choices=FINALS)
    args=cli.parse_args()
    low_priority()
    for name in args.stages:run(name)
