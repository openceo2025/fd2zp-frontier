"""リバーシ開始で、変更を含む3手詰めだけを逃さない場合の棋譜上の得点差。
実際の対局数にも事前の採否にも含めない。相手と自分の着手は最初の介入まで固定。
"""
import argparse

import numpy as np

from . import force
from . import service_plan as plan
from .service_controls import interval
from .service_defense import K, first_threats, counts
from .service_results import FINALS, verified

# いずれも「宣言後の全応手の一つ一つに詰ませる手がある」と確認した場合だけ。
TESTS=("finish", "declare", "find", "from_17")
SEATS={"both":0,"first":1,"second":-1}


def intervene(block, size, test, side):
    if test not in TESTS or side not in (-1,0,1):
        raise ValueError("条件")
    v=block[(block[:,K["phase"]]==1)&(block[:,K["force"]]>0)]
    if test=="finish":v=v[v[:,K["hit"]]>0]
    if test=="declare":v=v[v[:,K["selected"]]>0]
    if test=="from_17":v=v[v[:,K["ply"]]>16]
    if side:v=v[v[:,K["who"]]==int(side>0)]
    a=first_threats(v)
    ids=a[:,K["game"]].astype(int)
    if (ids<0).any() or (ids>=size).any():
        raise ValueError("対局番号")
    actor=np.zeros(size,dtype=np.int8)
    actor[ids]=2*a[:,K["who"]]-1
    return actor


def evaluate(files,side):
    # 同一局を変えた場合と変えなかった場合の差を取り、各AIの組と席を同じ重みで平均。
    scores=[]
    gains=[]
    attacks=np.zeros((2,3),int)
    for x,actor in files:
        cut=x[:,4]==9
        result=x[:,3]
        if ((actor!=0)&cut).any() or not np.isin(result,(-1,0,1)).all():
            raise ValueError("採点")
        played=(1+result.astype(float))/2
        changed=np.where(actor==0,played,(1+actor.astype(float))/2)
        for i,role in enumerate((1,-1)):
            for j,outcome in enumerate((1,0,-1)):
                attacks[i,j]+=int(((actor==role)&(result==role*outcome)).sum())
        bounds=np.column_stack([changed,changed])
        delta=bounds-played[:,None]
        bounds[cut]=[0.,1.]
        # 未終局の棋譜はどちらかだけを補う場合、得点差の符号だけは決まる。
        delta[cut]=[0. if side>0 else -1.,0. if side<0 else 1.]
        for a in (0,1):
            mask=x[:,2]==a
            scores.append(bounds[mask])
            gains.append(delta[mask])
    if len({len(s) for s in scores})!=1:
        raise ValueError("対局数の不一致")
    aggregate=lambda parts:interval([(1/len(parts),s) for s in parts])
    return dict(first=aggregate(scores),gain=aggregate(gains),
                # 初回の該当者から見た元の勝・分・敗。先手の得点の増減とは分ける。
                by_actor=[dict(n=int(v.sum()),w=int(v[0]),d=int(v[1]),l=int(v[2])) for v in attacks])


def main(name):
    meta,_=verified(name)
    candidate,=meta["rules"]
    stage=plan.BY_NAME[name]
    path=plan.REPORT/("defense-"+name+".json")
    defense=plan.read(path)
    decisions=plan.REPORT/("decisions-"+name+".json")
    if (defense["source"]!=plan.sha(decisions) or
            plan.read(decisions)["source"]!=plan.sha(plan.REPORT/(name+".json")) or
            defense["candidate"]!=candidate or defense["checker"]!=force.fingerprint()):
        raise ValueError("検査元")
    files={g:[] for g in stage.groups}
    check=[]
    for file,(g,_,_) in stage.blocks():
        with np.load(plan.GAMES/stage.tag/file,allow_pickle=False) as data:
            x=data["x"]
        with np.load(force.DIR/stage.tag/candidate/(file[:-4]+"-full.npz"),allow_pickle=False) as data:
            if str(data["digest"])!=force.fingerprint()+meta["blocks"][file]["sha256"]:
                raise ValueError("棋譜と詰み判定の照合")
            v=data["block"]
        v=v[v[:,K["phase"]]==1]
        check.append(first_threats(v))
        ids=v[:,K["game"]].astype(int)
        if (not (x[ids,1]==2).all() or not (x[ids,3]==v[:,K["winner"]]).all()
                or not (v[:,K["who"]]==v[:,K["ply"]]%2).all()
                or (v[:,K["hit"]]>v[:,K["selected"]]).any()):
            raise ValueError("局面の対応")
        files[g].append((x,v))
    if counts(np.vstack(check))!=defense["first_threat"]:
        raise ValueError("初回の全数")
    all_games=np.vstack([x[x[:,1]==2] for group in files.values() for x,_ in group])
    n=len(all_games)
    cuts=int((all_games[:,4]==9).sum())
    result=dict(source=plan.sha(path),candidate=candidate,games=n,cut=cuts,
                original=meta["choices"][candidate]["precision"]["first"][2],tests={})
    for t in TESTS:
        scenario={}
        for role,side in SEATS.items():
            pairs=[]
            for group in files.values():
                rounds=np.vstack([x[x[:,1]==2] for x,_ in group])
                actors=np.concatenate([intervene(v,len(x),t,side)[x[:,1]==2] for x,v in group])
                pairs.append((rounds,actors))
            entry=evaluate(pairs,side)
            if entry["first"]["units"]!=n:
                raise ValueError("対象局数")
            if not cuts:
                a,b=entry["by_actor"]
                gain=(a["l"]+.5*a["d"]-b["l"]-.5*b["d"])/n
                if abs(result["original"]["worst"]+gain-entry["first"]["mid"])>1e-9:
                    raise ValueError("補正得点")
            scenario[role]=entry
        result["tests"][t]=scenario
    target=plan.REPORT/("mate-gain-"+name+".json")
    plan.write(target,result,freeze=True)
    print(target.name,n,cuts,{k:[round(s["first"]["mid"]*100,3) for s in items.values()]
                             for k,items in result["tests"].items()})


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("stages",choices=FINALS,nargs="+")
    for name in parser.parse_args().stages:
        main(name)
