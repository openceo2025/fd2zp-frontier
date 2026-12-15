"""両者5地点があっても王の継承を阻止できる反例を探し、全応手の方針を保存する。"""
import argparse
import ctypes as ct
from functools import lru_cache
import hashlib
import numpy as np

from .core import State,GO,KEEP,REV,ROOT,TO,PASS,rules,ptr
from .design import deuce
from .evidence import store
from .force import proof_library
from .rights import prove
from .repertoire import text
from .train import check_stop,low_priority

SOURCE=hashlib.sha256(b"".join(p.read_bytes() for p in
              (ROOT/"proof/fortress.cpp",ROOT/"engine/rules.hpp"))).hexdigest()


@lru_cache(maxsize=1)
def library():
    lib=proof_library("fortress",SOURCE)
    i,u,p=ct.c_int,ct.c_uint64,ct.c_void_p
    lib.frontier_seek.argtypes=[u,i,i,i,i,p]
    lib.frontier_net.argtypes=[u,u,i,p]
    lib.frontier_reduce.argtypes=[u,u,i,u,i,i,p]
    lib.frontier_capture.argtypes=[u,u,i,u,i,p]
    lib.frontier_floor.argtypes=[u,u,i]
    return lib


def seek():
    d=library()
    trials=[]
    for swap in range(2):
        arr=np.empty((320,6),np.uint64)
        if d.frontier_seek(8425,len(arr),400,5,swap,ptr(arr)):
            raise ValueError("探索未完")
        j=int(np.argmin(arr[:,2]))
        b,w,low,_,_,_=arr[j].tolist()
        trials.append(dict(swap=swap,b=hex(b),w=hex(w),grade=low,
            floors=np.bincount((arr[:,2]//4096).astype(int)).tolist()))
    # 黒が少ない側から始めた集合。反例を発見後、説明用に石とパスを減らす。
    b,w=(int(trials[0][k],16) for k in ("b","w"))
    check_stop()
    reduced=np.empty((500,2),np.uint64)
    if d.frontier_reduce(b,w,5,66438,len(reduced),8000,ptr(reduced)):raise ValueError("削減未完")
    b,w=min(reduced.tolist(),key=lambda r:r[1].bit_count())
    result=np.zeros(5,np.uint64)
    n=d.frontier_capture(b,w,5,45371,180000,ptr(result))
    if n!=1:raise ValueError("パスなしの手順を発見できません")
    return dict(seed=8425,results=trials,reduced=[hex(b),hex(w)],capture=result.tolist()[-1]),result[:4].tolist()


def points(bits):
    return [j for j in range(64) if bits>>j&1]


def move(s,t):
    if int(t) not in s.moves():raise ValueError(("違法手",t,s.info()))
    s.apply(t)


def start(ru,b,w,dead,final):
    if final.bit_count()!=1 or not final&w or b&w or (b|w)&dead:raise ValueError("石の配置")
    s=State(GO,ru)
    path=[]
    captured=[]
    for j,(u,v) in enumerate(zip(points(b)+points(dead),points(w^final)+points(final),strict=True)):
        for at in (u,v):
            t=(0x8000 if not j else 0x8140)+at
            move(s,t)
            path.append(t)
            if s.info()["stage"]==1:
                t=TO+REV if (1<<at)==final else KEEP
                move(s,t)
                path.append(t)
            captured.append(len(path)-sum(t>=KEEP for t in path)-64+s.board().count("."))
    if any(captured[:-1]) or captured[-1]!=dead.bit_count():
        raise ValueError("最後の手で取る石が違います")
    if s.info()["mode"]!=REV or s.info()["turn"]!=1 or s.info()["phasePly"]!=0:
        raise ValueError("変更後の手番")
    for j,c in enumerate(s.board()):
        if (c.islower(),c.isupper())!=(bool(b>>j&1),bool(w>>j&1)):raise ValueError("色の相違")
    return s,path


def defense(b,w):
    out=np.empty((64,2),np.int32)
    if not library().frontier_net(b,w,5,ptr(out)):raise ValueError("作戦なし")
    return {str(j):r for j,r in enumerate(out.tolist()) if r[0]!=-2}


def challenge(s,reply):
    """黒の全手に対して白の応手を指定。白に手番が来る前の黒の権利は数える。"""
    wins=[]
    for m in map(int,s.moves()):
        p=s.copy()
        move(p,m)
        if p.info()["stage"]==1:
            if TO not in p.moves():raise ValueError("チェス不可")
            wins.append(m)
            move(p,KEEP)
        u,v=reply[str(m&63)]
        if u>=0:move(p,0x8140+u)
        if v>=0:
            if p.moves().tolist()!=[PASS]:raise ValueError("黒のパスが強制されていません")
            move(p,PASS)
            if p.info()["stage"]==1:raise ValueError("通過")
            move(p,0x8140+v)
        if p.info()["winner"]!=0 or p.info()["mode"]!=REV:raise ValueError("決着しません")
    return wins


def review(board):
    b,w,dead,final=board
    response=defense(b,w)
    tests={}
    record=None
    for h,k in [(3,1),(3,3),(23,13)]+[(0,k) for k in (1,2,3,4,5,13)]:
        ru=rules(**dict(deuce()["k3h3"],hold2=h,crown=k))
        s,path=start(ru,*board)
        if record is not None and record!=path:raise ValueError("共通の棋譜ではありません")
        record=path
        fire=challenge(s,response)
        test=prove(ru,path,50000)
        if test[8]==1 and not fire or test[8]==0 and fire:
            raise ValueError("方針と全応手の検算が異なります")
        tests[f"k{k}h{h}"]=dict(first=fire,rights=test.tolist())
    return dict(black=points(b),white=points(w),removed=points(dead),closing=points(final)[0],
                ceiling=library().frontier_floor(b,w,5)//4096,path=record,moves=text(record),choices=len(s.moves()),
                defense=response,tests=tests)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    a=p.parse_args()
    low_priority()
    log,board=seek()
    data=review(board)
    print(data["moves"])
    print(data["defense"])
    print({k:len(v["first"]) for k,v in data["tests"].items()})
    if a.report:store("fortress",dict(source=SOURCE,method=log,proof=data))


if __name__=="__main__":
    main()
