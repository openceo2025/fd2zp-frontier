"""G→R の入口ごとの3手読み。FRONTIER_EVEN=1 python -m frontier.gate pure --report"""
import argparse
import ctypes as ct
import hashlib
import json
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

import numpy as np

from .arena import save
from .core import ROOT,EVEN,rules,ptr
from .design import even
from .door import sources
from .evidence import store
from .force import HEADER,proof_library
from .train import check_stop, low_priority

NAME=["all","ownMin","ownMax","oppMin","oppMax"]
TARGET=["legal","safe","before","flip","either","save"]
COLS=["owner","gap","squares","e3","one","either","first","second","third","fourth"]
WIDTH=len(NAME)*len(TARGET)+len(COLS)
LEVELS=(0,1,2,3,4,6,8)
SOURCE=hashlib.sha256((ROOT/"proof/gate.cpp").read_bytes()+HEADER.read_bytes()).hexdigest()
DATA=ROOT/"data/gate"
GROUPS={"pure":("wave","v13"),"even":("even3",)}


@lru_cache(maxsize=1)
def dll():
    if not EVEN:raise ValueError("FRONTIER_EVEN=1 で起動してください")
    lib=proof_library("gate",SOURCE)
    if lib.gate_width()!=WIDTH:raise ValueError("検算DLLの項目")
    p,i=ct.c_void_p,ct.c_int
    lib.gate_three.argtypes=[p,p,i,p]
    lib.gate_three.restype=i
    return lib


def test(line):
    r=rules(**even()["open3"])
    line=np.ascontiguousarray(line,dtype=np.uint16)
    v=np.empty(WIDTH,np.int32)
    if not len(line) or line.ndim!=1:raise ValueError("手順")
    x=dll().gate_three(ptr(r),ptr(line),len(line),ptr(v))
    if x!=1:raise ValueError(("入口",x,line.tolist()))
    return v


def verify(v):
    if v.ndim!=2 or v.shape[1]!=WIDTH or not len(v):raise ValueError("空欄")
    a=v[:,:-len(COLS)].reshape(len(v),len(NAME),len(TARGET))
    aux=v[:,-len(COLS):]
    own,gap,sq,e,o,m,first,second,third,fourth=aux.T
    if not (np.isin(own,(0,1)).all() and (sq>=5).all() and (first>=sq).all() and
            (first<=sq*6).all() and (np.abs(gap)<=64).all() and (aux[:,2:]>=0).all()):
        raise ValueError("合法手数")
    if np.any(np.abs(a)>65) or (a[:,1:3]<a[:,:1]).any() or (a[:,3:]>a[:,:1]).any():
        raise ValueError("最小最大の方向")
    legal,safe,before,flip,either,saved=a.transpose(2,0,1)
    if (legal>safe).any() or (before>safe).any() or (either>safe).any() or (saved>safe).any():
        raise ValueError("制約")
    if np.any((safe<65)!=(before<65)) or np.any((safe<65)!=(either<65)) or (flip<1).any():
        raise ValueError("機会の包含関係")
    if np.any((flip==1)&(either>0)) or (e>m).any() or (o>m).any() or (m>sq).any():
        raise ValueError("両条件")
    for result,number in [(safe<=0,e),(flip==1,o),(either<=0,m)]:
        if np.any(result[:,0]!=(number>0)):raise ValueError("手段")
    return a,aux


def count(x):
    """各条件を独立のゲームとして数える。"""
    n=len(x)
    y,z=verify(x)
    d=dict(n=n)
    d["work"]=dict(zip(COLS[-4:],z[:,-4:].sum(0).tolist()))
    for name,t in zip(NAME,y.transpose(1,0,2),strict=True):
        legal,safe,before,flip,either,saved=t.T
        d[name]=dict(legal=int((legal<=0).sum()),pre=int((before<=0).sum()),
            safe={str(k):int((safe<=k).sum()) for k in LEVELS},
            threshold80=next((k for k in LEVELS if (safe<=k).sum()*5>=4*n),None),
            open=int((safe<65).sum()),either=int((either<=0).sum()),
            one=int((flip==1).sum()),two=int((flip<=2).sum()),saved=int((saved<=0).sum()))
    e,o,m=z[:,3:6].T
    d["firstSquares"]={name:[int((v==0).sum()),int((v==1).sum()),int((v>=2).sum())]
                        for name,v in zip(("e3","one","either"),(e,o,m),strict=True)}
    d["bothLost"]=int(((m>0)&(o==0)&(e==0)).sum())
    return d


