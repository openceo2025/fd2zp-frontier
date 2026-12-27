"""選抜後の補助検査。王手応答が起こり得ない開始と、相手を知る価値を調べる。"""
import argparse
from collections import defaultdict
import json

import numpy as np

from . import service_plan as p
from .balance import Z
from .service_results import FINALS, verified, score

SCREEN=("scan3","scan16","semi48")
TO=0xC002


def interval(terms):
    """割付を固定。各項は同じ抽出単位ごとに計算済みの得点差下限・上限。"""
    point=np.zeros(2)
    var=np.zeros(2)
    total=0
    mass=0.
    for weight,bounds in terms:
        if (len(bounds)<2 or bounds.shape[1:]!=(2,) or not np.isfinite(bounds).all()
                or np.any(bounds[:,0]>bounds[:,1]+1e-10) or not weight>0):
            raise ValueError("比較単位")
        point+=weight*bounds.mean(axis=0)
        var+=(weight**2)*bounds.var(axis=0,ddof=1)/len(bounds)
        mass+=weight
        total+=len(bounds)
    if not np.isclose(mass,1.):raise ValueError("比較の重み")
    return dict(units=total,mid=float(point.mean()),low=float(point[0]),high=float(point[1]),
                lo=float(point[0]-Z*np.sqrt(var[0])),hi=float(point[1]+Z*np.sqrt(var[1])))


def seats(rows,fold=None):
    # grouped data は UID 順。モデルが同じ自己対局の A と B にも同じ方針を使う。
    slots={}
    for group,x in sorted(rows.items()):
        a,b=map(int,group.split("-"))
        for left in (0,1):
            key=(group,left,a if left else b,b if left else a)
            cells=[]
            for start in range(3):
                part=x[(x[:,2]==left)&(x[:,1]==start)]
                if fold is not None:
                    if len(part)%2:raise ValueError("席の分割")
                    part=part[fold::2]
                cells.append(np.array(score(part)).T)
            slots[key]=np.stack(cells)
    if len({v.shape for v in slots.values()})!=1:raise ValueError("組・席の標本数")
    return slots


def choices(fit,level):
    if level==0:return {k:np.full(3,1/3) for k in fit}
    # 全体、自分だけ、自分と相手。打切りは中点。同じ得点の開始は均等。
    counts=defaultdict(lambda:np.zeros(3))
    for key,samples in fit.items():
        counts[key[2:level+1]]+=samples.sum(axis=(1,2))
    out={}
    for key in fit:
        v=counts[key[2:level+1]]
        keep=v==v.max()
        out[key]=keep/keep.sum()
    return out


