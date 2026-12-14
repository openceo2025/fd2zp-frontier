"""先手が対戦相手を知って開始を選ぶ利と、選ぶ割合を変えた場合の決着率。"""
import argparse

import numpy as np

from .arena import STORE
from .balance import FINAL_MIN, moments
from .contrast import read
from .evidence import files, store
from .measure import C


def region(matrix,minimum=FINAL_MIN):
    """p の単体を、各終了モードの半空間と交差させる。pC,pG 平面での2倍面積。"""
    m=np.array(matrix,float)
    if m.shape!=(3,3) or not np.allclose(m.sum(1),1) or (m<0).any() or not 0<=minimum<=1:
        raise ValueError("3種類の条件付き決着率が必要です")
    poly=list(np.eye(3))
    for coeff in m.T:
        subset=[]
        for u,v in zip(poly,poly[1:]+poly[:1]):
            a=u@coeff-minimum
            b=v@coeff-minimum
            if a>=-1e-12:
                subset.append(u)
            if (a>1e-12 and b< -1e-12) or (b>1e-12 and a< -1e-12):
                subset.append(u+(v-u)*a/(a-b))
        poly=subset
    area=abs(sum(u[0]*v[1]-v[0]*u[1] for u,v in zip(poly,poly[1:]+poly[:1])))
    def span(i):
        # 二つを等量残す場合、jが終点になる率は b[j] + p[i] * d[j]
        b=np.delete(m,i,axis=0).mean(0)
        d=m[i]-b
        lo,hi=0.,1.
        for j in range(3):
            if abs(d[j])<1e-12:
                if b[j]<minimum-1e-12:
                    return None
                continue
            bound=(minimum-b[j])/d[j]
            if d[j]>0:
                lo=max(lo,bound)
            else:
                hi=min(hi,bound)
        if lo>hi+1e-12:
            return None
        return [max(0.,min(1.,float(z))) for z in (lo,hi)]
    return dict(area=min(float(area),1.),vertices=[p.tolist() for p in poly],spans=[span(k) for k in range(3)])


