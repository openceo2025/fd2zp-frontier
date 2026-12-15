"""同じ4種類の方策の間で、相手を意識したときの先手得点率を別に測る。

実験で指定されたAIを一局の前に互いに見せずに選ぶ架空のゲーム。
フロンティア本体の最善手同士の値ではない。盤面を見て交代する戦略も含めない。
"""
import argparse
from itertools import combinations
import math

import numpy as np

NAMES=("A50","B52","A36","B36")
TAGS=("trial64","trial3","trial256")


def security(matrix):
    """min_j (p A)_j を最大化。解が端や辺上にあっても最適な頂点は存在。"""
    a=np.asarray(matrix,float)
    n,m=a.shape
    if n*m==0 or not np.isfinite(a).all():raise ValueError("invalid table")
    # 支持集合の大きさと同数の一次独立な相手の制約が等号。
    # 縮退・同点なら最初に検出した、最も少数のAIを混ぜる頂点を使う。
    best=None
    for size in range(1,min(n,m)+1):
        for own in combinations(range(n),size):
            for opp in combinations(range(m),size):
                v=np.ones((size+1,size+1))
                v[:-1,:-1]=a[np.ix_(own,opp)].T
                v[:-1,size]=-1
                v[size,size]=0
                b=np.zeros(size+1)
                b[size]=1
                try:x=np.linalg.solve(v,b)
                except np.linalg.LinAlgError:continue
                if not np.isfinite(x).all() or x[:-1].min()<-1e-10:continue
                p=np.zeros(n)
                p[list(own)]=np.maximum(0,x[:-1])
                p/=p.sum()
                score=float((p@a).min())
                if abs(score-x[-1])>1e-9:continue
                if best is None or score>best[0]+1e-10:best=(score,p)
    if best is None:raise ValueError("no vertex")
    return best


def solve(matrix):
    a=np.asarray(matrix,float)
    lower,p=security(a)
    v,q=security(1-a.T)
    upper=1-v
    if abs(lower-upper)>1e-8 or abs(p@a@q-upper)>1e-8:raise ValueError("primal / dual mismatch")
    return dict(value=float(p@a@q),first=p.tolist(),second=q.tolist(),
                best_fixed=float(a.min(1).max()),second_fixed=float(a.max(0).min()))


def splits(data):
    """対局の完了順による選択を避け、割付順で前半と後半を分ける。"""
    result={}
    for part in (0,1):
        x={}
        for key,v in data.items():
            if len(v)%2:raise ValueError("odd number")
            x[key]=np.split(v,2)[part]
        result[part]=x
    return result


def table(data,cut=.5):
    n=int(math.sqrt(len(data)))
    if n*n!=len(data):raise ValueError("incomplete table")
    return np.array([[np.nan_to_num(data[i,j],nan=cut).mean() for j in range(n)] for i in range(n)])


def uniform(data,omit=None):
    groups=[np.nan_to_num(a,nan=.5) for (i,j),a in data.items() if omit!=tuple(sorted((i,j)))]
    return float(np.concatenate(groups).mean())


def bounds(data):
    rows=np.array([[len(data[i,j])for j in range(4)]for i in range(4)])
    tested=[]
    halves=splits(data)
    for test in (0,1):
        sol=solve(table(halves[1-test]))
        p,q=map(np.array,(sol["first"],sol["second"]))
        # 左辺は先手の方針を固定した最悪相手、右辺は後手の方針を固定した最悪相手。
        # 選択と検査の資料を交換してもよいよう、全144列・行について和で抑える。
        lo=p@table(halves[test],0)
        hi=table(halves[test],1)@q
        a=math.log(144/.05)/2
        ps=np.sqrt(a*((p**2)@(2.0/rows)))
        qs=np.sqrt(a*((2.0/rows)@(q**2)))
        tested.append(dict(used_for_test=test,chosen=sol,raw=[float(lo.min()),float(hi.max())],
            interval=[max(0.,float((lo-ps).min())),min(1.,float((hi+qs).max()))]))
    left=max(s["interval"][0] for s in tested)
    right=min(s["interval"][1] for s in tested)
    return dict(folds=tested,intersection=[left,right] if left<=right else None)


