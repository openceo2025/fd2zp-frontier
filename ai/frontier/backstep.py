"""3手詰みが増えた手番の1手前。守る手は残ったか。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import ctypes as c
import hashlib
import json

import numpy as np

from .core import KEEP,PASS,ROOT,ptr
from .evidence import store
from .force import HEADER,proof_library
from .material import BASE,TARGET
from .train import low_priority,check_stop


def engine():
    sha=hashlib.sha256(b"".join(path.read_bytes() for path in
                          [ROOT/"proof/backstep.cpp",ROOT/"proof/material.cpp",HEADER])).hexdigest()
    obj=proof_library("backstep",sha)
    f=obj.backstep
    f.argtypes=[c.c_void_p,c.c_void_p,c.c_int,c.c_void_p,c.c_int]
    f.restype=c.c_int
    return f,sha


def analyze(a):
    move,new,old,terminal=a.T
    if len(set(move))!=len(a) or np.any((old>=0)&(new<0)):raise ValueError("重複または逆転")
    before=(old<0)&(terminal>=0)
    after=(new<0)&(terminal>=0)
    sites=np.where(move==PASS,64,move&63)
    safe=set(sites[after])
    all_sites=set(sites)
    return dict(total=len(move),old=int(before.sum()),saved=int(after.sum()),
                sites=len(all_sites),old_sites=len(set(sites[before])),saved_sites=len(safe),
                end=int((terminal!=0).sum()),mixed=len(set(sites[~after])&safe),
                losing=int((terminal<0).sum()),pass_only=bool(np.all(move==PASS)))


def scan(f,r):
    check_stop()
    line=np.ascontiguousarray(r["line"],np.uint16)
    if r["start"]!=1 or r["step"]<3 or line[-1]>=KEEP:raise ValueError("前手が対局者の着手ではありません")
    out=np.zeros((700,4),np.int32)
    n=f(ptr(TARGET),ptr(line),len(line)-1,ptr(out),out.size)
    if n<1:raise ValueError((r["game"],n))
    a=out[:n]
    played=a[a[:,0]==line[-1]]
    if len(played)!=1 or played[0,1]<0 or played[0,2]>=0:raise ValueError("元の3手勝ちが一致しません")
    return analyze(a),a.tolist()


def table(entries):
    a=[s for r,s,q in entries]
    def count(fn):
        return int(sum(bool(fn(x)) for x in a))
    return dict(n=len(a),moves=sum(x["total"] for x in a),
                without=count(lambda x:x["saved"]==0),
                no_choice=count(lambda x:x["total"]==1 and x["saved"]==0),
                without_multiple_sites=count(lambda x:x["saved"]==0 and x["sites"]>=2),
                none_from_three=count(lambda x:x["saved_sites"]==0 and x["old_sites"]>=3),
                one_from_three=count(lambda x:x["saved_sites"]==1 and x["old_sites"]>=3),
                one_location=count(lambda x:x["saved_sites"]==1),
                multi_location=count(lambda x:x["saved_sites"]>=2),
                by_kind=count(lambda x:x["mixed"]>0),pass_only=count(lambda x:x["pass_only"]),
                wrong_piece_only=count(lambda x:x["mixed"] and x["sites"]==1),
                varied_are_safe=count(lambda x:x["sites"]==x["saved_sites"]),
                no_when_alternatives=count(lambda x:x["saved"]==0 and x["old"]>=2),
                only_one_site=count(lambda x:x["sites"]==1),
                distinct_examples=len({tuple(r["line"][:-1]) for r,s,q in entries}))


def inspect(items,o):
    fn,digest=engine()
    with ThreadPoolExecutor(o.threads) as pool:
        entries=[(r,*v) for r,v in zip(items,pool.map(lambda r:scan(fn,r),items),strict=True)]
    first={}
    for z in sorted(entries,key=lambda row:(row[0]["ply"],row[0]["game"])):
        first.setdefault(z[0]["game"],z)
    if len(entries)!=952 or len(first)!=449:raise ValueError("対象の混同")
    if o.report:
        path=BASE/"backstep-lines.json"
        raw=json.dumps([q for r,s,q in entries],separators=(",",":"))+"\n"
        if path.exists() and path.read_text()!=raw:raise ValueError("指し手が変わりました")
        if not path.exists():path.write_text(raw)
    cases=list(first.values())
    out=dict(engine=digest,every=table(entries),first=table(cases),
             lost_first=table([z for z in cases if z[0]["lost"]]),
             step3=table([z for z in cases if z[0]["step"]==3]))
    def example(accept):
        candidates=[z for z in cases if accept(z[1])]
        if not candidates:return None
        r,s,q=min(candidates,key=lambda z:(z[0]["ply"],len(z[2])))
        return dict(row=r,analysis=s,replies=q)
    out.update(examples={
        "forced":example(lambda x:x["saved"]==0 and x["old_sites"]>=3),
        "one":example(lambda x:x["saved_sites"]==1 and x["old_sites"]>=3),
        "kind":example(lambda x:x["mixed"]>0 and x["saved_sites"]==1)})
    return out


def main():
    low_priority()
    p=argparse.ArgumentParser()
    p.add_argument("--threads",default=2,type=int)
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    raw=(BASE/"rescue-lines.json").read_text(encoding="utf8").strip()
    result=inspect(json.loads(raw),args)
    result.update(input=hashlib.sha256(raw.encode()).hexdigest())
    for k in ("every","first","lost_first","step3"):print(k,result[k])
    if args.report:store("backstep",result)


if __name__=="__main__":main()