def holdout(points):
    y=np.asarray(points,float)
    if y.ndim!=2 or y.shape[1]!=3 or len(y)<2 or not np.isfinite(y).all() or (y<0).any() or (y>1).any():
        raise ValueError("選択と採点にはそれぞれ3開始が1組以上必要です")
    before,after=np.split(y,[len(y)//2])
    first=before.mean(0)
    choice=np.abs(first-first.max())<=1e-12
    p=choice/choice.sum()
    gain=after@p-after.mean(1)
    return dict(train=len(before),first=first.tolist(),p=p.tolist(),test=after.mean(0).tolist(),
                recorded=moments(after@p),over_equal=moments(gain),all=y.mean(0).tolist(),
                gap=float(np.ptp(y.mean(0)))),gain


def fixed_mean(samples):
    """各組を予定通りの固定した層として、層内の標準誤差を合成。"""
    from .balance import Z
    v=moments(np.concatenate(samples))
    if any(len(s)<2 for s in samples):
        v.update(se=None,lo=None,hi=None)
        return v
    se=float(np.sqrt(sum(len(a)*np.var(a,ddof=1) for a in samples))/v["n"])
    v.update(se=se,lo=v["value"]-Z*se,hi=v["value"]+Z*se)
    return v


def decide(block,starts,settings):
    if len(block)!=starts*3 or not np.array_equal(block[:,1],np.tile(np.arange(3),starts)):
        raise ValueError("各乱数の組に3開始が揃っていません")
    seat=block[:,C["a_first"]].reshape(-1,3).astype(int)
    if not (seat==seat[:,:1]).all() or not np.array_equal(seat[:,0],np.arange(starts)%2):
        raise ValueError("席の対応が不正")
    score=(block[:,C["result"]].astype(float)+1).reshape(-1,3)/2
    valid=(block[:,C["reason"]].reshape(-1,3)!=9).all(1)
    # 同じ重み・同じ方針でない場合は、先手のモデルごとに分ける。
    same=(len(settings["nets"])==1 and settings["focus"][0]==settings["focus"][1]
          and not settings.get("strategy"))
    groups=[("self",valid)] if same else [("a",valid&(seat[:,0]==1)),("b",valid&(seat[:,0]==0))]
    records,gains={},[]
    for name,ids in groups:
        rec,gain=holdout(score[ids])
        records[name]=rec
        gains.append(gain)
    return dict(profiles=records,cuts=int((~valid).sum())),gains


def lengths(x):
    def p(y):
        return np.quantile(y,[.1,.25,.5,.75,.9]).tolist() if len(y) else []
    v=x[x[:,C["reason"]]!=9]
    used=v[v[:,C["phases"]]>1]
    last=np.where(used[:,C["phases"]]==3,used[:,C["len3"]],used[:,C["len2"]])
    return dict(n=len(v),plies=p(v[:,C["plies"]]),used=len(used),when=p(used[:,C["len1"]]),last=p(last))


def mix(x):
    bands=[]
    final=[]
    score=[]
    duration=[]
    for start in range(3):
        k=x[x[:,1]==start]
        active=k[k[:,C["reason"]]!=9]
        if not len(active):
            raise ValueError("終局棋譜の欠測")
        final.append([(active[:,C["final"]]==i).mean() for i in range(3)])
        score.append((1+active[:,C["result"]].astype(float).mean())/2)
        duration.append(active[:,C["plies"]].astype(float).mean())
        bands.append(lengths(k))
    def at(p):
        return dict(p=p.tolist(),end=(p@final).tolist(),score=float(p@score),plies=float(p@duration))
    return dict(matrix=np.array(final).tolist(),first=np.array(score).tolist(),
                equal=at(np.ones(3)/3),half=[at((np.ones(3)+v)/4) for v in np.eye(3)],
                region=region(final),by_start=bands,total=lengths(x))


def analyze(tag,starts,groups,keys,mix_only=False):
    plans,spec,data=read(tag)
    if set(spec)!=set(groups) or starts%2 or starts<=0:
        raise ValueError("対戦の組または局数を確認してください")
    for k,s in spec.items():
        if s["settings"].get("matrix") or len(data[k])!=starts*len(plans)*3:
            raise ValueError("総当たり方針のデータまたは欠測")
    env={k:list(v["settings"]["nets"]) for k,v in spec.items()}
    out={}
    for key in keys or plans:
        i=list(plans).index(key)
        u=[]
        decisions={}
        gains=[]
        for name,x in data.items():
            d=x[x[:,0]==i]
            u.append(d)
            if mix_only:
                rec,c={},[]
            else:
                rec,c=decide(d,starts,spec[name]["settings"])
            rec.update(mix(d))
            decisions[name]=rec
            gains+=c
        out[key]=dict(plan=plans[key],decisions=decisions,over_equal=fixed_mean(gains) if gains else None,**mix(np.vstack(u)))
    if "single" in out:
        if out["single"]["plan"]["changes"]!=0:
            raise ValueError("単体の試験がありません")
        ref=[d["plies"] for d in out["single"]["by_start"]]
        lo,hi=min(s[0] for s in ref),max(s[-1] for s in ref)
        for a in out.values():
            a["length_check"]=dict(lo=lo,hi=hi,inside=[lo<=d["plies"][2]<=hi for d in a["by_start"]])
    return dict(tag=tag,source=files(STORE/tag),nets=env,starts_per_pair=starts,rules=out)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("starts",type=int)
    p.add_argument("groups")
    p.add_argument("keys",nargs="*")
    p.add_argument("--report",action="store_true")
    p.add_argument("--mix-only",action="store_true",help="旧形式の対局番号で3局を対応付けられない場合")
    o=p.parse_args()
    out=analyze(o.tag,o.starts,o.groups.split(","),o.keys,o.mix_only)
    for k,d in out["rules"].items():
        print(k,"gain",None if o.mix_only else np.round([d["over_equal"][z]*100 for z in ("value","lo","hi")],2),
              "half R",np.round(np.array(d["half"][2]["end"])*100,2),"area",round(d["region"]["area"],3),
              "length",d.get("length_check",{}))
    if o.report:
        store("preference-"+o.tag,out)


if __name__=="__main__":
    main()
