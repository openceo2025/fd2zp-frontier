"""同じ碁石の並びと取り方で、切り返した全ての手が1手詰みになる配置を試す。"""
import argparse
import ctypes as ct
import hashlib
import json
import numpy as np

from .core import State,ROOT,KEEP,TO,GO,ptr,rules
from .force import proof_library,HEADER
from .train import low_priority,check_stop
from .fortress import move
from .design import deuce
from .evidence import store
from .repertoire import text

SOURCE=hashlib.sha256((ROOT/"proof/ceiling.cpp").read_bytes()+HEADER.read_bytes()).hexdigest()
OLD=json.loads((ROOT/"reports/frontier-next/fortress.json").read_text(encoding="utf8"))["proof"]
FULL=[0,1,2,2,3,3,4,4,5,5,5,5,5]
SPENT=[0,5,1,2,2,3,3,4,4,5,5,5,5]


def transform(a,d):
    if a<0:return -1
    x,y=a%8,a//8
    if d&4:x,y=y,x
    return (7-x if d&1 else x)+8*(7-y if d&2 else y)


def make(rule,d,spent,kinds=FULL):
    s=State(GO,rule)
    path=[]
    for n,t in enumerate(t for t in OLD["path"] if t<KEEP):
        if s.info()["stage"]==1:
            move(s,KEEP)
            path.append(KEEP)
        k=kinds[n//2] if n%2 else (SPENT[n//2] if spent else t>>6&7)
        v=0x8000|(int(k)<<6)|transform(t&63,d)
        path.append(v)
        move(s,v)
    move(s,TO+2)
    return np.array(path+[TO+2],np.uint16)


def seek(dll,rule,d,spent,seed,count):
    path=make(rule,d,spent)
    out=np.empty(32,np.int32)
    e=dll(ptr(rule),ptr(path),len(path),spent,seed,count,ptr(out))
    if e:raise ValueError(e)
    tried,low,few,no,trap,most=map(int,out[:6])
    info=dict(d=d,spent=spent,seed=seed,tried=tried,safe=low,legal=few,all_blocked=no,trap=trap,most=most)
    if trap>=0:
        line=make(rule,d,spent,out[19:].tolist()).tolist()
        defense={str(transform(int(at),d)):[transform(a,d),transform(b,d)] for at,(a,b) in OLD["defense"].items()}
        info.update(path=line,notation=text(line),hold=defense)
    if no>=0:
        info["blocked"]=make(rule,d,spent,out[6:19].tolist()).tolist()
    return info


def main():
    a=argparse.ArgumentParser()
    a.add_argument("--report",action="store_true")
    o=a.parse_args()
    low_priority()
    f=proof_library("ceiling",SOURCE).ceiling
    p,i=ct.c_void_p,ct.c_int
    f.argtypes=[p,p,i,i,ct.c_uint64,i,p]
    f.restype=i
    # k1h0 と R では初手の切り返し条件が同じ。温存した場合は別に R で確かめる。
    r=rules(**deuce()["k1h0"])
    table=[]
    for spent in (0,1):
        for d in range(8):
            check_stop()
            item=seek(f,r,d,spent,337601+d+spent*100,5000)
            table.append(item)
            print(spent,d,item["safe"],item["legal"],item["most"],flush=True)
    if o.report:store("ceiling",dict(source=SOURCE,count=5000,results=table))


if __name__=="__main__":
    main()
