"""実際の終局を主指標とする。各AIの得点・変更権を見送った場面・最終盤の観測も残す。"""
import argparse
import collections
import json
from pathlib import Path

import numpy as np

from .balance import gates, opening_sensitivity
from .core import ROOT
from .insight import data,G,E
from .measure import C
from .train import low_priority


def mean(v):
    return float(np.mean(v,dtype=np.float64)) if len(v) else None


def quant(v):
    return np.quantile(v,[.1,.25,.5,.75,.9]).tolist() if len(v) else None


def ratio(a,b):
    return float(a/b) if b else None


def endings(y,prefix=""):
    count=lambda k:int(y[:,G[prefix+k]].sum(dtype=np.float64))
    n=count("moves") if prefix else count("final_moves")
    return dict(plies=n,adverse=count("adverse"),multiple=count("multiple"),
                options=ratio(count("multiple"),count("adverse")),
                meaningful=ratio(count("meaningful"),n),volatile=ratio(count("volatile"),n))


def timing(e):
    chosen=e[e[:,E["actual"]]>0]
    sampled=e[e[:,E["sample"]]>0]
    lead=sampled[sampled[:,E["positional"]]>=.65]
    under=sampled[sampled[:,E["positional"]]<=.35]
    gap=chosen[:,E["now0"]:E["now5"]+1]-chosen[:,E["hold0"]:E["hold5"]+1]
    delta=sampled[:,E["now5"]]-sampled[:,E["hold5"]]
    positive=(gap[:,0:1]<.05)&(gap>=.1)
    hidden=(gap[:,0]<.05)
    return dict(n=len(sampled),used=len(chosen),behind=len(under),ahead=len(lead),
                holder_gain=mean(sampled[:,E["hold5"]]-sampled[:,E["drop5"]]),
                now_gain=mean(delta),
                immediate=mean(np.abs(gap[:,0])>=.15),
                latent={str(k):mean(positive[:,j]) for j,k in enumerate((0,2,3,5)) if j},
                visible=mean((gap[:,0]>=.1)&(gap[:,3]>=.1)),
                seen_once=mean(positive.any(1)),retained=mean(hidden&(gap[:,3]>=.1)),
                illusion=mean(positive[:,:3].any(1)&(gap[:,3]<.05)),
                close_choice=mean(np.abs(delta)<=.10), both_paths=mean((sampled[:,E["now5"]]>=.20)&(sampled[:,E["hold5"]]>=.20)),
                behind_now=mean(under[:,E["now5"]]-under[:,E["hold5"]]),
                escape=mean((under[:,E["now5"]]>=.35)&(under[:,E["now5"]]-under[:,E["hold5"]]>=.10)),
                threat=mean(lead[:,E["drop_good"]]-lead[:,E["hold_good"]]),
                squeeze=mean((lead[:,E["drop_good"]]>=2)&(lead[:,E["hold_good"]]<=1)),
                worst_lock=mean((lead[:,E["drop_good"]]>=2)&(lead[:,E["hold_good"]]==0)))


def events(e):
    sampled=e[:,E["sample"]]>0
    used=e[:,E["actual"]]>0
    periods=np.digitize(e[:,E["local"]],[16,31])
    return dict(**timing(e),samples=int(sampled.sum()),voluntary=int(used.sum()),
                when=[[timing(e[(e[:,E["phase"]]==p)&(periods==k)]) for k in range(3)] for p in (1,2)])


def turn_by_start(x,y):
    wh=x[:,C["who1"]]
    score=(x[:,C["result"]]*wh+1)/2
    length=x[:,C["plies"]]
    select=wh!=0
    forced=y[:,G["forced"]]>0
    seen=x[:,C["seen"]]>0
    judged=x[:,C["judged"]]
    evaluated=seen&np.isfinite(judged)
    decided=evaluated&(np.abs(judged)>.8)
    modes=x[:,C["final"]]
    return dict(n=len(x),first=mean((x[:,C["result"]]+1)/2),
                estimated=mean((judged[np.isfinite(judged)]+1)/2),
                a_score=mean((1+np.where(x[:,C["a_first"]]>0,x[:,C["result"]],-x[:,C["result"]]))/2),
                draw=mean(x[:,C["result"]]==0),length=quant(length),avg=mean(length),long=mean(length>140),
                no_change=mean(~select),two=mean(x[:,C["phases"]]==3),
                finals=[mean(modes==j) for j in range(3)],changer=mean(score[select]),used=int(select.sum()),
                deadline=int(forced.sum()),forced_score=mean((1+x[forced,C["result"]]*x[forced,C["who2"]])/2),
                no_offer=mean(y[:,G["lock1"]]>0),no_response=mean(y[select,G["lock2"]]>0),
                tail=mean(y[:,G["tail"]]),settled=mean(decided[evaluated]),
                settled_overall=mean(decided) if np.all(~seen|evaluated) else None,
                decisive_n=int(decided.sum()),seen=int(seen.sum()),evaluated=int(evaluated.sum()),
                confirmed=mean(np.sign(judged[decided])==x[decided,C["result"]]),
                after=quant(y[select,G["final_moves"]]),at=quant(x[select,C["len1"]]))


def calibration(x):
    """判定が使われた局面に限り、先手評価と実際の終局の差を分離して出す。"""
    rows=x[(x[:,C["seen"]]>0)&np.isfinite(x[:,C["judged"]])]
    def metrics(v):
        pred=(v[:,C["judged"]]+1)/2
        real=(v[:,C["result"]]+1)/2
        return dict(n=len(v),predicted=mean(pred),actual=mean(real),bias=mean(pred-real),
                    squared_error=mean((pred-real)**2),confident=mean(np.abs(pred-.5)>.4))
    return dict(all=metrics(rows),by_end=[metrics(rows[rows[:,C["final"]]==m]) for m in range(3)],
                by_start=[metrics(rows[rows[:,C["start"]]==m]) for m in range(3)])


