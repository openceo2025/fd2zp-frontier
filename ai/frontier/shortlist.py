"""同じ開始で実質同じ条件の乱数を重複して数えず、次に測る16案を指名する。"""
import argparse
from collections import defaultdict
import json
import math

import numpy as np

from .arena import STORE,V13,sha
from .balance import FIRST_MIN,FIRST_MAX,FINAL_MIN,GAP
from .contrast import read
from .core import ROOT,rules
from .design import plan
from .equivalent import effective
from .evidence import store,files
from .precision import validate
from .train import low_priority


TRIALS=("openhand","crossing","deuce","plain")
MODELS=("lab/school-a/s050","lab/school-b/s052")
NEXT=("lab/academy-a/s036","lab/academy-b/s036")
CONTROL=("v13","wave","k3h3","k1h3")


def signature(k,r):
    if k=="v13":
        if not np.array_equal(rules(**r),rules(**V13)):raise ValueError("v1.3が違います")
        return (("v13",),)*3
    return tuple(effective(r,m) for m in range(3))


def collect_trial(tag,n,models,sims,seen):
    opts,env,data=read(tag)
    validate(env,data,len(opts),n)
    groups=[f"{i}-{i}" for i in range(len(models))]
    if set(groups)!=set(env):raise ValueError("未完か対戦割りの不一致")
    for k,model in zip(groups,models,strict=True):
        settings=env[k]["settings"]
        required=dict(sims=sims,noise_plies=16,noise=1.,consult=3,nets=[model],
                      pro=[4000,7,3],judge=[12000,8,8],focus=[[0,0,0],[0,0,0]],
                      features="cycle-2",paired_variants=True)
        if any(settings.get(j)!=v for j,v in required.items()) or settings.get("full_reads"):
            raise ValueError("設定が違います")
        if settings["checksums"]!=[sha(ROOT/f"models/{model}.pt")]:
            raise ValueError("重みが違います")
        for seed,count in env[k]["blocks"]:
            salt=seed%0x1234567
            if salt in seen:raise ValueError("試験間で乱数列が重複するおそれ")
            seen.add(salt)
    panel=np.stack([data[g].reshape(n,3,len(opts),-1) for g in groups])
    return opts,env,panel


def observations(x):
    # [系列,乱数,同じ有効設定で同じ開始の案,列]。打切りは得点の両端、決着は未達。
    if x.ndim!=4 or x.shape[-1]<6:raise ValueError("割付ごとの対局列が必要")
    cut=x[:,:,:,4]==9
    p=.5+.5*x[:,:,:,3].astype(float)
    if not np.isin(p[~cut],[0.,.5,1.]).all() or not np.isin(x[:,:,:,5][~cut],[0,1,2]).all():
        raise ValueError("結果欄")
    a=[np.where(cut,0.,p),np.where(cut,1.,p)]
    a.extend(((x[:,:,:,5]==m)&~cut) for m in range(3))
    return np.stack(a,axis=3).mean(2)


def estimate(samples):
    # 独立に割り付けた試験ごとの平均を、実効局数に比例させて合算。
    total=sum(s.shape[1] for s in samples)
    if any(s.shape[1]<2 for s in samples):raise ValueError("標準誤差が測れません")
    avg=sum(s.sum(axis=1) for s in samples)/total
    var=sum(s.var(axis=1,ddof=1)*s.shape[1] for s in samples)/total**2
    return avg,var,total


def risk(mean,var):
    if mean.shape!=(3,5) or var.shape!=mean.shape or np.any(var<0):raise ValueError("3開始が必要")
    low,high=mean[:,:2].T
    left,right=np.sqrt(var[:,:2]).T
    last=mean[:,2:].mean(0)
    last_se=np.sqrt(var[:,2:].sum(0))/3
    center=(high+low)/2
    if np.any(low>high) or np.any(low<0) or np.any(high>1):
        raise ValueError("得点の上下端が不正")
    def gates(z):
        band=max(max(high+z*right-FIRST_MAX),max(FIRST_MIN-low+z*left))
        gap=max(high[j]-low[k]+z*math.hypot(right[j],left[k])-GAP
                for j in range(3) for k in range(3) if j!=k)
        final=FINAL_MIN-min(last-z*last_se)
        return [float(v) for v in (band,gap,final)]
    bounds=gates(0)
    uncer=gates(1)
    return dict(first=center.tolist(),low=low.tolist(),high=high.tolist(),gap=float(np.ptp(center)),
                finals=last.tolist(),violations=bounds,point=max(bounds)<=1e-12,
                guarded=uncer,worst=max(uncer))


def outcome(starts):
    mu,var,n=zip(*(estimate(chunk) for chunk in starts))
    mu=np.stack(mu,axis=1)
    var=np.stack(var,axis=1)
    per=[risk(v,u) for v,u in zip(mu,var,strict=True)]
    pooled=risk(mu.mean(0),var.sum(0)/len(per)**2)
    return dict(allocations=list(n),models=per,pooled=pooled,
                max_risk=max(m["worst"] for m in per),all_pass=all(m["point"] for m in per))


def access_cost(e):
    # リバーシ→チェスの2経路と、3開始での切り返しを別々の分母で確認。
    a=e["starts"]
    missing=[a[2][0],a[1][1]]+[r[1] for r in a]
    never=None if any(not d["n"] for d in missing) else max(d["no_voluntary"] for d in missing)
    return dict(never=never,floor=e["behind"]["floor"],gap=e["behind"]["difference"])


