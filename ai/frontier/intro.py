"""囲碁開始、リバーシへの宣言直後の5手の読み切り。対象は2回目を3手から許す案。
C++は詰みと石数勝ちの両方を探索。相手の応手次第で勝ち方を使い分けてもよい。
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import ctypes as ct
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import time

import numpy as np

from .arena import read,STORE
from .core import ROOT,TO,rules,ptr
from .evidence import store
from .force import proof_library,HEADER
from .train import check_stop,low_priority

COLS="moves mate disc force played replies save_mate save_disc save actual example shield take_chess take_disc win_first avoid_first".split()
MATE,DISC,WIN=1,2,4


def fingerprint():
    return hashlib.sha256((ROOT/"proof/intro.cpp").read_bytes()+HEADER.read_bytes()).hexdigest()


@lru_cache(maxsize=1)
def library():
    d=proof_library("intro",fingerprint())
    i,p=ct.c_int,ct.c_void_p
    if d.intro_width()!=len(COLS):
        raise ValueError("判定表")
    d.intro.argtypes=[p,p,i,i,i,p,i,p,i]
    d.intro.restype=i
    return d


def scan(rule,prefix,first=-1,second=-1,proof=False):
    if 'counter' in rule or 'even_from' in rule:
        raise ValueError("3手目の固定解禁だけを検査します")
    ru=rules(**rule)
    line=np.ascontiguousarray(prefix,dtype=np.uint16)
    result=np.zeros(len(COLS),np.int32)
    cert=np.full((400,4),-1,np.int32)
    err=library().intro(ptr(ru),ptr(line),line.size,int(first),int(second),ptr(result),
                        len(result),ptr(cert) if proof else None,len(cert))
    if err:
        raise ValueError(("探索条件",err))
    row=dict(zip(COLS,map(int,result)))
    if row['mate']>row['force'] or row['disc']>row['force'] or row['force']>row['moves']:
        raise RuntimeError("矛盾")
    if first>=0 and row['replies'] and (bool(row['save'])==bool(row['played']&WIN)):
        raise RuntimeError("全応手の結果が不一致")
    if proof:
        row['answers']=cert[:row['replies']].tolist()
    return row


def entries(tag,name,kind):
    if kind=="reader":
        files=sorted((ROOT/"data"/"reader"/tag).glob(name+"-?-?.npz"))
    else:
        files=sorted((STORE/tag).glob("*.npz"))
    if not files:
        raise ValueError(name)
    ref=None
    for path in files:
        cfg,x,lines=read(path)
        if kind=="reader":
            spec=cfg["rules"]
            start=x[:,0]==1
        else:
            spec=cfg["rules"][name]
            start=(x[:,0]==list(cfg["rules"]).index(name))&(x[:,1]==1)
        if ref is not None and ref!=spec:
            raise ValueError(path)
        ref=spec
        for i in np.flatnonzero(start):
            r=x[i]
            if kind=="reader":
                group=str(int(r[1]))+str(int(r[2]))
                side=r[3]
                winner=2 if side==.5 else int(side==1)
                ply,phase,one=map(int,r[[5,7,8]])
            else:
                group="-".join(path.stem.split("-")[:2])
                winner=2 if r[3]==0 else int(r[3]==1)
                ply,phase,one=map(int,r[[8,7,9]])
            reason=int(r[4])
            record=dict(file=path.stem,row=int(i),group=group,game=ply,go=one,reason=reason,
                        winner=winner if reason!=9 else None)
            moves=lines[i]
            begin=np.flatnonzero(moves==TO+2)
            if len(begin)!=(phase>1):
                raise ValueError("変更回数")
            if len(begin):
                end=int(begin[0])+1
                prefix=moves[:end].tolist()
                start_act=one%2
                record.update(owner=1-start_act,after=ply-one,score=None if reason==9 else .5
                              if winner==2 else int(winner!=start_act))
                record["prefix"]=prefix
                record["reply"]=moves[end:end+2].tolist()
            yield spec,record


def run_one(item):
    spec,row=item
    if "prefix" not in row:
        return row
    first,second=(row["reply"]+[-1,-1])[:2]
    row.update(scan(spec,row["prefix"],first,second))
    return row


def group_stats(records):
    q=[r for r in records if "prefix" in r]
    def ct(f):
        return sum(bool(f(r)) for r in q)
    return dict(total=len(records),cuts=sum(r['reason']==9 for r in records),entries=len(q),
                prefixes=len({tuple(r["prefix"]) for r in q}),
                black_holds=ct(lambda r:r["owner"]),holder_won=ct(lambda r:r["score"]==1),
                holder_drew=ct(lambda r:r["score"]==.5),holder_lost=ct(lambda r:r["score"]==0),
                actual_quick_mates=ct(lambda r:r["after"]<=5 and r["score"]==1 and r["reason"]==2),
                forced=ct(lambda r:r["force"]),by_mate=ct(lambda r:r["mate"]),by_disc=ct(lambda r:r["disc"]),
                mixed_only=ct(lambda r:r["force"] and not r["mate"] and not r["disc"]),
                used=ct(lambda r:r["played"]&WIN),
                missed=ct(lambda r:r["force"] and not r["played"]&WIN),
                must_after_reply=ct(lambda r:r["actual"]>=0 and r["actual"]&WIN),
                lost_defense=ct(lambda r:r["save"] and r["actual"]>=0 and r["actual"]&WIN),
                lost_defense_with_no_force=ct(lambda r:not r["force"] and r["save"] and r["actual"]>=0 and r["actual"]&WIN),
                only_one_save=ct(lambda r:r["save"]==1),only_one_win=ct(lambda r:r["force"]==1),
                every_win=ct(lambda r:r["force"]==r["moves"]),
                actual_mates_with_forced=ct(lambda r:r["force"] and r["after"]<=5 and r["score"]==1 and r["reason"]==2),
                actual_mates_with_trap=ct(lambda r:r["played"]&WIN and r["after"]<=5 and r["score"]==1 and r["reason"]==2),
                actual_mates_with_third=ct(lambda r:r["actual"]>=0 and r["actual"]&WIN and r["after"]<=5 and r["score"]==1 and r["reason"]==2))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("kind",choices=("reader","arena"))
    p.add_argument("tag")
    p.add_argument("names",nargs="+")
    p.add_argument("--threads",type=int,default=1)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if any(Path(t).name!=t or not t.replace("-","").isalnum() for t in [o.tag,*o.names]):
        raise ValueError("ファイル名")
    low_priority()
    library()
    for name in o.names:
        check_stop()
        jobs=list(entries(o.tag,name,o.kind))
        tic=time.monotonic()
        rows=[]
        with ThreadPoolExecutor(o.threads) as pool:
            for j in range(0,len(jobs),64):
                check_stop()
                rows+=list(pool.map(run_one,jobs[j:j+64]))
        q=group_stats(rows)
        print(name,len(rows),round(time.monotonic()-tic,1),q["entries"],q["forced"],q["used"],flush=True)
        out=dict(tag=o.tag,kind=o.kind,name=name,spec=jobs[0][0],solver=fingerprint(),all=q,
                 groups={g:group_stats([r for r in rows if r["group"]==g]) for g in sorted(set(r["group"] for r in rows))},
                 records=rows)
        if o.report:
            store(f"intro-{o.tag}-{name}",out)


if __name__=="__main__":
    main()
