"""元のβ1の対局に追加で見送る判断だけを挿入し、新しいAIの宣言可否と照合。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from .access import one,K
from .core import EVEN,KEEP,State,rules,rules_dict,lib
from .design import even
from .evidence import store
from .material import data,sources,cases
from .measure import C
from .train import low_priority,check_stop


def replay(pair):
    (v,line),ru=pair
    start=int(v[C["start"]])
    s=State(start,ru)
    extra=[]
    for m in line:
        if m<KEEP and s.info()["stage"]==1:
            s.apply(KEEP)
            extra.append(KEEP)
        if m not in s.moves():raise ValueError(("新しい版で実戦を再現できません",s.info(),m))
        s.apply(m)
        extra.append(m)
    z=s.info()
    result=0 if z["winner"]==2 else 1 if z["first"]==z["winner"] else -1
    if z["stage"]!=2 or z["reason"]!=v[C["reason"]] or result!=v[C["result"]]:
        raise ValueError("勝敗が異なります")
    stats=one((ru,start,extra))[0][1]
    return [int(stats[K[k]]) for k in ("opportunities","selected","right")]


def main():
    if not EVEN:raise RuntimeError("FRONTIER_EVEN=1")
    p=argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    low_priority()
    sha,src,v,x,sizes=data(args.threads,True)
    rows=sources()
    plans=even()
    starts=np.cumsum(sizes)-sizes
    legal=cases(x,"possible",(1,3,5,9,13))
    chosen=cases(x,"played",(1,3,5,9,13))
    for table in (legal,chosen):table["strict5"]=table["after5"]
    result={}
    for k,r in plans.items():
        ru=rules(**r)
        if not np.array_equal(rules(**rules_dict(ru)),ru):raise ValueError("復号")
        if k not in legal:continue
        check_stop()
        sample=[(pair,ru) for pair in rows]
        with ThreadPoolExecutor(args.threads) as pool:
            actual=np.stack(list(pool.map(replay,sample)))
        expected=np.column_stack((np.add.reduceat(legal[k].astype(int),starts),
                                  np.add.reduceat(chosen[k].astype(int),starts),sizes))
        if not np.array_equal(actual,expected):
            bad=np.flatnonzero(np.any(actual!=expected,axis=1))[0]
            raise ValueError((k,bad,actual[bad],expected[bad]))
        result[k]=dict(records=len(v),opportunities=int(actual[:,0].sum()),played=int(actual[:,1].sum()),
                       turns=int(actual[:,2].sum()))
        print(k,result[k],flush=True)
    if len(result)!=9:raise ValueError("照合条件が不足")
    if args.report:store("even-checked",dict(engine=Path(lib._name).name,control=sha,files=src,
                                                 plan=plans,verified=result))


if __name__=="__main__":main()
