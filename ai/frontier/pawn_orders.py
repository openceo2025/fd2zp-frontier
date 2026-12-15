"""f4・b4・g4の見た目が同じ盤で、別の指し順・学習段階から宣言を決める。"""
import argparse
from collections import defaultdict
import numpy as np

from .core import State, rules
from .debut import read_games
from .evidence import store
from .pawns import enumerate_pawns, play

TAGS=("pawns-b3","pawns-a3","pawns-a50","pawns-b52")


def transfer(p):
    """手順、選手、宣言/温存。前半2設定で選び、後半2設定で採点。"""
    p=np.asarray(p,float)
    if p.shape[1:]!=(4,2) or not len(p) or not np.isfinite(p).all():
        raise ValueError("欠測か手順の不一致")
    early=p[:,:2,0].mean(1)-p[:,:2,1].mean(1)
    a,b=p[:,2:].transpose(2,0,1)
    def judge(diff):
        weight=(.5+.5*np.sign(diff))[:,None]
        return (weight*a+(1-weight)*b).mean(0)
    return dict(direct=judge(early),other=judge(early.sum()-early) if len(p)>1 else None,
                cut=a.mean(0),stay=b.mean(0),delta=(p[:,:,0]-p[:,:,1]).mean(0))


def score(groups):
    def summarize(rows):
        out=dict(boards=len(rows),orders=sum(r["n"] for r in rows))
        if not rows:
            return out
        def means(k):
            return np.mean([r[k] for r in rows],axis=0)
        out["delta"]=means("delta").tolist()
        for choice in ("direct","other"):
            if all(r[choice] is not None for r in rows):
                sel=means(choice)
                out[choice]=dict(score=sel.tolist(),over_cut=(sel-means("cut")).tolist(),
                                 over_stay=(sel-means("stay")).tolist())
        return out
    rows=[]
    for fen,order in sorted(groups.items()):
        p=np.stack(list(order.values()))
        v=transfer(p)
        rows.append(dict(fen=fen,n=len(order),all_cut=bool(np.all(p[:,:,0]>p[:,:,1])),
                         all_stay=bool(np.all(p[:,:,0]<p[:,:,1])),
                         orders={" ".join(k):a.tolist() for k,a in order.items()},
                         **{k:x.tolist() if x is not None else None for k,x in v.items()}))
    return dict(all=summarize(rows),repeated=summarize([r for r in rows if r["n"]>1]),
                cut_consistent=[r["fen"] for r in rows if r["all_cut"]],
                stay_consistent=[r["fen"] for r in rows if r["all_stay"]],rows=rows)


def main():
    a=argparse.ArgumentParser()
    a.add_argument("--report",action="store_true")
    args=a.parse_args()
    src={}
    points=[]
    ref=None
    for tag in TAGS:
        plan,spec,checks,x,_=read_games(tag)
        if plan.get("book")!="three-pawns" or (ref and ref!=plan):
            raise ValueError("試験の不一致")
        ref=plan
        src[tag]=dict(spec=spec,files=checks)
        points.append(np.where(x[:,4]==9,np.nan,.5+.5*x[:,3]))
    points=np.array(points).T
    jobs,labels=enumerate_pawns(ref["rules"])
    where={key:i for i,key in enumerate(labels)}
    out={}
    for version,r in ref["rules"].items():
        groups=defaultdict(dict)
        for i,((k,name,pair),(_,_,prefix,move)) in enumerate(zip(labels,jobs,strict=True)):
            if k!=version or name!="stay":
                continue
            state=play(State(0,rules(**r)),prefix+move)
            if state.info()["mode"]!=0 or state.info()["ply"]!=5:
                raise ValueError("g4後のチェスの局面ではありません")
            fen=state.fen()
            groups[fen][pair]=points[[where[k,"cut",pair],i]].T
        result=out[version]=score(groups)
        print(version,len(result["cut_consistent"]),len(result["stay_consistent"]))
        for k in ("all","repeated"):
            row=result[k]
            print(k,row["boards"],row["orders"],np.round(row["delta"],4))
            for policy in ("direct","other"):
                if policy in row:
                    print(policy,np.round(list(row[policy].values()),4))
    if args.report:
        store("pawn-orders",dict(inputs=src,tags=TAGS,results=out))


if __name__=="__main__":
    main()
