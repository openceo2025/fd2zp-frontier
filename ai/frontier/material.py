"""β1の実戦でだけ、駒の枚数で2回目の変更を早めたら何が見えるかを測る。"""
from concurrent.futures import ThreadPoolExecutor
import argparse
import ctypes as c
import hashlib

import numpy as np

from .access import K,one
from .arena import STORE,read,save
from .build import build
from .core import ROOT,ptr,rules
from .design import window
from .evidence import files,store
from .measure import C
from .train import check_stop,low_priority

BASE=ROOT/"data"/"material"
TARGET=rules(**window()["wave"])


def stage():
    """測定用の関数だけを追加して独立したDLLにする。対局用のソースと設定は変えない。"""
    src={p.name:p.read_bytes() for p in sorted((ROOT/"engine").glob("*.?pp"))}
    src["api.cpp"]+=b"\n"+(ROOT/"experiments"/"material.inc").read_bytes()
    digest=hashlib.sha256(b"".join(src.values())).hexdigest()
    folder=BASE/digest[:20]
    folder.mkdir(parents=True,exist_ok=True)
    for key,raw in src.items():
        path=folder/key
        if not path.exists():path.write_bytes(raw)
        if path.read_bytes()!=raw:raise ValueError("観測用のコードが一致しません")
    lib=c.CDLL(str(build(folder)))
    f=lib.fr_material
    f.restype=c.c_int
    f.argtypes=[c.c_void_p,c.c_int,c.c_void_p,c.c_int,c.c_void_p]
    return f,digest


def sources():
    rows=[]
    for path in sorted((STORE/"pure").glob("*.npz")):
        cfg,x,lines=read(path)
        key=list(cfg["rules"]).index("wave")
        if not np.array_equal(TARGET,rules(**cfg["rules"]["wave"])):raise ValueError("異なる試験版")
        for v,line in zip(x,lines,strict=True):
            if v[0]==key and v[C["phases"]]>1:
                if v[C["reason"]]==9:raise ValueError("未決着")
                rows.append((v,line))
    counts=np.bincount([int(v[C["start"]]) for v,line in rows])
    if list(counts)!=[1328,1728,1772]:raise ValueError("記録の件数")
    return rows


def inspect(f,pair):
    check_stop()
    v,l=pair
    m=int(v[C["start"]])
    raw=np.zeros((len(l),14),np.int32)
    count=f(ptr(TARGET),m,ptr(l),len(l),ptr(raw))
    if count<=0:raise ValueError(("指し手の再生",count))
    x=raw[:count]
    base=(x[:,0]>=23)
    if not np.all(x[:,0]==np.arange(1,2*count,2)):raise ValueError("手番の交替")
    if not np.all(x[:,3]==-int(v[C["who1"]])):raise ValueError("権利の取り違え")
    if np.any((x[:,6:10]==0)&(x[:,10:]>0)):raise ValueError("即負けを避ける手の数")
    a=one((TARGET,m,l))[0][1]
    check=[int(np.sum((x[:,9]&1)*base)),int(np.sum((x[:,9]>>1)*base)),count]
    if check!=[a[K[k]] for k in ("opportunities","selected","right")]:
        raise ValueError(("β1の元の機会が一致しない",check,a))
    return x.copy()


def data(threads,check):
    run,sha=stage()
    src=files(STORE/"pure")
    digest=hashlib.sha256((sha+str(src)).encode()).hexdigest()
    path=BASE/(digest[:20]+".npz")
    rows=sources()
    if not path.exists():
        if check:raise ValueError("観測記録がありません")
        with ThreadPoolExecutor(threads) as pool:
            tables=list(pool.map(lambda pair:inspect(run,pair),rows))
        save(path,sha=digest,x=np.concatenate(tables),sizes=[len(t) for t in tables])
    with np.load(path) as z:
        if str(z["sha"])!=digest:raise ValueError("観測記録が異なります")
        x=z["x"]
        sizes=z["sizes"]
    if len(rows)!=len(sizes) or sizes.sum()!=len(x) or min(sizes)<1:raise ValueError("不完全な表")
    return sha,src,np.stack([v for v,_ in rows]),x,sizes


def cases(x,field,starts=(1,3,5)):
    """列0..3は変更可能、4..7は相手の次の一手で負けない宣言。前者のビット1は実際の着手後。"""
    idx,bit={"possible":(6,1),"played":(6,2),"safe":(10,1)}[field]
    fewer,tied,more,enough=(x[:,idx:idx+4]&bit).T!=0
    any_move=fewer|tied|more
    pos=x[:,0]
    regular=(pos>=23)&enough
    # 遅い手でも盤面が条件を満たしたら枚数の必要条件は免除する。
    plans={"regular":regular,"min13":enough,"free":any_move}
    if np.any(enough&~any_move):raise ValueError("枚数免除の逆転")
    for j in starts:
        for key,eligible in (("after",fewer),("before",(x[:,2]<0)&any_move),("even",fewer|tied),
                             ("lead",more),("open",any_move)):
            plans[key+str(j)]=regular|((pos>=j)&eligible)
    return plans


def analyze(v,x,sizes):
    game=np.repeat(np.arange(len(v)),sizes)
    starts=v[:,C["start"]].astype(int)
    actor=-v[:,C["who1"]]
    holder=actor*v[:,C["result"]]
    if np.any(actor[game]!=x[:,3]):raise ValueError("棋譜の順番")
    possible=cases(x,"possible")
    safe=cases(x,"safe")
    actual=cases(x,"played")
    def reached(mask):
        return np.bincount(game[mask],minlength=len(v))>0
    early=x[:,0]<=15
    base=reached(possible["regular"])
    behind=early&(x[:,1]==0)
    ahead=early&(x[:,1]==2)
    snapshots={k:reached(t) for k,t in (("behind",behind),("ahead",ahead))}
    result={}
    for key,p in possible.items():
        s=safe[key]
        if np.any((s|actual[key])&~p) or np.any(possible["regular"]&~p):
            raise ValueError("不整合")
        fields=dict(possible=reached(p),played=reached(actual[key]),safe=reached(s),
                    safe_on_1=reached(s&(x[:,0]==1)),safe_by_5=reached(s&(x[:,0]<=5)),
                    gain=reached(s)&~base,gain_against_loss=reached(s)&~base&(holder<0),
                    early=reached(s&early),behind=reached(s&behind),ahead=reached(s&ahead))
        def count(mask):
            return {k:int((t&mask).sum()) for k,t in fields.items()}
        result[key]=[count(starts==j) for j in range(3)]
    cohorts=[]
    for j in range(3):
        mask=starts==j
        cohorts.append(dict(n=int(mask.sum()),lost_no_reply=int((mask&~base&(holder<0)).sum()),
                            **{k:int((t&mask).sum()) for k,t in snapshots.items()}))
    if [r["possible"] for r in result["regular"]]!=[882,873,727]:
        raise ValueError("実測対照が第72節と不一致")
    return dict(n=len(v),opportunities=len(x),source=cohorts,plans=result)


def main():
    low_priority()
    p=argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--verify",action="store_true")
    p.add_argument("--report",action="store_true")
    opts=p.parse_args()
    sha,src,v,x,sizes=data(opts.threads,opts.verify)
    out=analyze(v,x,sizes)
    print("eligible",out["n"],out["opportunities"],out["source"])
    for k,stats in out["plans"].items():
        print(k,[(m["safe"],m["behind"],m["ahead"]) for m in stats])
    if opts.report:store("material",dict(digest=sha,files=src,**out))


if __name__=="__main__":main()