def gather(tags,n,models,sims,seen):
    keys={}
    opts={}
    info={}
    cells=defaultdict(list)
    experienced=defaultdict(list)
    for tag in tags:
        variants,env,panel=collect_trial(tag,n,models,sims,seen)
        path=ROOT/"data/access"/(tag+".json")
        access=json.loads(path.read_text(encoding="utf8"))
        info[tag]=dict(environment=env,hashes=files(STORE/tag),access=sha(path),
                       games=int(panel[...,4].size),cut_by_model_start=(panel[...,4]==9).sum((1,3)).tolist())
        mapped=defaultdict(list)
        for i,(k,r) in enumerate(variants.items()):
            sig=signature(k,r)
            if k in opts and keys.get(sig)!=k:
                raise ValueError("同名異案")
            if sig not in keys:
                keys[sig]=k
                opts[k]=r
            target=keys[sig]
            if not mapped[sig]:
                z=access[k]
                if z["overall"][0]["n"]!=int((panel[:,:,:,i,4]!=9).sum()):
                    raise ValueError("局数と機会の集計が一致しません")
                experienced[target].append(access_cost(z))
            mapped[sig].append(i)
        for m in range(3):
            parts=defaultdict(list)
            for sig,idx in mapped.items():parts[sig[m]].extend(idx)
            for key,idx in parts.items():
                # 配列添字を先頭軸に移さず、系列ごと、同じ乱数の中で平均する。
                col=np.take(panel[:,:,m],idx,axis=2)
                cells[(m,key)].append(observations(col))
    rows={}
    for sig,k in keys.items():
        row=outcome([cells[m,part] for m,part in enumerate(sig)])
        for name,choose in (("never",max),("floor",min),("gap",max)):
            vals=[m[name] for m in experienced[k]]
            row[name]=None if None in vals else choose(vals)
        rows[k]=row
    return info,opts,rows

def select(opts,rows):
    if not set(CONTROL)<=opts.keys() or set(opts)!=set(rows):raise ValueError("対照欠落")
    def simple(key):
        r=opts[key]
        return r["crown"]==1 and np.array_equal(
            rules(**r),rules(**dict(V13,hold1=r["hold1"],hold2=r["hold2"],limit2=0,crown=1)))
    def rank(k):
        r=rows[k]
        return (r["max_risk"],r["pooled"]["worst"],k)
    ordered=sorted((k for k in rows if k!="v13"),key=rank)
    top=ordered[:math.ceil(len(ordered)/3)]
    seats={k:"control" for k in CONTROL}
    def take(ids,num,cause):
        for k in ids:
            if k in seats:continue
            if not num:break
            seats[k]=cause
            num-=1
    take(ordered,4,"robust")
    take(sorted(ordered,key=lambda k:(rows[k]["pooled"]["worst"],rank(k))),2,"pooled")
    take([k for k in ordered if simple(k)],2,"simple")
    take(sorted([k for k in top if rows[k]["never"] is not None],
                key=lambda k:(rows[k]["never"],rank(k))),2,"access")
    take(sorted([k for k in top if rows[k]["floor"] is not None],
                key=lambda k:(-rows[k]["floor"],rows[k]["gap"],rank(k))),2,"timing")
    take(ordered,16-len(seats),"fallback")
    if len(seats)!=16:raise ValueError("16案未満")
    return seats


def diagnostic(selected,base,actual):
    # 予想と採点の両方に使った対照は予測誤差に含めない。
    keys=[k for k in selected if k not in ("v13","wave")]
    def first(rows):
        return np.array([[z["first"] for z in rows[k]["models"]] for k in keys])
    a,b=first(base),first(actual)
    wave=np.array([z["first"] for z in base["wave"]["models"]])
    def score(pred):
        err=b-pred
        return dict(mae=np.abs(err).mean(0).tolist(),pooled_mae=np.abs(err.mean(1)).mean(0).tolist(),
                    pooled_error=float(np.abs(err.mean(1)).mean()),overall=float(np.abs(err).mean()),
                    mean_gap_error=float(np.abs(np.ptp(b,axis=2)-np.ptp(np.broadcast_to(pred,b.shape),axis=2)).mean()))
    return dict(keys=keys,prior=score(a),always_even=score(.5),prior_beta=score(wave))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--actual",action="store_true")
    p.add_argument("--smoke",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if o.smoke and (o.report or o.actual):p.error("試運転で公表値は作らない")
    low_priority()
    seen=set()
    tags=TRIALS[:1] if o.smoke else TRIALS
    info,opts,rows=gather(tags,120,MODELS,16,seen)
    if o.smoke:
        print(len(rows),rows["wave"])
        return
    seats=select(opts,rows)
    result=dict(sources=info,rules=opts,measurements=rows,selected=seats)
    if o.actual:
        dest=ROOT/"reports/frontier-next/shortlist.json"
        if json.loads(dest.read_text(encoding="utf8"))!=result:raise ValueError("選考の変更")
        info,measured,actual=gather(("shortlist",),240,NEXT,20,seen)
        if list(measured)!=list(seats) or measured!={k:opts[k] for k in seats}:raise ValueError("候補の違い")
        result=dict(source=sha(dest),rules=measured,sources=info,measurements=actual,
                    comparison=diagnostic(seats,rows,actual))
        print("予測の誤差",result["comparison"])
        rows=actual
    print("計",len(rows),"点で通過",sum(v["pooled"]["point"] for v in rows.values()),
          "両方",sum(v["all_pass"] for v in rows.values()))
    for name,why in seats.items():
        r=rows[name]
        pooled=r["pooled"]
        print(name,why,np.round(np.array([*pooled["first"],pooled["gap"],*pooled["finals"],
              r["max_risk"],r["never"] if r["never"] is not None else -1])*100,2))
    if o.report:
        store("shortlist-actual" if o.actual else "shortlist",result)
        if not o.actual:plan("shortlist",{k:opts[k] for k in seats})


if __name__=="__main__":
    main()
