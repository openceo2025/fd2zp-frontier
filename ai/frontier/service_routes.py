"""独立確認の選抜・判定に使わない、開始別の経路と先に宣言した席の検査。"""
import argparse

import numpy as np

from . import service_plan as p
from .service_results import FINALS, verified

STAGES=("scan3","scan16","semi48",*FINALS)


def outcomes(x, side=1):
    done=x[:,4]!=9
    v=x[done,3]*side
    w,d,l=[int((v==a).sum()) for a in (1,0,-1)]
    n=len(x)
    if w+d+l!=int(done.sum()):
        raise ValueError("勝敗")
    return dict(n=n,w=w,d=d,l=l,cut=n-len(v),
                low=(w+d/2)/n if n else None,high=(w+d/2+n-len(v))/n if n else None)


def by_start(x, opening):
    if not len(x) or not (x[:,1]==opening).all():
        raise ValueError("開始")
    if (not np.isin(x[:,7],(1,2,3)).all() or not np.isin(x[:,28],(-1,0,1)).all() or
            not ((x[:,28]!=0)==(x[:,7]>1)).all() or not ((x[:,5]==(opening+x[:,7]-1)%3)|(x[:,4]==9)).all()):
        raise ValueError("経路と宣言者")
    changed=x[x[:,7]>1]
    if not ((changed[:,9]>=1)&(changed[:,9]<changed[:,8])).all():
        raise ValueError("変更時期")
    time=changed[:,9]
    complete=x[x[:,4]!=9]
    return dict(first=outcomes(x),
                end_counts=[int((complete[:,5]==m).sum()) for m in range(3)],
                switches=[outcomes(x[x[:,7]==mask]) for mask in (1,2,3)],
                declared_by_first=outcomes(changed[changed[:,28]==1]),
                declared_by_second=outcomes(changed[changed[:,28]==-1],-1),
                by_16=int((time<=16).sum()),
                first_plies=np.quantile(time,[.25,.5,.75]).tolist() if len(time) else None)


def analyze(stage):
    if stage not in STAGES:
        raise ValueError(stage)
    meta,rows=verified(stage)
    x=np.vstack(list(rows.values()))
    result={}
    for i,rule in enumerate(meta["rules"]):
        y=x[x[:,0]==i]
        routes=[by_start(y[y[:,1]==k],k) for k in range(3)]
        info=meta["choices"][rule]
        stats=info["precision"]
        for j,r in enumerate(routes):
            a=r["first"]
            d=stats["first"][j]
            n=sum(val["end_counts"][j] for val in routes)
            end=stats["final"][j]
            if (a["n"]!=d["n"] or a["cut"]!=stats["cut"][j] or
                    not np.allclose([a["low"],a["high"],n/len(y)],
                                    [d["worst"],d["best"],end["worst"]],atol=1e-10,rtol=0)):
                raise ValueError("開始別の得点か決着が検算と違います")
        totals=[sum(r["switches"][k]["n"]-r["switches"][k]["cut"] for r in routes) for k in range(3)]
        if totals!=info["count"]:
            raise ValueError("変更回数")
        result[rule]=routes
    out=p.REPORT/("routes-"+stage+".json")
    p.write(out,dict(source=p.sha(p.REPORT/(stage+".json")),routes=result),freeze=True)
    print(out.name)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("stages",choices=STAGES,nargs="+")
    for name in cli.parse_args().stages:
        analyze(name)
