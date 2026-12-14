"""2番目の解禁時期を、種目で一つだけ変える価値があるか。
開始した時点で経路が確定する一方向の版だけを対象に、同条件の実測を再集計する。
実際にプレイしていない局面への外挿や、新規対局数への加算はしない。
"""
import argparse
from collections import defaultdict
import itertools
import numpy as np

from .arena import STORE
from .balance import FIRST_MIN,FIRST_MAX,GAP,FINAL_MIN,TOL
from .contrast import read
from .core import rules
from .evidence import files,store

NAMES=("chess","go","reversi")


def sets(plan):
    """3要素の順は開始。2番目の種目にすると囲碁・リバーシ・チェス。"""
    groups=defaultdict(dict)
    for i,p in enumerate(plan.values()):
        if (p["order"]!=1 or p["changes"]!=2 or p["again"] or p["free2"] or
            p["right1"]!=2 or p["right2"]!=3 or p["limit1"] or p["limit2"] or
            p["hold2"]<0 or p.get("crown",0)<=0):
            continue
        key=rules(**dict(p,hold2=0)).tobytes()
        if p["hold2"] in groups[key]:
            raise ValueError("重複する対照")
        groups[key][p["hold2"]]=i
    options=[]
    for g in groups.values():
        options.extend(itertools.product(g.values(),repeat=3))
    if not options:
        raise ValueError("候補がない")
    a=np.array(options,np.int32)
    distinct=np.array([len(set(line)) for line in options])
    return a,distinct


def samples(panel,variants,folds=4):
    """組、分割、案、開始の順。先後を入れ替えた2局の乱数を一つの組として分割。"""
    totals=[]
    if folds<2:
        raise ValueError("分割数")
    for x in panel.values():
        size=len(x)//(variants*3)
        if size<2*folds or size%2:
            raise ValueError("各席で少なくとも分割数の局が必要です")
        y=x.reshape(size,3,variants,-1)
        if (np.any(y[:,:,:,0]!=np.arange(variants)) or np.any(y[:,:,:,1]!=np.arange(3)[:,None])
            or np.any(y[:,:,:,2]!=(np.arange(size)%2)[:,None,None])):
            raise ValueError("対局の順序・座席が異なる")
        decided=y[:,:,:,4]!=9
        score=np.stack([np.ones_like(decided),~decided,(y[:,:,:,3]+1)*.5*decided,
                        *[decided&(y[:,:,:,5]==i) for i in range(3)]],axis=-1)
        parts=np.arange(size)//2%folds
        totals.append(np.stack([score[parts==k].sum(axis=0,dtype=float).transpose(1,0,2) for k in range(folds)]))
    return np.stack(totals)


def join(hist,options):
    """同じ規則と同じAIの、開始する時点で確定する条件だけを差し替える。"""
    return np.stack([hist[:,options[:,i],i,:] for i in range(3)],axis=2)


def evaluate(table):
    """表の次元は系列×案×開始×指標。中断した局を全て勝ちまたは負けに寄せる。"""
    n,cut,total=(table[:,:,:,i] for i in range(3))
    if np.any(n<=0) or np.any(cut>=n):
        raise ValueError("完走局のない開始条件")
    p=total/(n-cut)
    lower=total/n
    upper=(total+cut)/n
    finals=table[:,:,:,3:].sum(axis=2)/n.sum(axis=2,keepdims=True)
    diffs=np.stack([upper[:,:,i]-lower[:,:,j] for i,j in itertools.permutations(range(3),2)])
    excess=np.maximum.reduce([FIRST_MIN-lower.min(axis=2),upper.max(axis=2)-FIRST_MAX,
                   diffs.max(axis=0)-GAP, FINAL_MIN-finals.min(axis=2)])
    return dict(first=p,n=n,cut=cut,gap=np.ptp(p,axis=2),finals=finals,excess=excess)


def order(q,distinct):
    # 最悪系列の最大違反、同じなら簡単な規則、次に全開始の50%からの二乗誤差。
    loss=np.round(q["excess"].max(axis=0),12)
    return np.lexsort((np.mean((q["first"]-.5)**2,axis=(0,2)),distinct,loss))


def choose(stats,distinct,level):
    ranked=order(stats,distinct)
    return int(next(i for i in ranked if distinct[i]<=level))


def report(plan,env,totals):
    options,distinct=sets(plan)
    configs=list(plan.values())
    names=list(plan)
    groups=list(env)
    full=totals.sum(axis=1)
    values=evaluate(join(full,options))
    def detail(i):
        ids=options[i].tolist()
        periods=[configs[j]["hold2"] for j in ids]
        return dict(arms=[names[j] for j in ids],when=dict(zip(NAMES,periods[2:]+periods[:2])))
    def row(q,i,labels):
        return {name:{k:m[t,i].tolist() for k,m in q.items()} for t,name in enumerate(labels)}
    levels=[]
    for level in (1,2,3):
        if not (distinct==level).any():
            continue
        ranking=[int(i) for i in order(values,distinct) if distinct[i]<=level]
        winner=ranking[0]
        loss=values["excess"].max(axis=0)
        result=dict(max_numbers=level,candidates=len(ranking),distinct_level=int((distinct==level).sum()),
                    apparent_passes=int(((distinct<=level)&(loss<=TOL)).sum()),
                    choice=detail(winner),training=row(values,winner,groups))
        heldout=[]
        tests=[]
        for f in range(totals.shape[1]):
            validation=totals[:,f]
            train=evaluate(join(full-validation,options))
            k=choose(train,distinct,level)
            heldout.append(join(validation,options[k:k+1]))
            tests.append(detail(k))
        result.update(by_fold=tests,out_of_fold=row(evaluate(np.sum(heldout,axis=0)),0,groups))
        if len(groups)>1:
            transfer={}
            for j,g in enumerate(groups):
                train=evaluate(join(np.delete(full,j,axis=0),options))
                k=choose(train,distinct,level)
                score=evaluate(join(full[j:j+1],options[k:k+1]))
                transfer[g]=dict(choice=detail(k),score=row(score,0,[g])[g])
            result.update(transfer=transfer)
        result["alternatives"]=[dict(**detail(i),worst=float(loss[i])) for i in ranking[:10]]
        levels.append(result)
    return levels


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    plan,env,panel=read(o.tag)
    settings={tuple((k,str(v))for k,v in d['settings'].items() if k not in ('nets','checksums'))
              for d in env.values()}
    if len(settings)!=1:
        raise ValueError("探索条件が違う")
    totals=samples(panel,len(plan))
    levels=report(plan,env,totals)
    for row in levels:
        worst=lambda k:round(max(v["excess"]for v in row[k].values())*100,2)
        print(row["max_numbers"],row["candidates"],row["apparent_passes"],row["choice"]["arms"],
              worst("training"),worst("out_of_fold"),
              [round(v["score"]["excess"]*100,2) for v in row.get("transfer",{}).values()])
    if o.report:
        store("paths-"+o.tag,dict(source=o.tag,files=files(STORE/o.tag),settings=env,
               rules=plan,assessment=levels,units="fraction",games=sum(map(len,panel.values()))))


if __name__=="__main__":
    main()
