"""1枚返し。前後の盤を数える実装で各手の新しい宣言機会を照合する。"""
import argparse
from collections import Counter
from pathlib import Path

import numpy as np

from .core import ONE,State,KEEP,REV,PASS,lib,rules,rules_dict
from .evidence import store
from .material import sources
from .measure import C
from .one_build import plan
from .train import check_stop,low_priority


def margin(board,who):
    b=sum(c.islower() for c in board)
    w=64-b-board.count(".")
    return b-w if who else w-b


def eligible(key,n,mode,turn,pre,post,flip):
    if turn<n:return False
    one=mode==REV and flip==1
    if key.startswith("one"):return one
    if key.startswith("mix"):return one if mode==REV else post<=0
    if key=="once3":return one and turn==3
    if key=="onceplus3":return post<=0 or (one and turn==3)
    if key=="plus3":return post<=0 or one
    if key=="before3":return (pre if mode==REV else post)<=0
    if key=="even3":return post<=0
    raise ValueError(key)


def game(v,line,configs,opened,mixed):
    start=int(v[C["start"]])
    states={k:State(start,ru) for k,(_,ru) in configs.items()}
    orig=states["wave"]
    free=states["open3"]
    for m in line:
        info=orig.info()
        mode=info["mode"]
        who=info["turn"]
        spot=info["phase"]==2 and info["stage"]==0
        if spot:before=orig.board()
        for key,s in states.items():
            if m<KEEP and s.info()["stage"]==1:s.apply(KEEP)
            if m not in s.moves():raise ValueError(("棋譜",key,m,info))
            s.apply(m)
        if not spot:continue
        after=orig.board()
        step=info["phasePly"]+1
        pre=margin(before,who)
        post=margin(after,who)
        flip=0
        if mode==REV:
            flip=sum(old!="." and old!=new for old,new in zip(before,after,strict=True))
            if m==PASS:
                if flip or pre!=post:raise ValueError("パスの扱い")
                mixed["pass"]+=1
            elif flip<1 or pre+1+2*flip!=post:raise ValueError("反転数")
            if flip==1:mixed["flips1"]+=1
        mixed[("chess","go","reversi")[mode]]+=1
        base=orig.info()["stage"]==1
        possible=free.info()["stage"]==1
        if base and not possible:raise ValueError("通常の宣言")
        for key,(n,_) in configs.items():
            s=states[key]
            if s.board()!=after:raise ValueError(("盤面",key))
            if key in ("open3","wave"):continue
            ok=base or (possible and eligible(key,n,mode,step,pre,post,flip))
            if ok!=(s.info()["stage"]==1):
                raise ValueError(("宣言可否",key,pre,post,flip,step,info))
            if ok and not base:opened[key][mode]+=1
    for key,s in states.items():
        x=s.info()
        score=0 if x["winner"]==2 else 1 if x["winner"]==x["first"] else -1
        if x["stage"]!=2 or x["reason"]!=v[C["reason"]] or score!=v[C["result"]]:
            raise ValueError(("勝敗",key))


def main():
    if not ONE:raise ValueError("FRONTIER_ONE=1 で起動")
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    low_priority()
    configs={k:(s.get("even_from"),rules(**s)) for k,s in plan().items() if k!="v13"}
    for k,(_,r) in configs.items():
        if not np.array_equal(r,rules(**rules_dict(r))):raise ValueError(("復号",k))
    added={k:[0]*3 for k in configs if k not in ("open3","wave")}
    mixed=Counter()
    rows=sources()
    for j,(v,line) in enumerate(rows):
        if not j%100:check_stop()
        if not j%600:print(j,len(rows),flush=True)
        game(v,line,configs,added,mixed)
    print(len(rows),dict(mixed),added)
    if args.report:
        store("one-checked",dict(engine=Path(lib._name).name,n=len(rows),tests=dict(mixed),extra=added))


if __name__=="__main__":
    main()
