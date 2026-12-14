"""各区間での、切れる手があったか・切れる手を指したか・本当に切ったかを分離する。"""
import argparse
import json
import numpy as np

from .access import DEST, K, measure
from .arena import STORE, read
from .measure import C
from .train import low_priority


def fraction(num,den):
    return float(num/den) if den else None


def counts(y):
    right,offer,actual,used,forced,due=y.T
    games=len(y)
    active=int((right>0).sum())
    able=int((offer>0).sum())
    return dict(games=games,active=active,eligible=able,prevalence=fraction(able,games),
                access=fraction(able,active),turns=int(right.sum()),can=int(offer.sum()),
                per_turn=fraction(offer.sum(),right.sum()),selected=int(actual.sum()),used=int(used.sum()),
                used_per_game=fraction(used.sum(),games),take=fraction(used.sum(),actual.sum()),
                forced=int(forced.sum()),possible_forced=int(due.sum()))


def bands(p):
    cells=p.sum(axis=(1,3))
    return [counts(cells[:,i]) for i in range(3)]


def report(p):
    return dict(total=counts(p.sum(axis=(1,2,3))),all=bands(p),
                behind=bands(p[:,:,:,:1]),ahead=bands(p[:,:,:,2:]),
                first=bands(p[:,:1]),second=bands(p[:,1:]))


def collect(tag,keys,threads=3):
    samples={k:[] for k in keys}
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        a,b=measure(path,cfg,x,lines,threads,True)
        for key in keys:
            index=list(cfg["rules"]).index(key)
            mask=(x[:,0]==index)&(x[:,C["reason"]]!=9)
            samples[key].append((x[mask],a[mask],b[mask]))
    result={}
    for key,rows in samples.items():
        x,a,b=map(np.concatenate,zip(*rows))
        phases=[]
        for i in (0,1):
            has=a[:,i,K["present"]]>0
            part=b[has,i]
            mode=a[has,i,K["mode"]]
            phases.append(dict(n=int(sum(has)),all=report(part),
                               by_mode=[report(part[mode==m]) for m in range(3)]))
        result[key]=dict(n=len(x),phases=phases)
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--threads",type=int,default=3)
    o=p.parse_args()
    low_priority()
    d=collect(o.tag,o.keys,o.threads)
    path=DEST/f"timing-{o.tag}.json"
    before=json.loads(path.read_text()) if path.exists() else {}
    path.write_text(json.dumps(dict(before,**d),allow_nan=False),encoding="utf8")
    for key,v in d.items():
        for i,q in enumerate(v["phases"]):
            print(key,i+1,q["n"],"eligible/active,actual,used",
                  *[f'{r["eligible"]}/{r["active"]},{r["selected"]},{r["used"]}' for r in q["all"]["all"]])


if __name__=="__main__":
    main()
