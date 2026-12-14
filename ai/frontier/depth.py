"""同じAI、同じ席、同じ開始と乱数。読む回数、固定後の担当、変更時の相談を切り分ける。"""
import argparse
import numpy as np

from .balance import moments,gates
from .contrast import read, STORE
from .evidence import rates,store,files
from .measure import C

TREATMENTS=("core","end","all")


def before_fixed(row,line):
    """開始時から固定、または最後の宣言で固定になる版を対象とする。"""
    if row[C["seen"]]:
        i=np.flatnonzero(line>=0xc002)
        if len(i)!=row[C["phases"]]-1:
            raise ValueError("棋譜と変更回数が一致しません")
        return line[:i[-1]+1].tobytes() if len(i) else b""
    if row[C["phases"]]==3:
        raise ValueError("二度目の宣言と固定の対応が不明です")
    return line.tobytes()


def situations(tag):
    heads={}
    for p in sorted((STORE/tag).glob("*.npz")):
        group="-".join(p.stem.split("-")[:2])
        values=heads.setdefault(group,[])
        with np.load(p,allow_pickle=False) as f:
            x=f["x"]
            off,moves=f["offsets"],f["moves"]
            for i in np.argsort(x[:,C["uid"]]):
                values.append(before_fixed(x[i],moves[off[i]:off[i+1]]))
    return {k:np.array(v,dtype=object) for k,v in heads.items()}


def delta(control,effect,matching):
    """得点は常に先手から見た差。両条件の第1〜第3列と対局番号は同じでなければならない。"""
    if len(control)!=len(effect) or len(control)!=len(matching) or not np.array_equal(
        control[:,[0,1,2,25]],effect[:,[0,1,2,25]]):
        raise ValueError("対戦割りが異なります")
    ok=(control[:,4]!=9)&(effect[:,4]!=9)
    fixed=matching & (control[:,26]==1) & (effect[:,26]==1)
    inc=(effect[:,3].astype(float)-control[:,3])/2
    return dict(n=len(inc),cut=int(sum(~ok)),match=int(sum(matching)),same_fixed=int(sum(fixed)),
        gain=moments(inc[ok]),higher=int(sum(ok & (inc>0))),lower=int(sum(ok & (inc<0))),
        common_gain=moments(inc[ok & fixed]),
        by_start=[moments(inc[ok & (control[:,1]==m)]) for m in range(3)])


def normalized_settings(cfg,effort):
    """終局まで統合AIの条件ではjudgeの欄は保存されるが、一度も呼び出されない。"""
    if cfg["pro"]:
        pair=(cfg["pro"],cfg["judge"])
        if effort and effort!=pair:
            raise ValueError("固定後の読みか判定の条件が異なります")
        effort=pair
    return {k:v for k,v in cfg.items() if k not in ("sims","pro","judge","consult")},effort


def inspect(prefix,counts,n,groups):
    info={}
    rows={}
    conditions={}
    reference=None
    effort=None
    for sims in counts:
        for kind in TREATMENTS:
            tag=f"{prefix}-{sims}-{kind}"
            plan,env,x=read(tag)
            if any(min(0,r["limit1"],r["limit2"])<0 for r in plan.values()):
                raise ValueError("宣言なしに権利が切れる版は対象外")
            constant={}
            if set(env)!=set(groups):
                raise ValueError("AIの組が一致しません")
            for g in env:
                cfg=env[g]["settings"]
                if (not cfg.get("paired_variants") or cfg["sims"]!=sims or
                    bool(cfg["pro"])!=(kind!="core") or cfg["consult"]!=3*(kind=="all") or
                    sum(b[1] for b in env[g]["blocks"])!=n):
                    raise ValueError("未完または条件が異なります")
                stable,effort=normalized_settings(cfg,effort)
                constant[g]=dict(env[g],settings=stable)
            spec=plan,list(plan),constant
            if reference and spec!=reference:
                raise ValueError("方針以外の条件が異なります")
            reference=spec
            info[sims,kind]=x,env,situations(tag)
            conditions[tag]=dict(environment=env,files=files(STORE/tag))
    for idx,k in enumerate(reference[0]):
        rows[k]={}
        for group in groups:
            arm={}
            vals={}
            heads={}
            for key,(x,env,h) in info.items():
                z=x[group]
                sel=z[:,0]==idx
                vals[key]=z[sel]
                heads[key]=h[group][sel]
                if len(vals[key])!=n*3:
                    raise ValueError("対局が不足しています")
                arm["-".join(map(str,key))]=rates(gates(vals[key],C))
            contrasts={}
            def compare(label,a,b):
                contrasts[label]=delta(vals[a],vals[b],heads[a]==heads[b])
            for i in counts:
                compare(f"fixed-{i}",(i,"core"),(i,"end"))
                compare(f"consult-{i}",(i,"end"),(i,"all"))
            for treatment in TREATMENTS:
                compare(f"reads-{treatment}",(counts[0],treatment),(counts[1],treatment))
            rows[k][group]=dict(scores=arm,contrasts=contrasts)
    return dict(variants=reference[0],sources=conditions,observed=rows)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--prefix",default="depth")
    p.add_argument("--counts",nargs=2,type=int,default=[3,16])
    p.add_argument("--n",type=int,default=240)
    p.add_argument("--groups",default="0-0,1-1")
    p.add_argument("--report",action="store_true")
    a=p.parse_args()
    data=inspect(a.prefix,a.counts,a.n,a.groups.split(","))
    print("3種の開始得点率。順に統合AIのみ、固定後交代、宣言時の相談も追加")
    def pp(x):
        return "/".join(f"{v*100:.1f}" for v in x)
    for key,rows in data["observed"].items():
        for g,t in rows.items():
            print(key,g,*[pp(r["first"]) for r in t["scores"].values()])
            for i in a.counts:
                z=t["contrasts"][f"fixed-{i}"]
                print("  読み",i,"同一進行",z["match"],"/",z["n"],"同一の固定局面",z["same_fixed"],
                      "先手の得点変化",z["common_gain"]["value"])
    if a.report:
        store(a.prefix,data)


if __name__=="__main__":
    main()
