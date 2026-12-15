"""相手はリバーシで負けずに変更権を封じることができるか。"""
import argparse
from collections import Counter
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import time

import numpy as np

from .arena import save
from .core import ROOT,ptr
from .door import sources, variants, early_access, DIR
from .evidence import store
from .force import proof_library
from .train import low_priority,check_stop


def source():
    return hashlib.sha256(b"".join(p.read_bytes() for p in
                          [ROOT/"proof"/"rights.cpp",ROOT/"engine"/"rules.hpp"])).hexdigest()


@lru_cache(maxsize=1)
def module():
    dll=proof_library("rights",source())
    i,p=ct.c_int,ct.c_void_p
    dll.test_rights.argtypes=[p,p,i,i,p]
    dll.test_rights.restype=i
    return dll


def prove(ru,line,budget):
    if not (ru.dtype==np.float32 and ru.flags.c_contiguous and ru.shape==(24,) and 0<budget<=10000000):
        raise ValueError("探索の引数")
    output=np.empty(10,dtype=np.int32)
    line=np.ascontiguousarray(line,dtype=np.uint16)
    if not len(line) or line.ndim!=1:
        raise ValueError("棋譜")
    rc=module().test_rights(ptr(ru),ptr(line),len(line),budget,ptr(output))
    if rc!=1:
        raise ValueError(("対応外の入口",rc))
    a=output[:9].reshape(3,3)
    # -1は未確定。目標が緩くなるにつれ、失敗→不明→成功の順にしか動かない。
    x=(a==1).astype(int)-(a==0).astype(int)
    if not np.isin(a,[-1,0,1]).all() or (np.diff(x,axis=1)<0).any() or (np.diff(x,axis=0)<0).any():
        raise ValueError(("目標の矛盾",output))
    return output


def shape(a):
    out={}
    for n,h in enumerate(("3","5","full")):
        r=a[:,n*3:n*3+3]
        out[h]=dict(n=len(r),bounds=[[int((y==1).sum()),int((y!=0).sum())] for y in r.T],
                    profiles=dict(Counter("".join("01?"[v] for v in y) for y in r)))
    return out


def merge(a,b):
    """独立実装の既確定結果との照合。旧調査は手数を限定しない到達性だけ。"""
    b=np.asarray(b)
    if b.ndim!=1 or not np.isin(b,[-1,0,1]).all():
        raise ValueError("到達判定の形式")
    if a.shape!=(len(b),10) or ((a[:,6]>=0)&(b>=0)&(a[:,6]!=b)).any():
        raise ValueError("変更の可能性の証明が一致しません")
    z=a.copy()
    for j,v in enumerate(b):
        if v==1:
            if (z[j,6:9]==0).any():
                raise ValueError("勝つ条件の矛盾")
            z[j,6:9]=1
        if v==0:
            if (z[j,0:9:3]==1).any():
                raise ValueError("時間条件の矛盾")
            z[j,0:9:3]=0
    return z


def load_previous(records,inputs):
    rows=[]
    for p in sorted((DIR/"short"/"8192").glob("*.npz")):
        with np.load(p,allow_pickle=False) as z:
            spec=json.loads(str(z["spec"]))
            if spec["inputs"]!=inputs or spec["variants"]!=early_access() or list(spec["variants"])!=list(early_access()):
                raise ValueError("異なる元データ")
            refs=records[len(rows):len(rows)+len(z["x"])]
            if [list(v[:2]) for v in refs]!=z["rows"].tolist():
                raise ValueError("局の番号が一致しません")
            rows.extend(z["x"][:,:,0])
    if len(rows)!=len(records):
        raise ValueError("元の到達検査が未完了")
    return np.array(rows)


def evaluate(names,budget,report):
    meta,specs,records=sources("pure",["v13","wave"])
    keys=list(early_access())
    settings=variants(next(iter(specs.values())),early_access())
    previous=load_previous(records,meta)
    doc=dict(hash=source(),inputs=meta,budget=budget,results={})
    base=ROOT/"data"/"outside"
    for name in names:
        args=dict(inputs=meta,budget=budget,hash=doc["hash"],key=name,rule=settings[name].tolist())
        data=[]
        since=time.time()
        for i in range(0,len(records),100):
            part=records[i:i+100]
            check_stop()
            path=base/f"{name}-{budget}"/f"{i:05d}.npz"
            config=dict(args,ids=[list(r[:2]) for r in part])
            if not path.exists():
                a=np.array([prove(settings[name],r[3],budget) for r in part])
                save(path,cfg=json.dumps(config),x=a)
            with np.load(path,allow_pickle=False) as z:
                if json.loads(str(z["cfg"]))!=config:
                    raise ValueError("比較条件")
                a=z["x"]
            data.extend(a)
            if i%800==0:
                print(name,len(data),round(time.time()-since,1),flush=True)
        a=merge(np.array(data),previous[:,keys.index(name)])
        mask=np.array([r[2]=="wave" for r in records])
        result=dict(rule=early_access()[name],v13=shape(a[~mask]),wave=shape(a[mask]),combined=shape(a),
                    nodes=int(a[:,9].sum()))
        for j,label in enumerate(("noOffer","noWin","noDraw")):
            result[label]=np.flatnonzero(a[:,6+j]==0).tolist()
        for h,v in result["combined"].items():
            print(name,h,v["bounds"],v["profiles"])
        doc["results"][name]=result
    if report:
        store("rights-"+"-".join(names)+"-"+str(budget),doc)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("names",nargs="+",choices=list(early_access()))
    p.add_argument("--budget",type=int,default=32768)
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    low_priority()
    evaluate(args.names,args.budget,args.report)