def groups(tag,data,records):
    result={}
    for key in GROUPS[tag]:
        p=[j for j,r in enumerate(records) if r[2]==key]
        unique=list(dict.fromkeys(records[j][3].tobytes() for j in p))
        first={records[j][3].tobytes():j for j in reversed(p)}
        short=[first[w] for w in unique]
        x=data[p]
        lo=x[:,-len(COLS)+1]<=0
        if not len(p):raise ValueError(("対局がない",tag,key))
        result[key]=dict(full=count(x),unique=count(data[short]),low=count(x[lo]) if lo.any() else None,
                         high=count(x[~lo]) if (~lo).any() else None)
        f=result[key]["full"]
        print(key,len(p),f["all"],f["firstSquares"])
    return result


def checks(tag,x,records):
    """通し番号から選ぶ12局と、該当があれば二条件の違いが出る標本。"""
    data=[]
    rng=np.random.default_rng(415301)
    for key in GROUPS[tag]:
        p=np.array([j for j,item in enumerate(records) if item[2]==key])
        subset=rng.choice(p,12,replace=False).tolist()
        a=x[p]
        for ok in [(a[:,0]<=0)&(a[:,1]>0), (a[:,3]>1)&(a[:,1]>0)&(a[:,4]<=0),
                   (a[:,1]>0)&(a[:,5]<=0), a[:,1]==65]:
            if ok.any():subset.append(int(p[ok][0]))
        for j in dict.fromkeys(subset):
            g,i,_,line,_=records[j]
            data.append(dict(index=j,origin=[g,i,key],line=line.tolist(),want=x[j,:-1].tolist()))
    return data


def run(tag,threads,report,redo):
    if not 1<=threads<=4:raise ValueError("並列数")
    meta,_,records=sources(tag,GROUPS[tag])
    if tag=="pure" and (len(meta)!=6 or len(records)!=3349):raise ValueError(("再生用対局数",len(meta),len(records)))
    if tag=="even" and len(meta)!=4:raise ValueError("比較未完")
    config=dict(inputs=meta,rule=even()["open3"],src=SOURCE)
    begin=time.monotonic()
    dll()
    rows=[]
    with ThreadPoolExecutor(threads) as pool:
        for j in range(0,len(records),75):
            check_stop()
            part=records[j:j+75]
            conf=dict(config,idx=[list(r[:3]) for r in part])
            name=DATA/tag/SOURCE[:12]/f"{j:05d}.npz"
            if not name.exists():
                x=np.stack(list(pool.map(test,[r[3] for r in part])))
                verify(x)
                save(name,cfg=json.dumps(conf),x=x)
            with np.load(name,allow_pickle=False) as p:
                if json.loads(str(p["cfg"]))!=conf or len(p["x"])!=len(part):raise ValueError("実験が異なる")
                y=p["x"]
                verify(y)
            if redo:
                z=np.stack(list(pool.map(test,[r[3] for r in part])))
                if not np.array_equal(z,y):raise ValueError(("再検算",j))
            rows.extend(y)
            if not j%300:print(tag,len(rows),len(records),round(time.monotonic()-begin,2),flush=True)
    x=np.stack(rows)
    results=groups(tag,x,records)
    # 列ごとに達成する手は違い得る。
    if report:
        store("gate-"+tag,dict(config,results=results,
            values=TARGET,teams=NAME,other=COLS,sha=hashlib.sha256(x.tobytes()).hexdigest()))
        store("gate-checks-"+tag,dict(src=SOURCE,checks=checks(tag,x,records)))
    return x,records


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",choices=GROUPS)
    p.add_argument("--threads",type=int,default=1)
    p.add_argument("--verify",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    run(o.tag,o.threads,o.report,o.verify)
