"""別の読み手でも同じ試合の同じ切りどきが報われるか。"""
import argparse
from itertools import combinations
import numpy as np

from .arena import STORE, read, sha
from .branches import BASE
from .evidence import files, store
from .insight import E
from .joker import load
from .timing_policy import cards, partitions


def uncertainty(point,omitted):
    if len(omitted)<2 or not np.all(np.isfinite(omitted)):
        return dict(value=float(point),se=None,lo=None,hi=None)
    n=len(omitted)
    se=np.sqrt((n-1)*np.mean((omitted-np.mean(omitted))**2))
    return dict(value=float(point),se=float(se),lo=float(point-1.644854*se),hi=float(point+1.644854*se))


def peer(d1,d2,groups,strata):
    """同じ区間から他の対局群の1決断を一様に抽出する対照。除去ごとに母数も更新する。"""
    d1,d2=np.asarray(d1,float),np.asarray(d2,float)
    groups,strata=np.asarray(groups),np.asarray(strata)
    if (any(v.shape!=d1.shape or v.ndim!=1 for v in (d2,groups,strata)) or
            not np.all(np.isfinite(d1+d2)) or (np.abs([d1,d2])>1).any()):
        raise ValueError("局面と成績に不整合")
    cells=[strata==s for s in np.unique(strata)]
    # 除去後も別の対局群を選べる層に限定する。
    keep=[u for u in cells if len(np.unique(groups[u]))>=3]
    if not keep:
        raise ValueError("対照を作れる層がありません")
    valid=np.logical_or.reduce(keep)
    g=np.unique(groups[valid])
    n=len(g)
    # 行0は全体、行1〜nは各群を取り去ったもの
    rows=np.zeros((n+1,4),float)
    direct=np.sign(d1)*d2/2
    for mask in keep:
        labels,ids,N=np.unique(groups[mask],return_inverse=True,return_counts=True)
        pos=1+np.searchsorted(g,labels)
        S=np.bincount(ids,weights=np.sign(d1[mask]))
        T=np.bincount(ids,weights=d2[mask])
        A=np.bincount(ids,weights=direct[mask])
        # 群iの期待値からは自分の群iを外す。
        base=T*(S.sum()-S)/(N.sum()-N)/2
        total=np.array([N.sum(),A.sum(),base.sum(),(A-base).sum()])
        rows+=total
        # 検算用の削除群h（行）と、採点される群i（列）は両方を外す。
        denom=N.sum()-N[:,None]-N[None,:]
        numer=S.sum()-S[:,None]-S[None,:]
        np.fill_diagonal(denom,1)
        np.fill_diagonal(numer,0.)
        b=((numer/denom)*T[None,:]).sum(axis=1)/2
        rows[pos]+=np.column_stack([-N,-A,b-total[2],-A-b+total[2]])
    avg=rows[:,1:]/rows[:,0,None]
    values={k:uncertainty(z[0],z[1:]) for k,z in zip(("same","other","gain"),avg.T)}
    return dict(n=int(rows[0,0]),excluded=int((~valid).sum()),groups=n,**values),avg


def both(a,b,groups,cells):
    x,one=peer(a,b,groups,cells)
    y,two=peer(b,a,groups,cells)
    return dict(first_to_second=x,second_to_first=y,
                symmetric={k:uncertainty(z[0],z[1:]) for k,z in
                           zip(("same","other","gain"),((one+two)/2).T)})


def compare(t1,t2):
    m,e,x,k,g=load(t1)
    v,f,y,j,h=load(t2)
    if (v["manifest"]!=m["manifest"] or v["variant"]!=m["variant"] or not np.array_equal(e,f) or
            not np.array_equal(g,h) or v["checkpoints"]==m["checkpoints"]):
        raise ValueError("異なる読み手と同一の決断が必要です")
    src=STORE/m["source"]/m["manifest"][0]["file"]
    if sha(src)!=m["manifest"][0]["sha256"]:
        raise ValueError("設定に変更があります")
    spec=read(src)[0]["rules"][m["variant"]]
    lines=[]
    for p in sorted((BASE/t1).glob("*.npz")):
        lines.extend(read(p)[2])
    if len(lines)!=len(e)*3:
        raise ValueError("棋譜数に誤り")
    _,pos=cards(spec,e,lines)
    done=k&j
    d1,d2=((u[done,0]-u[done,1]).astype(float) for u in (x,y))
    groups,_=partitions(g[done],[p for p,ok in zip(pos,done) if ok])
    strata=e[done,E["mode"]]+3*(e[done,E["phase"]]-1)
    def sub(mask):
        return both(d1[mask],d2[mask],groups[mask],strata[mask])
    summary=both(d1,d2,groups,strata)
    cells={}
    for s in np.unique(strata):
        mask=strata==s
        if len(np.unique(groups[mask]))>=3:
            cells[str(int(s))]=sub(mask)
    return dict(tags=[t1,t2],meta=[m,v],files=[files(BASE/t1),files(BASE/t2)],
                complete=int(done.sum()),incomplete=int((~done).sum()),points="fraction",
                cells=cells,all=summary)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if len(o.tags)<2:
        p.error("二つ以上の評価が必要です")
    for a,b in combinations(o.tags,2):
        r=compare(a,b)
        for k,v in list(r["cells"].items())+[("all",r["all"])]:
            print(a,b,k,v["first_to_second"]["n"],*(round(v["symmetric"][m]["value"]*100,2)
                                                      for m in ("same","other","gain")))
        if o.report:
            store("replicate-"+a+"-"+b,r)


if __name__=="__main__":
    main()
