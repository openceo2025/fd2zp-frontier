"""固定した試験の追加検査。公式の割付・順位・集計・生棋譜に上書きしない。
FRONTIER_REPLY=1 python -m frontier.service_results final64 [single special policy ...]
"""
import argparse
from itertools import product
import numpy as np

from . import service_plan as plan
from .cup import assignments
from .precision import ends, contrast

FINALS=("final3","final64","final256")
REPORTS=FINALS+("single","special","policy")


def verified(name):
    """試験と区間の照合後に、組ごとに種の順に並べ直した40列を返す。"""
    stage=plan.BY_NAME[name]
    info=plan.read(plan.REPORT/(name+".json"))
    if info["stage"]!=name or info["games"]!=stage.games or stage.progress()!=(stage.games,0) or \
            info["protocol"]!=plan.sha(plan.REPORT/"protocol.json") or set(info["blocks"])!=set(dict(stage.blocks())):
        raise ValueError("未検算の試験 "+name)
    if stage.pool=="one":
        frozen=plan.read(plan.REPORT/"select-one.json")["rules"]
        if frozen!=plan.read(stage.choice) or (stage.k==1 and frozen!=info["rules"]):
            raise ValueError("一案の固定と違います")
    rows={g:[] for g in stage.groups}
    for f,(g,n,seed) in stage.blocks():
        src=plan.GAMES/stage.tag/f
        check=info["blocks"][f]
        if check["seed"]!=seed or plan.sha(src)!=check["sha256"]:
            raise ValueError("棋譜の変更 "+str(src))
        with np.load(src,allow_pickle=False) as d:
            x=d["x"]
            if name=="special":
                # 学習済みの専門モデルは、その人の担当種目の推論でのみ使われる。
                r=d["routing"]
                for side,domain in enumerate(map(int,g.split("-"))):
                    for mode in range(3):
                        if r[side,mode,int(mode!=domain)]!=0 or r[side,mode,int(mode==domain)]<=0:
                            raise ValueError("専門モデルの配分 "+f)
        assignments(x,n,stage.k)
        rows[g].append(x[np.argsort(x[:,25])])
    return info,{g:np.vstack(x) for g,x in rows.items()}


def score(x,side=1):
    v=(1+x[:,3].astype(float)*side)/2
    cut=x[:,4]==9
    return np.where(cut,0.,v), np.where(cut,1.,v)


def bound(terms):
    v=ends(terms)
    return dict(n=v["n"],mid=(v["worst"]+v["best"])/2,
                low=v["worst"],high=v["best"],lo=v["lo"],hi=v["hi"])


def stratified(x,side=1,arms=None):
    values=score(x,side)
    if arms is None:arms=list(product(range(3),(0,1)))
    def cell(m,a):
        z=(x[:,1]==m)&(x[:,2]==a)
        return (1/len(arms),values[0][z],values[1][z])
    return bound([cell(m,a) for m,a in arms])


def expertise(x,roles=None):
    """先後の合計の人別成績と、先手だけの得点を取り違えない。"""
    side=np.where(x[:,2]>0,1.,-1.)
    result=stratified(x,side)
    d=dict(cuts=int((x[:,4]==9).sum()),left=result,
           by_start=[stratified(x,side,[(k,0),(k,1)]) for k in range(3)])
    if roles:
        a,b=roles
        own=[(a,1),(b,0)]
        d.update(first_equal=stratified(x),first_own=stratified(x,arms=own),
                 left_own=stratified(x,side,own),
                 point=bool(result["low"]>=.45-1e-12 and result["high"]<=.55+1e-12),
                 interval=bool(result["lo"]>.45 and result["hi"]<.55))
    else:
        d["stronger_each"]=all(r["lo"]>.5 for r in d["by_start"])
    return d


