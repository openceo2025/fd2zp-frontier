"""選ばれた手の後だけでなく、実戦で訪れた各手番で本当に変えられる手があったかを調査。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import numpy as np
from .arena import STORE,read,sha,save
from .core import ROOT,rules,lib,ptr
from .measure import C
from .scorecard import mean,quant
from .train import low_priority

DEST=ROOT/"data"/"access"
COLS=("present mode plies right opportunities selected optional first who last avoided end "
      "block from switched user reopened converted early_available early_used "
      "first_eligible second_eligible normal_turns late_crown crown").split()
K={k:i for i,k in enumerate(COLS)}
PERIODS="right optional selected used forced due".split()


def one(args):
    r,m,line=args
    out=np.zeros((2,len(K)),np.int32)
    periods=np.zeros((2,2,3,3,len(PERIODS)),np.int32)
    l=np.ascontiguousarray(line,np.uint16)
    fail=lib.fr_periods(ptr(r),int(m),ptr(l),len(l),ptr(out),ptr(periods))
    if fail:
        raise ValueError(("cannot replay",m,fail))
    return out,periods.astype(np.int16)


def measure(path,cfg,x,lines,threads,detail=False):
    cache=DEST/path.parent.name/(path.stem+"-3.npz")
    digest=sha(path)
    if cache.exists():
        with np.load(cache,allow_pickle=False) as a:
            if str(a["source"])!=digest:
                raise ValueError("棋譜が変わっています")
            return (a["access"],a["periods"]) if detail else a["access"]
    pop=[rules(**r) for r in cfg["rules"].values()]
    with ThreadPoolExecutor(threads) as pool:
        pairs=pool.map(one,((pop[int(r[0])],r[1],line) for r,line in zip(x,lines)))
        a,p=map(np.stack,zip(*pairs))
    if not (a[:,:,K["opportunities"]]>=a[:,:,K["selected"]]).all():
        raise ValueError("opportunity")
    sums=p.sum(axis=(2,3,4))
    if not (np.array_equal(sums[:,:,0],a[:,:,K["right"]]) and
            np.array_equal(sums[:,:,1],a[:,:,K["optional"]]) and
            np.array_equal(sums[:,:,3]+sums[:,:,4],a[:,:,K["switched"]]>0)):
        raise ValueError("機会数が一致しません")
    save(cache,source=digest,access=a,fields=COLS,dll=Path(lib._name).name,periods=p,period_fields=PERIODS)
    return (a,p) if detail else a


def phase(a,x):
    a,x=a[a[:,K["present"]]>0],x[a[:,K["present"]]>0]
    g=lambda k:a[:,K[k]]
    legal=g("opportunities")>0
    used=g("switched")>0
    early=legal&(g("who")==1)
    late=legal&(g("who")==-1)
    score=(x[:,C["result"]]+1)/2
    bad=g("block")>0
    return dict(n=len(a),no_offer=mean(~legal),no_voluntary=mean(g("optional")==0),
                no_actual=mean(g("selected")==0),never=int(sum(~legal)),
                possible_only_if_other_move=mean((g("selected")==0)&legal),
                declined_despite_option=mean(~used&legal),avoided=int((g("avoided")>0).sum()),
                alternate_to_terminal=int((g("end")>0).sum()),first=quant(g("first")[legal]),
                chances=quant(g("opportunities")),used=mean(used),at_first=mean(g("first")[used]==g("switched")[used]),
                privilege=mean(early[legal]),if_first=mean(score[early]),if_second=mean(score[late]),
                first_reached=int(early.sum()),second_reached=int(late.sum()),
                missing=int((g("block")==1).sum()),touching=int((g("block")==2).sum()),
                old_block=int(bad.sum()),old_block_never=int((bad&~legal).sum()),
                reopened=int((g("reopened")>0).sum()),converted=int((g("converted")>0).sum()),
                early_offer=mean(g("early_available")>0),early_used=int((g("early_used")>0).sum()),
                first_turns=mean(g("first_eligible")>0),second_turns=mean(g("second_eligible")>0),
                both_turns=mean((g("first_eligible")>0)&(g("second_eligible")>0)),
                no_normal_turn=mean(g("normal_turns")==0), crowns=int(g("crown").sum()),
                late_crowns=int(g("late_crown").sum()),at_least_twice=mean(g("optional")>=2))


def reach(periods):
    """劣勢判断を手を指す前に固定し、右と時間を残していた局だけを分母にする。"""
    cells=periods[:,:,:,:,0,:].sum(axis=2)
    def cell(y):
        n=int((y[:,0]>0).sum())
        can=int((y[:,1]>0).sum())
        return dict(active=n,can=can,rate=can/n if n else None,used=int(y[:,3].sum()))
    bands=[[cell(cells[:,p,k]) for k in range(3)] for p in (0,1)]
    ready=all(row[k]["active"]>=20 for row in bands for k in (0,2))
    return dict(bands=bands,
                floor=min(row[k]["rate"] for row in bands for k in (0,2)) if ready else None,
                difference=max(abs(row[0]["rate"]-row[2]["rate"]) for row in bands) if ready else None)


def collect(tag,threads=4):
    out={}
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        a,p=measure(path,cfg,x,lines,threads,True)
        for i,name in enumerate(cfg["rules"]):
            keep=(x[:,0]==i)&(x[:,C["reason"]]!=9)
            out.setdefault(name,[]).append((x[keep],a[keep],p[keep]))
    if not out:
        raise ValueError(tag)
    items={}
    for name,parts in out.items():
        x,a,p=map(np.concatenate,zip(*parts))
        def stats(index):
            return [phase(a[index,i],x[index]) for i in (0,1)]
        items[name]=dict(overall=stats(slice(None)),starts=[stats(x[:,1]==m) for m in range(3)],
                         behind=reach(p),behind_by_start=[reach(p[x[:,1]==m]) for m in range(3)])
    return items


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("tag",nargs="+")
    parser.add_argument("--threads",type=int,default=4)
    args=parser.parse_args()
    low_priority()
    for tag in args.tag:
        d=collect(tag,args.threads)
        (DEST/(tag+".json")).write_text(json.dumps(d,ensure_ascii=False,allow_nan=False),encoding="utf8")
        print(tag,"Reversi開始 変更可能手なし・従来の永久封鎖・解除・実際にチェスへ")
        for k,v in d.items():
            q=v["starts"][2][0]
            print(k,*(q[x] for x in ("n","never","old_block","reopened","converted")))


if __name__=="__main__":
    main()