def decision_value(fit,test):
    if set(fit)!=set(test):raise ValueError("AIの組")
    policies={k:choices(fit,i) for i,k in enumerate(("random","global","self","match"))}
    def delta(k,other=None):
        terms=[]
        for slot,y in test.items():
            w=policies[k][slot].copy()
            if other:w-=policies[other][slot]
            # 各開始1/3ずつなので、選んだ開始の確率を1/3で割る。負の係数だけ上下を反転。
            weight=1/(3*len(test))
            for vec,coef in zip(y,w):
                terms.append((weight,3*coef*(vec if coef>=0 else vec[:,::-1])))
        return interval(terms)
    result={k:delta(k) for k in policies}
    for k,base in (("global","random"),("self","random"),("match","random"),("match","self"),("self","global")):
        result[k+"_vs_"+base]=delta(k,base)
    result["by_start"]={k:np.mean(list(v.values()),axis=0).tolist() for k,v in policies.items()}
    # 同じ先手モデルが同じ情報で選んだ開始を記録。
    result["match_weights"]={f"{i}-{j}":w.tolist() for (_,_,i,j),w in policies["match"].items()}
    result["self_weights"]={str(i):w.tolist() for (_,_,i,_),w in policies["self"].items()}
    result["test_games"]=sum(a.size//2 for a in test.values())
    return result


def opening(rows,other=None):
    return decision_value(seats(rows,0),seats(rows,1)) if other is None else decision_value(seats(rows),seats(other))


def matched(a,b):
    """宣言を含めた棋譜の一致。変更が起きなければ終局まで比較。"""
    if np.array_equal(a,b):return (1,1,1)
    def through(line,k):
        at=np.flatnonzero(line>=TO)
        return line[:at[k]+1] if len(at)>k else line
    return (int(np.array_equal(through(a,0),through(b,0))),int(np.array_equal(through(a,1),through(b,1))),0)


def paired(name,report):
    stage=p.BY_NAME[name]
    opts=list(report["rules"])
    pairs=[]
    for i,k in enumerate(opts):
        if not k.endswith("-ordinary"):continue
        j=opts.index(k.removesuffix("-ordinary")+"-check")
        if report["rules"][opts[j]]!=dict(report["rules"][k],check_reply=True):
            raise ValueError("王手応答以外にも条件差")
        pairs.append((i,j))
    if len(pairs)*2!=len(opts):raise ValueError("検査の対")
    by=defaultdict(list)
    for file,(group,n,seed) in stage.blocks():
        path=p.GAMES/stage.tag/file
        if p.sha(path)!=report["blocks"][file]["sha256"]:raise ValueError(file)
        with np.load(path,allow_pickle=False) as f:
            x,off,moves=f["x"],f["offsets"],f["moves"]
            cfg=json.loads(str(f["cfg"]))
            if list(cfg["rules"])!=opts or cfg["seed"]!=seed:raise ValueError(file)
        order=np.argsort(x[:,25]).reshape(3*n,len(opts))
        for group_indices in order:
            a=x[group_indices]
            start=int(a[0,1])
            seat=int(a[0,2])
            if (not np.array_equal(a[:,0],np.arange(len(opts))) or not (a[:,1]==start).all() or
                    not (a[:,2]==seat).all()):
                raise ValueError("開始・席の対応")
            low,high=score(a)
            info=[]
            for i,j in pairs:
                def line(q):
                    at=group_indices[q]
                    return moves[off[at]:off[at+1]]
                known=a[i,4]!=9 and a[j,4]!=9
                info.append((*matched(line(i),line(j)),int(known),int(known and a[i,3]!=a[j,3]),
                             low[j]-high[i],high[j]-low[i]))
            # 数値条件は同じ乱数の繰返し。対局番号単位に集めてから平均のばらつきを計算。
            by[group,seat,start].append(np.mean(info,axis=0))
    answer={}
    for m in range(3):
        v=[np.array(by[g,seat,m]) for g in stage.groups for seat in (0,1)]
        if {len(a) for a in v}!={stage.n//2}:raise ValueError("抽出単位数")
        stats=interval((1/len(v),a[:,5:]) for a in v)
        first,second,whole,known,diff=np.vstack(v).mean(axis=0)[:5]
        answer[str(m)]=dict(seeds=stats["units"],pairs=stats["units"]*len(pairs),
               same_through_first=float(first),same_through_second=float(second),same_complete=float(whole),
               different_result_when_finished=float(diff/known) if known else None,both_finished=float(known),
               score_delta=stats)
    return answer


def historical():
    from .contrast import read
    from .precision import validate
    source=p.REPORT/"prior-48000.json"
    ref=p.read(source)
    groups={}
    for tag,n in (("trial3",400),("trial64",800),("trial256",400)):
        pool,env,rows=read(tag)
        validate(env,rows,1,n)
        files={f.name:p.sha(f) for f in sorted((p.GAMES/tag).glob("*.npz"))}
        if list(pool)!=["reply15f4"] or files!=ref[tag]["blocks"]:raise ValueError("旧対局の不一致")
        groups[tag]=rows
    values={tag:opening(rows) for tag,rows in groups.items()}
    values["transfer"]=opening(groups["trial64"],groups["trial256"])
    return {source.name:p.sha(source)},values


def main(name):
    if name=="historical":
        inputs,result=historical()
    else:
        tasks=("final64","final256") if name=="transfer" else (name,)
        datasets=[verified(k) for k in tasks]
        inputs={k+".json":p.sha(p.REPORT/(k+".json")) for k in tasks}
        result=paired(name,datasets[0][0]) if name in SCREEN else opening(*(d[1] for d in datasets))
    dest=p.REPORT/("controls-"+name+".json")
    p.write(dest,dict(inputs=inputs,result=result),freeze=True)
    print(dest.name)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("stages",nargs="+",choices=(*SCREEN,*FINALS,"transfer","historical"))
    for key in cli.parse_args().stages:main(key)