def choose_opening(rows):
    """相手・先手モデル別で開始を選べる上乗せを、別の対局で確認。"""
    held=[]
    for g,x in rows.items():
        for a in (0,1):
            cells=[x[(x[:,1]==i)&(x[:,2]==a)] for i in range(3)]
            n=len(cells[0])
            if n<4 or n%2 or any(len(c)!=n for c in cells):
                raise ValueError("開始の分割")
            samples=np.stack([score(c) for c in cells],axis=0)
            for test in (0,1):
                fit=samples[:,:,1-test::2].mean(axis=(1,2))
                y=samples[:,:,test::2].mean(axis=2)
                weight=(fit==fit.max()).astype(float)
                weight/=weight.sum()
                delta=weight-1/3
                lo,hi=y.T
                held.append(dict(group=g,left_first=a,fold=test,weights=weight.tolist(),
                    uniform=float(y.mean()),chosen=float(weight@y.mean(axis=1)),
                    low=float(delta@np.where(delta>=0,lo,hi)),high=float(delta@np.where(delta>=0,hi,lo))))
    val=lambda key:float(np.mean([item[key] for item in held]))
    return dict(cells=len(held),chosen=val("chosen"),uniform=val("uniform"),
                difference=val("chosen")-val("uniform"),low=val("low"),high=val("high"),folds=held)


def q(v):
    return np.quantile(v,[.1,.25,.5,.75,.9]).tolist() if len(v) else None


def mean(v):
    return float(np.mean(v,dtype=float)) if len(v) else None


def judge(x):
    x=x[x[:,4]!=9]
    seen=x[x[:,26]==1]
    if not np.array_equal(x[:,26]==1,x[:,7]==3):
        raise ValueError("確定局面の時点を確認できません")
    if not np.array_equal(x[x[:,26]==0,27],x[x[:,26]==0,3]):
        raise ValueError("途中決着の結果が一致しません")
    def cal(v):
        pred=(1+v[:,27].astype(float))/2
        score=(1+v[:,3].astype(float))/2
        return dict(n=len(v),predicted=mean(pred),played=mean(score),
                    bias=mean(pred-score),squared=mean((pred-score)**2))
    def bold(v):
        good=v[abs(v[:,27])>.8]
        sign=good[:,3]*np.sign(good[:,27])
        return dict(positions=len(v),high=len(good),rate=mean(abs(v[:,27])>.8),
                    won=int(sum(sign>0)),lost=int(sum(sign<0)),drew=int(sum(sign==0)),
                    end_plies=q(good[:,11]),remaining20=int((good[:,11]>=20).sum()))
    return dict(all_starts=[cal(x[x[:,1]==i]) for i in range(3)],seen=cal(seen),
                seen_by_end=[cal(seen[seen[:,5]==i]) for i in range(3)],
                confidence=bold(seen),confidence_by_end=[bold(seen[seen[:,5]==i]) for i in range(3)])


def gates(info):
    choice,=info["choices"].values()
    p=choice["precision"]
    gap_low=max(0.,max(max(z["worst"],-z["best"]) for z in p["diff"]))
    gap_hi=max(max(z["best"],-z["worst"]) for z in p["diff"])
    return dict(first=[(z["worst"]+z["best"])/2 for z in p["first"]],
                final_low=[z["worst"] for z in p["final"]],
                gap_range=[gap_low,gap_hi],
                limits=p["check"],opening8=choice.get("opening8"))


def end_summary(rows):
    x=np.vstack(list(rows.values()))
    x=x[x[:,4]!=9]
    def compute(z):
        used=(z[:,28]!=0)
        last=z[used]
        data=last[np.arange(len(last)),8+last[:,7].astype(int)]
        cnt=(last[:,3]*last[:,28]+1)/2
        return dict(n=len(z),mean_plies=mean(z[:,8]),plies=q(z[:,8]),short30=mean(z[:,8]<=30),over140=mean(z[:,8]>140),
            first_change=q(last[:,9]),after_last=q(data),abrupt=mean(data<=6),changed=len(last),
            times=[int((z[:,7]==k).sum()) for k in (1,2,3)],declarer_score=mean(cnt),
            final=[int((z[:,5]==k).sum()) for k in range(3)],draw=int((z[:,3]==0).sum()))
    return dict(total=compute(x),by_start=[compute(x[x[:,1]==k]) for k in range(3)])


