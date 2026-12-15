"""一局を通じた各席の任意宣言権と、初回を切ってから返す機会の長さ。"""
import argparse
from pathlib import Path

import numpy as np

from .access import K,measure,PERIODS
from .arena import STORE,read
from .evidence import files,store
from .measure import C
from .train import low_priority


def check(x,a,p):
    if len(x)==0 or a.shape!=(len(x),2,len(K)) or p.shape!=(len(x),2,2,3,3,len(PERIODS)):
        raise ValueError("手番表のサイズ")
    changes=a[:,:,K["user"]]
    if not (np.array_equal(changes,x[:,[C["who1"],C["who2"]]]) and
            np.array_equal((changes!=0).sum(1)+1,x[:,C["phases"]]) and
            np.array_equal(np.where(changes!=0,x[:,[C["len1"],C["len2"]]],0),a[:,:,K["switched"]]) and
            np.array_equal(p.sum(axis=(2,3,4))[:,:,3:5].sum(2),changes!=0) and
            np.all(np.abs(changes.sum(1))<2)):
        raise ValueError("宣言側または切り替え手数が不整合")
    if (p[...,3]>p[...,2]).any() or (p[...,2]>p[...,1]).any() or (p[...,1]>p[...,0]).any():
        raise ValueError("任意宣言回数の不整合")


def summary(x,a,p):
    """完走のみ。座席別の成績は宣言した本人の得点。手数は盤上で数えた手。"""
    check(x,a,p)
    n=len(x)
    one,two=a[:,:,K["user"]].T
    first,second=a[:,:,K["first"]].T
    actor=a[:,0,K["who"]]
    result=x[:,C["result"]]
    after=x[:,C["plies"]]-x[:,C["len1"]]
    response=a[:,1,K["switched"]]
    if ((two!=0)&(one!=-two)).any() or ((one!=0)&(actor==0)).any():
        raise ValueError("宣言順")
    def winner(scores):
        return [int(np.sum(scores==i)) for i in (1,0,-1)]
    def qt(z):
        return np.quantile(z,[.25,.5,.75]).tolist() if len(z) else []
    rights=p.sum(axis=(1,3,4))  # 座席・指標を残す
    def participant(seat):
        side=1-2*seat
        ever=rights[:,seat,:]>0
        play=one==side
        opp=one==-side
        made=play|(two==side)
        if not np.array_equal(made,ever[:,3]|ever[:,4]):
            raise ValueError("使用権の混同")
        return dict(optional=int(ever[:,1].sum()),offered=int(ever[:,2].sum()),
                    chose=int(ever[:,3].sum()),forced=int(ever[:,4].sum()),
                    used=int(made.sum()),no_return=int((opp&(second==0)).sum()),
                    first_access=int((actor==side).sum()),access_turn=qt(first[actor==side]),
                    led=int(play.sum()),when_first=int((play&(actor==side)).sum()),
                    declared_turn=qt(x[play,C["len1"]]),score=winner(result[play]*side),
                    answered=int((opp&made).sum()),answer_score=winner(result[opp&made]*side))
    def response_table(use):
        return [[int(((second>0)&(second<=j)&use).sum()),
                 int(((response>0)&(response<=j)&use).sum()),
                 int(((two==0)&(after<=j)&use).sum())] for j in (1,3,5)]
    def decision(user):
        use=one!=0 if user==0 else one==user
        return dict(n=int(use.sum()),after=qt(after[use]),
                    wdls=winner(one[use]*result[use]),windows=response_table(use),
                    finished=[int((x[use,C["final"]]==j).sum()) for j in range(3)])
    # phase, seat, time, 0=still present, 1=can choose a switch, 2=offered, 3=used voluntarily
    behind=(p[:,:,:,:,0,:4]>0).sum(axis=0).tolist()
    return dict(n=n,wdls=winner(result),none=int((actor==0).sum()),seats=[participant(i) for i in range(2)],
                after=[decision(s) for s in (0,1,-1)],behind=behind)


def inspect(tag,threads):
    blocks=[]
    plan=None
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        if plan is None:
            plan=cfg["rules"]
        if list(cfg["rules"].items())!=list(plan.items()):
            raise ValueError("ルールの順序に相違")
        a,p=measure(path,cfg,x,lines,threads,True)
        blocks.append((x,a,p))
    if not blocks:
        raise ValueError(tag)
    x,a,p=map(np.concatenate,zip(*blocks))
    variants={}
    excluded=[]
    for i,(k,r) in enumerate(plan.items()):
        if not (r["order"]==1 and r["right1"]==2 and r["right2"]==3 and r["changes"]==2):
            excluded.append(k)
            continue
        starts=[]
        for m in range(3):
            used=(x[:,0]==i)&(x[:,1]==m)
            keep=used&(x[:,C["reason"]]!=9)
            value=summary(x[keep],a[keep],p[keep])
            starts.append(dict(value,cut=int(used.sum()-keep.sum())))
        variants[k]=starts
    if not variants:
        raise ValueError("各自1回の循環の対象がありません")
    return dict(tag=tag,rules=plan,excluded=excluded,source=files(STORE/tag),variants=variants)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("tag")
    parser.add_argument("--report",action="store_true")
    parser.add_argument("--threads",type=int,default=2)
    options=parser.parse_args()
    if Path(options.tag).name!=options.tag or not 1<=options.threads<=6:
        parser.error("試験名・並列数")
    low_priority()
    d=inspect(options.tag,options.threads)
    for k in ("v13","wave","k3h3","k1h3"):
        if k not in d["variants"]:
            continue
        print(k,[[r["n"],*[s["optional"] for s in r["seats"]],r["after"][0]["windows"][1]] for r in d["variants"][k]])
    if options.report:
        store("entitlement-"+options.tag,d)


if __name__=="__main__":
    main()
