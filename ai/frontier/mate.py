"""第88節。Qb7に対する白13手を黒から11手まで調べる。証明の木と探索上限を分ける。"""
import argparse
from ctypes import c_int,c_void_p,c_longlong,byref
import hashlib
import json
import numpy as np

from .core import ROOT,State,GO,TO,WINDOW,ptr,rules
from .design import window
from .force import proof_library,HEADER
from .fortress import move
from .fortress_end import uci
from .train import low_priority,check_stop
from .evidence import store

FILE=ROOT/"reports/frontier-next/fortress-end.json"
LIMIT=160_000_000
CAP=2_000_000


def library():
    code=(ROOT/"proof/mate.cpp").read_bytes()+HEADER.read_bytes()
    signature=hashlib.sha256(code).hexdigest()
    f=proof_library("mate",signature).mate_line
    i,p=c_int,c_void_p
    f.argtypes=[p,i,p,i,p,i,i,i,c_longlong,p,p,i]
    f.restype=i
    return f,signature


class Tree:
    """同じ受けから同じ手順が続く部分だけを共用。検算側は盤面を経路ごとに作り直す。"""
    def __init__(self):
        self.table=[]
        self.seen={}

    def add(self,packed,depth):
        it=iter(map(int,packed))
        def visit(d):
            k=next(it)
            if k==0:return -1
            if d<1:raise ValueError("証明の深さ")
            if not 1<=k<=256:raise ValueError(("枝数",k))
            parts=[]
            for _ in range(k):
                m=next(it)
                ref=visit(d-1)
                parts.extend((m,ref))
            key=tuple(parts)
            if key not in self.seen:
                self.seen[key]=len(self.table)
                self.table.append(parts)
            return self.seen[key]
        ref=visit(depth)
        if next(it,None) is not None:raise ValueError("余った手順")
        return ref


def main():
    a=argparse.ArgumentParser()
    a.add_argument("--report",action="store_true")
    args=a.parse_args()
    if not WINDOW:a.error("FRONTIER_WINDOW=1")
    low_priority()
    f,signature=library()
    doc=json.loads(FILE.read_text(encoding="utf8"))
    q=next(r for r in doc["results"]["200000"] if r['placement']=="Q@b7")
    opening=doc["opening"]+[q["token"],TO]
    cfg=rules(**window()["r"])
    s=State(GO,cfg)
    for t in opening:move(s,t)
    white=sorted(map(int,s.moves()))
    if len(white)!=13 or s.info()["turn"]!=0:raise ValueError("白の初手")
    out=np.empty(CAP,np.int32)
    b=np.array(q["path"][1:],dtype=np.uint16)
    tree=Tree()
    summary=[]
    for w in white:
        path=np.array(opening+[w],dtype=np.uint16)
        info=[]
        item=dict(token=w,move=uci(w),runs=info)
        for depth in range(1,12,2):
            check_stop()
            n=c_longlong()
            k=f(ptr(cfg),GO,ptr(path),len(path),ptr(b),len(b),1,depth,LIMIT,byref(n),ptr(out),len(out))
            if k<0 and k!=-5:raise ValueError(("探索",w,k))
            info.append([depth,n.value,int(np.sign(k))])
            if k>0:
                item.update(root=tree.add(out[:k],depth),upper=depth)
                break
            if k<0:break
        print(uci(w),info[-1],len(tree.table),flush=True)
        summary.append(item)
    if args.report:
        store("mate",dict(source=hashlib.sha256(FILE.read_bytes()).hexdigest(),
              solver=signature,limit=LIMIT,cap=CAP,opening=opening,choices=summary,tree=tree.table))


if __name__=="__main__":
    main()
