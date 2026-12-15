"""短い先読み同士の総当たり。原表の400手の仮点を除き、席別の最悪・最良を並べる。"""
import argparse
import json
from pathlib import Path

import numpy as np

from .balance import point
from .reader import DATA,DEPTHS,read,fingerprint,game_seed
from .evidence import store


def rows(x):
    base=len(x)
    cut=x[:,4]==9
    q=x[~cut]
    if not len(q):
        raise ValueError("有効な試合なし")
    v=q[:,3]
    both=q[q[:,7]>=2]
    return dict(n=base,cut=int(cut.sum()),first=float(v.mean()),
                limits=[float(v.sum()/base),float((v.sum()+cut.sum())/base)],
                wins=int(sum(v==1)),draws=int(sum(v==.5)),loss=int(sum(v==0)),
                median=float(np.median(q[:,5])),changed=len(both),
                second_median=float(np.median(both[:,9])) if len(both) else None,
                final=[float(np.mean(q[:,6]==k)) for k in range(3)])


def report(tag):
    ref=json.loads((DATA.parents[1]/"reports"/"frontier-next"/f"reader-{tag}.json").read_text(encoding="utf8"))
    version=fingerprint()
    if ref["reader"]!=version:
        raise ValueError("読み手が別の版です")
    result={}
    for key,base in ref["results"].items():
        table={}
        for a in DEPTHS:
            for b in DEPTHS:
                cfg,x,_=read(DATA/tag/f"{key}-{a}-{b}.npz")
                n=ref["n"]
                if cfg!=dict(version=version,rules=base["spec"],width=ref["width"],first=a,second=b,
                              varied=ref["noise"],seed=ref["seed"],n=n):
                    raise ValueError("同じ条件ではありません")
                if not np.array_equal(x[:,[0,1,2,11]],np.array([[i,a,b,game_seed(ref["seed"],i,a,b,j)]
                                                               for i in range(3) for j in range(n)])):
                    raise ValueError("試合の欠落または順序違い")
                if not np.allclose(base['by_depth'][str(a)+str(b)]['first'],x[:,3].reshape(3,n).mean(axis=1)):
                    raise ValueError("原表が異なります")
                cells=[rows(x[x[:,0]==i]) for i in range(3)]
                table[str(a)+str(b)]=dict(by_start=cells,all=rows(x),point=point([c["first"] for c in cells]),
                                          final_equal=[sum(c["final"][j] for c in cells)/3 for j in range(3)])
        same=np.array([[c["first"] for c in table[str(z)*2]["by_start"]] for z in DEPTHS])
        def advantages(a,b):
            return [(u["first"]+1-v["first"])/2 for u,v in zip(table[a]["by_start"],table[b]["by_start"])]
        result[key]=dict(matched=table,range_same=np.ptp(same,axis=0).tolist(),five_two=advantages("52","25"))
        r=table['55']
        print(key,np.round(100*same[-1],2),np.round(100*np.array(r["final_equal"]),2),
              [c["second_median"] for c in r["by_start"]],r["all"]["cut"])
    return dict(reader=version,tag=tag,games=len(result)*9*ref['n']*3,by_rule=result)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not o.tag.isalnum():
        raise ValueError(o.tag)
    out=report(o.tag)
    if o.report:
        store("short-"+o.tag,out)