def card(x,y,e,lines):
    bal=gates(x,C)
    done=x[:,C["reason"]]!=9
    e=e[done[e[:,E["game"]].astype(int)]]
    full=x[done]
    end=y[done]
    changed=end[:,G["used"]]>0
    last=end[changed]
    T=end[:,G["tail"]]
    rear=end[:,G["adverse_games"]]>0
    played=turn_by_start(full,end)
    by=[turn_by_start(full[full[:,1]==m],end[full[:,1]==m]) for m in range(3)]
    f=full[:,C["phases"]]
    first=end[:,G["first_use"]]
    possible=end[:,G["first_opportunity"]]
    available=end[:,G["eligible1"]]+end[:,G["eligible2"]]
    q=last[:,G["final_moves"]]
    lines_count=collections.Counter((int(row[1]),v.tobytes()) for v,row in zip(lines,x))
    opens=[]
    for m in range(3):
        counts=collections.Counter(l[:8].tobytes() for l,r in zip(lines,x) if r[1]==m)
        opens.append(dict(unique=len(counts),modal=ratio(max(counts.values(),default=0),counts.total())))
    return dict(n=len(x),balance=bal,summary=played,by_start=by,calibration=calibration(full),
                openings=opening_sensitivity(x,C,lines),
                distinct=len(lines_count),max_repetitions=max(lines_count.values()),opening8_tokens=opens,
                tails=dict(mean=mean(T),any=mean(T>0),conditional=quant(T[T>0]),wrong=mean(end[T>0,G["tail_true"]]==0),
                           late20=mean(T>=20),fraction=ratio(T.sum(),full[:,C["plies"]].sum())),
                last=endings(end),after_change=endings(last),fixed=endings(end,"fixed_"),
                ending_by_mode=[endings(last[full[changed,C["final"]]==m]) for m in range(3)],
                games_behind=int(rear.sum()),options_in_game=mean(end[rear,G["rescued_games"]]>0),
                abrupt=mean(q<=6),middle2=mean(full[f==3,C["len2"]]<=2),
                early=mean((first[changed]==possible[changed])&(possible[changed]>=0)),
                expiry=mean(end[:,G["expiry"]]>0),forced=int(end[:,G["forced"]].sum()),
                offered=ratio(available.sum()+end[:,G["forced"]].sum(),end[:,G["eligible"]].sum()),
                per_game=mean(available),turns=events(e))


def collect(tag, width=2,threads=5):
    groups=collections.defaultdict(list)
    descriptions={}
    origin=[]
    for path,cfg,x,lines,y,e in data(tag,width,threads):
        origin.append(dict(name=path.name,**{k:v for k,v in cfg.items() if k!="rules"}))
        for j,(name,rule) in enumerate(cfg["rules"].items()):
            sel=np.flatnonzero(x[:,0]==j)
            idx=e[:,E["game"]].astype(int)
            z=e[x[idx,0]==j].copy()
            z[:,E["game"]]=np.searchsorted(sel,z[:,E["game"]])
            groups[name].append((x[sel],y[sel],z,[lines[i] for i in sel]))
            if name in descriptions and descriptions[name]!=rule:
                raise ValueError("同名の別ルールがあります")
            descriptions[name]=rule
    if not groups:
        raise ValueError("対局がありません "+tag)
    out={}
    for name,items in groups.items():
        n=0
        stratified=[]
        for x,y,e,_ in items:
            z=(x[:,C["reason"]]!=9)
            e[:,E["game"]]+=n
            n+=len(x)
            stratified.append([turn_by_start(x[z&(x[:,1]==j)],y[z&(x[:,1]==j)]) for j in range(3)])
        a,b,c=[np.concatenate(v) for v in list(zip(*items))[:3]]
        lines=[line for *_,ls in items for line in ls]
        out[name]=dict(rule=descriptions[name],by_block=stratified,**card(a,b,c,lines))
    return dict(tag=tag,width=width,source=origin,items=out)


def pct(p):
    return "  -" if p is None else f"{p*100:3.0f}"


def show(d):
    print("案             局数  先手の実得点    差  決着(%)      1回目使用者の得点  0回 2回 急終 末尾 選択 5手 発見  圧迫")
    for name,k in d["items"].items():
        b,s,z=k["balance"],k["summary"],k["turns"]
        print(f"{name:<13} {k['n']:5}",*[" ".join(pct(p[t]) for p in k["by_start"]) for t in ["first"]],
              f"{100*b['gap']:5.1f}"," ".join(map(pct,s["finals"])),"  ",
              " ".join(pct(t["changer"]) for t in k["by_start"])," ",
              pct(s["no_change"]),pct(s["two"]),pct(k["abrupt"]),f"{s['tail']:4.1f}",pct(k["after_change"]["options"]),
              pct(z["latent"]["5"]),pct(z["seen_once"]),pct(z["squeeze"]))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--threads",type=int,default=5)
    p.add_argument("--width",type=int,default=2)
    p.add_argument("--report",action="store_true",help="小さい確定版の検証用に reports にも保存")
    o=p.parse_args()
    low_priority()
    for tag in o.tags:
        d=collect(tag,o.width,o.threads)
        out=ROOT/("reports" if o.report else "data/insight")/f"card-{Path(tag).name}-w{o.width}.json"
        out.write_text(json.dumps(d,ensure_ascii=False,allow_nan=False),encoding="utf-8")
        show(d)


if __name__=="__main__":
    main()