def report(data):
    m=table(data)
    if m.shape!=(4,4):raise ValueError("four strategies")
    se=np.diag(m)
    not_same=m[~np.eye(4,dtype=bool)]
    ok=solve(m)
    lo=solve(table(data,0))["value"]
    hi=solve(table(data,1))["value"]
    if not lo-1e-8<=ok["value"]<=hi+1e-8:raise ValueError("cut score")
    return dict(games=sum(map(len,data.values())),cuts=sum(int(np.isnan(v).sum()) for v in data.values()),
       matrix=m.tolist(),n=[[len(data[i,j])for j in range(4)]for i in range(4)],
       groups=uniform(data),cells=float(m.mean()),self_mean=float(se.mean()),different=float(not_same.mean()),
       without_group={f"{i}-{j}":uniform(data,(i,j))for i in range(4)for j in range(i,4)},
       without_player={NAMES[k]:solve(np.delete(np.delete(m,k,0),k,1))["value"] for k in range(4)},
       **ok,cut_extremes=[lo,hi],honest=bounds(data))


def full(tag):
    from .arena import read,STORE
    from .cup import blocks,RUNS,ALL
    from .play import COLS
    from .evidence import files
    col={k:i for i,k in enumerate(COLS)}
    expected=dict(blocks(tag))
    names=files(STORE/tag)
    if set(names)!=set(expected):raise ValueError("not a complete round")
    modes=[{}for _ in range(3)]
    rules=None
    for path,(n,seed) in expected.items():
        i,j=map(int,path[:3].split("-"))
        cfg,x,_=read(STORE/tag/path)
        if rules is None:rules=cfg["rules"]
        if (cfg["rules"]!=rules or len(rules)!=1 or int(cfg["sims"])!=RUNS[tag][3] or cfg["seed"]!=seed or
                cfg["n"]!=n or len(x)!=3*n or list(cfg["nets"])!=[ALL[k] for k in sorted({i,j})]):
            raise ValueError("unexpected condition "+path)
        x=x[x[:,col["uid"]].argsort()]
        for key,values in (("uid",np.arange(len(x))+1),("start",np.arange(len(x))%3),("a_first",np.arange(len(x))//3%2)):
            if not np.array_equal(x[:,col[key]],values):raise ValueError((path,key))
        y=x[:,col["result"]].astype(float)
        if not np.isin(y,[-1,0,1]).all():raise ValueError("result")
        y=(1+y)/2
        y[x[:,col["reason"]]==9]=np.nan
        for m,data in enumerate(modes):
            ordered=y[m::3]
            if i==j:data[i,j]=ordered
            else:
                data[i,j]=ordered[1::2] # a_first = 1
                data[j,i]=ordered[0::2]
    result=[report(data)for data in modes]
    spread={key:float(np.ptp([r[key] for r in result]))for key in ("groups","cells","self_mean","different","value")}
    print(tag,"groups, equal cells, self, different, security, 95% outer")
    for r in result:
        print(*[round(r[key]*100,2)for key in spread],np.round(np.asarray(r["honest"]["intersection"])*100,1))
    print("range",np.round(np.array(list(spread.values()))*100,2))
    return dict(tag=tag,players=NAMES,models=ALL,rules=rules,files=names,results=result,spread=spread)


def selftest():
    rng=np.random.default_rng(817324)
    for a,y in ((np.eye(4),.25),(np.zeros((4,4)),0),(np.array([[1.,0],[0,1],[1,0]]),.5),
                ([[1.,0],[0,.5]],1/3),([[.1,.2],[.2,.3]],.2),([[1]],1)):
        assert abs(solve(a)["value"]-y)<1e-8
    for _ in range(45):
        a=rng.uniform(size=(4,4))
        y=solve(a)["value"]
        assert abs(y+solve(1-a.T)["value"]-1)<1e-8
        assert abs(y-solve(a[:,::-1])["value"])<1e-8
    cases={(i,j):np.full(800 if i==j else 400,1. if i==j else 0.)for i in range(4)for j in range(4)}
    cases[1,2][0]=np.nan
    r=report(cases)
    assert r["games"]==8000 and r["cuts"]==1 and .4<r["groups"]<.401
    assert r["cut_extremes"][0]<=.25+1e-8<=r["cut_extremes"][1]+1e-8
    a,b=r["honest"]["intersection"]
    assert a<.25<b
    print("solver OK")


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",nargs="?",choices=TAGS)
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    if not args.tag:selftest()
    else:
        out=full(args.tag)
        if args.report:
            from .evidence import store
            store("portfolio-"+args.tag,out)