def policy(rows):
    """各行で対応した乱数で先後を折り返してから推定。対角は同一方針なので常に50%。"""
    policies=plan.POLICIES
    n=len(policies)
    pairs=list(product(policies,repeat=2))
    strata=[]
    cells=[]
    for g,x in rows.items():
        if len(x)%(n*n):raise ValueError("方針の組")
        t=x.reshape(-1,n*n,40)
        if not (t[:,:,0]==np.arange(n*n)).all() or not (t[:,:,1:3]==t[:,:1,1:3]).all():
            raise ValueError("方針の対応")
        for i,(a,b) in enumerate(pairs):
            v=t[:,i]
            for person,code in [(1,a),(-1,b)]:
                for col,local in ((28,9),(31,10)):
                    fired=v[:,col]==person
                    if (code==4 and fired.any()) or (code==3 and np.any(fired&(v[:,local]<31))):
                        raise ValueError("方針と実際の宣言が違います")
        lo,hi=[v.reshape(len(t),n,n) for v in score(x)]
        swap=lambda y:np.swapaxes(y,1,2)
        lower=.5*(1+lo-swap(hi))
        upper=.5*(1+hi-swap(lo))
        for k in range(n):lower[:,k,k]=upper[:,k,k]=.5
        cells.append(t)
        for mode,seat in product(range(3),(0,1)):
            keep=(t[:,0,1]==mode)&(t[:,0,2]==seat)
            strata.append((mode,lower[keep],upper[keep]))
    def matrix(data):
        return [[bound([(1/len(data),l[:,i,j],h[:,i,j]) for _,l,h in data])
                     for j in range(n)] for i in range(n)]
    all_rows=np.concatenate(cells)
    def frequency(i):
        # 自由な相手との対局。方針側の先後を取り替える。対角は同じ一局で両者を観察。
        first=all_rows[:,i*n]
        second=all_rows[:,i]
        rates=[]
        for col in (28,31):
            rates.append(float(((first[:,col]==1).sum()+(second[:,col]==-1).sum())/(2*len(first))))
        return dict(first_use=rates[0],second_use=rates[1],unused=1-sum(rates))
    m=matrix(strata)
    return dict(ids=list(policies),effective_seeds=len(all_rows),cuts=int((all_rows[:,:,4]==9).sum()),payoff=m,
                by_start=[matrix([z for z in strata if z[0]==mode]) for mode in range(3)],
                vs_free=[frequency(i) for i in range(n)])


def robustness(rows):
    leave={}
    for i in range(4):
        left={g:v for g,v in rows.items() if str(i) not in g.split('-')}
        p=contrast(left)
        leave[i]=gates({"choices":{"holdout":{"precision":p}}})
    own={g:v for g,v in rows.items() if g[0]==g[-1]}
    return dict(leave_one=leave,identity_opening=choose_opening(rows),self_opening=choose_opening(own),
        by_self={g:[stratified(x,arms=[(k,0),(k,1)]) for k in range(3)] for g,x in own.items()},
        judge=judge(np.vstack(list(rows.values()))),length=end_summary(rows))


def historical():
    from .contrast import read
    from .precision import validate
    data={}
    for tag,n in (("trial3",400),("trial64",800),("trial256",400)):
        pool,env,rows=read(tag)
        validate(env,rows,1,n)
        if list(pool)!=["reply15f4"] or set(rows)!=set(plan.TABLE):
            raise ValueError("旧確認戦の割付")
        checks={f.name:plan.sha(f) for f in sorted((plan.GAMES/tag).glob("*.npz"))}
        data[tag]=dict(n=sum(map(len,rows.values())),blocks=checks,**robustness(rows))
    return data


def analyze(name):
    info,rows=verified(name)
    if name in FINALS:
        result=dict(main=gates(info),**robustness(rows))
    elif name=="single":
        result=expertise(rows["0-1"])
    elif name=="special":
        result={g:expertise(x,tuple(int(k) for k in g.split("-"))) for g,x in rows.items()}
    elif name=="policy":
        result=policy(rows)
    else:
        raise ValueError(name)
    return dict(stage=name,source=plan.sha(plan.REPORT/(name+".json")),result=result)


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("stages",choices=REPORTS+("historical",),nargs="+")
    args=ap.parse_args()
    for name in args.stages:
        if name=="historical":
            plan.write(plan.REPORT/"prior-48000.json",historical())
            print("historical 48000 games, not included in new study")
            continue
        doc=analyze(name)
        plan.write(plan.REPORT/("assess-"+name+".json"),doc)
        print("checked",name,doc["source"][:12])


if __name__=="__main__":
    main()
