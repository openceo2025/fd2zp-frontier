"""同じ局面を複数の読み手に任せて、切り札の働きが同じ向きに再現したか調べる。"""
import argparse
import json
import numpy as np

from .balance import clustered_moments
from .branches import BASE
from .insight import E, EVENT
from .measure import C


def load(tag):
    batches=[]
    model=None
    size=0
    for path in sorted((BASE/tag).glob("*.npz")):
        with np.load(path,allow_pickle=False) as a:
            m=json.loads(str(a["cfg"]))
            if model is None:
                model=m
            fields=["source","variant","net","opponent","checkpoints","sims","teachers","manifest","total"]
            if (m["offset"]!=size or any(model[k]!=m[k] for k in fields)
                    or m.get("features")!=model.get("features") or list(a["schema"])!=EVENT):
                raise ValueError(f"比較の設定が一致しません {path}")
            e,x=a["events"],a["x"]
            if not np.array_equal(x[:,0],np.arange(len(e)*3)):
                raise ValueError("3分岐の順序が違います")
            score=(np.where(x[:,2],x[:,3],-x[:,3]).astype(float)+1).reshape(-1,3)/2
            done=(x[:,C["reason"]].reshape(-1,3)!=9).all(1)
            games=(a["sources"].astype(np.int64)<<32)+e[:,E["game"]].astype(np.int64)
            batches.append((e,score,done,games))
            size+=len(e)
    if not batches or size!=model["total"]:
        raise ValueError(f"一部の分岐だけを集計できません {tag}")
    return model,*map(np.concatenate,zip(*batches))


def table(e,x,groups):
    """各盤を等重みにして、同じ程度の対局で符号がそろった割合を併記する。"""
    if not len(e):
        return dict(n=0)
    def m(a):
        return clustered_moments(a,groups)
    a,b,c=x.transpose(2,0,1)
    av,hold,lost=x.mean(axis=1).T
    take=a>b
    keep=b>a
    save=b>c
    played=e[:,E["actual"]]>0
    reduced=(e[:,E["drop_good"]]>=2)&(e[:,E["hold_good"]]<=1)
    u=np.column_stack([av,hold,lost])
    return dict(n=len(e),different_games=len(np.unique(groups)),now=m(av),hold=m(hold),lost=m(lost),
                use_effect=m(u[:,0]-u[:,1]),option_effect=m(u[:,1]-u[:,2]),
                helps_every_time=m(take.all(1)),hurts_every_time=m(keep.all(1)),
                reversal_every_time=m(((a==1)&(b==0)).all(1)),
                useful_to_wait=m(save.all(1)),cost_to_wait=m((b<c).all(1)),
                disagreed=m(take.any(1)&keep.any(1)),
                squeezed=m(reduced),squeezed_and_benefited=m(reduced&save.all(1)),
                missed_switch=m((~played)&take.all(1)),missed_hold=m(played&keep.all(1)))


def decision(e,x,groups):
    """同じ短い読みに基づく選択を、読み方の異なる対局者全員の指し切りで照合する。"""
    gap=e[:,E["now0"]:E["now5"]+1]-e[:,E["hold0"]:E["hold5"]+1]
    a,b,_=x.mean(axis=1).T
    played=np.where(e[:,E["actual"]]>0,a,b)
    positive=gap>=.1
    initial=np.where(positive[:,0],a,b)
    policy={}
    for j,h in enumerate((0,2,3,5)):
        value=np.where(positive[:,j],a,b)
        hidden=(gap[:,0]<.05)&positive[:,j]
        policy[str(h)]=dict(switches=int(positive[:,j].sum()),
                            score=clustered_moments(value,groups),
                            compared_to_surface=clustered_moments(value-initial,groups),
                            compared_to_recorded=clustered_moments(value-played,groups),
                            discoveries=table(e[hidden],x[hidden],groups[hidden]))
    return policy


def analyze(tags):
    meta,e,x,done,ids=load(tags[0])
    cols=[x]
    configs=[meta]
    for tag in tags[1:]:
        check,ev,y,keep,idx=load(tag)
        if check["manifest"]!=meta["manifest"] or check["variant"]!=meta["variant"] or not np.array_equal(e,ev) or not np.array_equal(ids,idx):
            raise ValueError("同じ元棋譜の同じ局面だけを比較してください")
        if any(all(z[k]==check[k] for k in ("checkpoints","teachers","sims","seed")) for z in configs):
            raise ValueError("同じ条件を2回数えられません")
        done&=keep
        configs.append(check)
        cols.append(y)
    x=np.stack(cols,axis=1)[done]
    e,ids=e[done],ids[done]
    if not len(e):
        raise ValueError("有効な対局なし")
    def take(sel):
        return table(e[sel],x[sel],ids[sel])
    low,lead=e[:,E["positional"]]<=.35,e[:,E["positional"]]>=.65
    band=np.digitize(e[:,E["local"]],[16,31])
    phases=[]
    for phase in (1,2):
        here=e[:,E["phase"]]==phase
        phases.append(dict(all=take(here),behind=take(low&here),ahead=take(lead&here),
                           timing=[take(low&here&(band==b)) for b in (0,1,2)],
                           by_mode=[take(low&here&(e[:,E["mode"]]==m)) for m in (0,1,2)]))
    return dict(source=meta["source"],variant=meta["variant"],tags=tags,
                conditions=[{k:z[k] for k in ("net","opponent","sims","teachers","checkpoints")} for z in configs],
                sampled=len(done),excluded=int((~done).sum()),all=take(np.ones(len(e),bool)),
                decisions=decision(e,x,ids),behind=take(low),ahead=take(lead),phases=phases)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    o=p.parse_args()
    summary=analyze(o.tags)
    path=BASE/("joker-"+"-".join(o.tags)+".json")
    path.write_text(json.dumps(summary,allow_nan=False,ensure_ascii=False,indent=2),encoding="utf8")
    for i,q in enumerate(summary["phases"]):
        for key in ("behind","ahead"):
            c=q[key]
            if c["n"]:
                print(i+1,key,c["n"],*(round(c[k]["value"]*100,2) for k in
                      ("use_effect","option_effect","helps_every_time","hurts_every_time","squeezed_and_benefited")))
    for h,d in summary["decisions"].items():
        print(h,"score",round(d["score"]["value"]*100,2),"hidden",d["discoveries"]["n"])


if __name__=="__main__":
    main()
