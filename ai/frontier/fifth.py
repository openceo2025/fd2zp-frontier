"""入口から5手以内の勝ちと、即詰みを避ける場所が残り1つか。"""
import argparse
import ctypes as ct
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import hashlib
import json
import time

import numpy as np

from .arena import save
from .core import ROOT,EVEN,rules,ptr,KEEP
from .design import even
from .door import sources
from .evidence import store
from .force import HEADER,proof_library
from .gate import GROUPS
from .train import check_stop,low_priority

CONDITIONS=("e3","one","two","before","either","any")
VARS=("won","mate","tight","possible","move","winMove","tightMove")
AUX=("owner","initial","first","second","third","attack")
DIR=ROOT/"data/fifth"
SRC=hashlib.sha256(b"".join(p.read_bytes() for p in
                    (ROOT/"proof/fifth.cpp",ROOT/"proof/force.cpp",HEADER))).hexdigest()
WIDTH=len(CONDITIONS)*len(VARS)+len(AUX)


@lru_cache(maxsize=1)
def compiled():
    if not EVEN:raise ValueError("FRONTIER_EVEN=1 が必要です")
    d=proof_library("fifth",SRC)
    if d.fifth_size()!=WIDTH:raise ValueError("集計項目")
    p,i=ct.c_void_p,ct.c_int
    d.fifth_solve.argtypes=[p,p,i,p]
    d.fifth_solve.restype=i
    return d


def solve(line):
    m=np.ascontiguousarray(line,dtype=np.uint16)
    if not len(m) or m.ndim!=1 or not 0<=int(m.max())<=KEEP+3:raise ValueError("棋譜の形式")
    param=rules(**even()["open3"])
    out=np.empty(WIDTH,np.int32)
    rc=compiled().fifth_solve(ptr(param),ptr(m),len(m),ptr(out))
    if rc!=1:raise ValueError(("入口",rc,m.tolist()))
    return out


def validate(x):
    if x.ndim!=2 or x.shape[1]!=WIDTH or not len(x):raise ValueError("集計の長さ")
    mat=x[:,:-len(AUX)].reshape(len(x),len(CONDITIONS),len(VARS))
    hints=x[:,-len(AUX):]
    total,mate,tight,possible,move,win,resist=mat.transpose(2,0,1)
    if not np.isin(hints[:,0],(0,1)).all() or (hints[:,2]<1).any() or (mat<0).any():
        raise ValueError("データ")
    if (total<mate).any() or (total+tight>possible).any() or (possible>hints[:,2:3]).any():
        raise ValueError("初手と勝ち手")
    for m,n in ((0,4),(1,4),(0,3),(1,2),(4,5),(3,5),(2,5)):
        for counts in (total,mate,total+tight,possible):
            if np.any(counts[:,m]>counts[:,n]):raise ValueError(("条件の包含",m,n))
    for a,b in ((total,move),(mate,win),(tight,resist)):
        if np.any((a>0)!=(b>0)) or np.any((a>0)&((b<0x8000)|(b>=0xc000))):
            raise ValueError("初手の記録")
    return mat,hints


def overview(x):
    mat,hints=validate(x)
    res=dict(n=len(x),work=dict(zip(AUX[2:],hints[:,2:].sum(0).tolist())))
    for name,t in zip(CONDITIONS,mat.transpose(1,0,2),strict=True):
        w,m,n,z=t[:,:4].T>0
        res[name]=dict(won=int(w.sum()),mate=int(m.sum()),narrowOnly=int((n&~w).sum()),
                       either=int((w|n).sum()),possible=int(z.sum()))
    a,b=mat[:,0,0]>0,mat[:,1,0]>0
    res["compare"]=dict(both=int((a&b).sum()),onlyOne=int((b&~a).sum()),onlyE3=int((a&~b).sum()))
    return res


def split(tag,records,x):
    table={}
    for key in GROUPS[tag]:
        ids=[i for i,r in enumerate(records) if r[2]==key]
        simple=list({records[j][3].tobytes():j for j in ids}.values())
        a=x[ids]
        low=a[:,1-len(AUX)]<=0
        table[key]=dict(all=overview(a),unique=overview(x[simple]),
                        low=overview(a[low]) if low.any() else None,
                        high=overview(a[~low]) if (~low).any() else None)
    return table


def run(tag,threads,report=False,verify=False):
    meta,_,records=sources(tag,GROUPS[tag])
    primary=json.loads((ROOT/("reports/frontier-next/gate-"+tag+".json")).read_text(encoding="utf8"))
    spec=even()["open3"]
    if primary["inputs"]!=meta or primary["rule"]!=spec or not (1<=threads<=4):
        raise ValueError("第123・124節の実戦が必要です")
    desc=dict(inputs=meta,source=SRC,rule=spec)
    rows=[]
    t=time.monotonic()
    compiled()
    with ThreadPoolExecutor(threads) as pool:
        for i in range(0,len(records),50):
            check_stop()
            part=records[i:i+50]
            conf=dict(desc,ids=[list(r[:3]) for r in part])
            path=DIR/tag/SRC[:12]/f"{i:05d}.npz"
            if not path.exists():
                a=np.stack(list(pool.map(solve,[r[3] for r in part])))
                validate(a)
                save(path,cfg=json.dumps(conf),x=a)
            with np.load(path,allow_pickle=False) as p:
                v=p["x"]
                if len(v)!=len(part) or json.loads(str(p["cfg"]))!=conf:raise ValueError("不一致")
                validate(v)
            if verify:
                b=np.stack(list(pool.map(solve,[r[3] for r in part])))
                if not np.array_equal(v,b):raise ValueError(("再検算",i))
            rows.extend(v)
            if not i%250:print(tag,len(rows),len(records),round(time.monotonic()-t,1),flush=True)
    x=np.stack(rows)
    table=split(tag,records,x)
    for key,y in table.items():print(tag,key,y["all"])
    if report:store("fifth-"+tag,dict(desc,shape=dict(test=CONDITIONS,count=VARS,aux=AUX),
                                     sha=hashlib.sha256(x.tobytes()).hexdigest(),table=table))
    return records,x


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",nargs="+",choices=list(GROUPS))
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    args=p.parse_args()
    low_priority()
    for t in args.tag:run(t,args.threads,args.report,args.verify)
