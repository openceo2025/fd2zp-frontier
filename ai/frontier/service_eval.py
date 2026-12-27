"""30万局の全棋譜検算と事前に決めた候補選抜。ここからは GPU を開かない。"""
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
import time

import numpy as np

from . import service_plan as plan
from .balance import opening_sensitivity
from .build import VS
from .core import REPLY, lib, ptr, rules
from .cup import assignments
from .precision import contrast

FIELDS = ("reached offer selected used check_only check_used entry_check escape_won "
          "earliest has_right first_opportunity past_first").split()
C = {k:i for i,k in enumerate(FIELDS)}
M = dict(start=1, reason=4, result=3, final=5)


@lru_cache(maxsize=1)
def replay_dll():
    if not REPLY:
        raise ValueError("FRONTIER_REPLY=1 が必要です")
    folder = Path(lib._name).parent
    src = plan.ROOT/"proof/service_replay.cpp"
    key = hashlib.sha256(src.read_bytes()+(folder/"rules.hpp").read_bytes()).hexdigest()
    out = folder/("replay-"+key[:20]+".dll")
    if not out.exists():
        bat=VS/"Auxiliary/Build/vcvars64.bat"
        cmd=(f'"{bat}" >nul && cl /nologo /std:c++20 /O2 /EHsc /MD /utf-8 /arch:AVX2 '
             f'/LD /I"{folder}" "{src}" /Fe:"{out}" /Fo:"{out.with_suffix(".obj")}"')
        run=subprocess.run(f'cmd /s /c "{cmd}"',cwd=folder,capture_output=True,text=True,encoding="cp932",errors="replace")
        if run.returncode:
            raise RuntimeError(run.stdout+run.stderr)
    obj=ct.CDLL(str(out))
    if obj.service_width()!=len(FIELDS):
        raise ValueError("検算表の列数")
    obj.service_replay.argtypes=[ct.c_void_p,ct.c_void_p,ct.c_void_p,ct.c_int,ct.c_void_p]
    obj.service_replay.restype=ct.c_int
    return obj


def replay(cfg,x,offsets,moves):
    n = len(x)
    if (x.shape!=(n,40) or x.dtype!=np.float32 or moves.dtype!=np.uint16 or
            not x.flags.c_contiguous or not moves.flags.c_contiguous or moves.ndim!=1 or
            offsets.dtype!=np.int64 or offsets.shape!=(n+1,) or offsets[0]!=0 or
            offsets[-1]!=len(moves) or np.any(np.diff(offsets)<1) or np.any(np.diff(offsets)>810)):
        raise ValueError("棋譜の配列")
    if not (np.isin(x[:,0],range(len(cfg["rules"]))).all() and
            np.isin(x[:,1],range(3)).all() and np.isin(x[:,3],[-1,0,1]).all()):
        raise ValueError("対局の値域")
    params=[rules(**s) for s in cfg["rules"].values()]
    out=np.zeros((n,len(FIELDS)),np.int32)
    f=replay_dll().service_replay
    for i,(l,r) in enumerate(zip(offsets[:-1],offsets[1:])):
        code=f(ptr(params[int(x[i,0])]),ptr(x[i]),ptr(moves[l:r]),int(r-l),ptr(out[i]))
        if code:
            raise ValueError(("棋譜",i,"位置またはエラー",code,x[i,:15]))
    if (np.any(out[:,C["used"]]>out[:,C["selected"]]) or
            np.any(out[:,C["selected"]]>out[:,C["offer"]])):
        raise ValueError("宣言数と機会が矛盾")
    return out


def expand(stage, pool):
    if stage.name!="policy":
        return pool, []
    if len(pool)!=1:
        raise ValueError("一つの版で方針を比較します")
    key,rule=next(iter(pool.items()))
    pairs=[[i,j] for i in plan.POLICIES for j in plan.POLICIES]
    return {f"{key}@{i}_{j}":rule for i,j in pairs}, pairs


def expected(stage,g,n,seed,pool,protocol):
    opts,matrix=expand(stage,pool)
    domains=stage.name=="special"
    teachers=stage.name not in ("single","special")
    players=list(stage.nets) if domains else list(dict.fromkeys(stage.nets[int(i)] for i in g.split("-")))
    c=dict(rules=opts,n=n,seed=seed,sims=stage.sims,noise_plies=16 if teachers else 12,
           noise=1.,consult=3 if teachers else 0,nets=players,
           checksums=[protocol["hashes"]["models/"+p+".pt"] for p in players],
           pro=[5000,8,4] if teachers else None,judge=[20000,10,16],focus=[[0,0,0],[0,0,0]],
           features="cycle-2",paired_variants=True,full_reads=True)
    if matrix:
        c["matrix"]=matrix
    if domains:
        c["domains"]=list(map(int,g.split("-")))
    return c


def verify_block(path,expected_cfg,stage):
    with np.load(path,allow_pickle=False) as b:
        cfg=json.loads(str(b["cfg"]))
        seconds=cfg.pop("seconds")
        dll=cfg.pop("dll")
        if (not (0<seconds<1e7) or dll!=Path(lib._name).name or
                cfg!=expected_cfg or list(cfg["rules"])!=list(expected_cfg["rules"])):
            raise ValueError(("割付またはエンジンの不一致",path.name))
        x,idx,moves=b["x"],b["offsets"],b["moves"]
        assignments(x,cfg["n"],stage.k)
        calls=b["calls"]
        if calls.shape!=(2,) or calls[1] or (bool(calls[0]) != bool(cfg["pro"])) or int(b["evals"])<=0:
            raise ValueError(("専用AIの利用履歴",path.name))
        if cfg["pro"] and (not np.isfinite(x[:,27]).all() or (abs(x[:,27])>1.0001).any()):
            raise ValueError("評価値の範囲")
        if stage.name=="special" and (b["routing"].shape!=(2,3,2) or b["routing"].sum()!=b["evals"]):
            raise ValueError("専門ネットの利用回数")
        checked=replay(cfg,x,idx,moves)
        lines=[moves[l:r] for l,r in zip(idx[:-1],idx[1:])]
        order=np.argsort(x[:,25])
        return x[order],checked[order],[lines[j] for j in order],int(calls[0]),int(b["evals"])


def access(a):
    present=a[a[:,C["reached"]]>0]
    if not len(present):return None
    col=lambda k:present[:,C[k]]
    count=lambda k:int((col(k)>0).sum())
    return dict(games=len(present),no_offer=len(present)-count("offer"),offered=count("offer"),
                selected=count("selected"),used=count("used"),first=count("first_opportunity"),
                only_other_move=int(((col("offer")>0)&(col("selected")==0)).sum()),
                not_used=int(((col("offer")>0)&(col("used")==0)).sum()),entry_check=count("entry_check"),
                check_only=count("check_only"),check_used=count("check_used"),check_won=count("escape_won"))


def quant(v):
    return np.quantile(v,[.1,.25,.5,.75,.9]).tolist() if len(v) else None


def metric(rows):
    agg=contrast(rows)
    x=np.vstack(list(rows.values()))
    # 打切りを0〜1とした区間を選抜時から用いる。最も悪い目標からの超過。
    d=agg["check"]["extreme"]["slack"]
    risk=max(0.,-min(d))
    complete=x[x[:,4]!=9]
    changes=complete[:,7]>1
    after=complete[changes]
    last=after[np.arange(len(after)),8+after[:,7].astype(int)]
    return dict(precision=agg, excess=risk, length=[quant(complete[complete[:,1]==i,8]) for i in range(3)],
                count=[int((complete[:,7]==i).sum()) for i in range(1,4)],first_switch=quant(after[:,9]),
                after_last=quant(last),short=int((last<=6).sum()),
                draws=int((complete[:,3]==0).sum()))


def diff_pairs(opts, by_group, observed):
    """同じ組・開始・席・乱数での王手応答の影響。未終局の点数は両端に置く。"""
    from .precision import ends
    pairs={}
    for i,name in enumerate(opts):
        if not name.endswith("-ordinary"): continue
        key=name.removesuffix("-ordinary")
        if key+"-check" not in opts:continue
        j=list(opts).index(key+"-check")
        terms=[[] for _ in range(3)]
        noexit=[]
        for g,ar in by_group.items():
            cc=ar[:,0]==i
            bb=ar[:,0]==j
            x,y=ar[cc],ar[bb]
            if not np.array_equal(x[:,1:3],y[:,1:3]):raise ValueError("組の対応")
            for m in range(3):
                for side in [0,1]:
                    w=1/(2*len(by_group))
                    idx=(x[:,1]==m)&(x[:,2]==side)
                    def interval(v):
                        t=v[idx]
                        low=np.where(t[:,4]!=9,(1.+t[:,3].astype(float))/2,0.)
                        return low,low+(t[:,4]==9)
                    l0,h0=interval(x)
                    l1,h1=interval(y)
                    # ends は標本 [0,1] を想定するので、差を一度 [0,1] に移す。
                    terms[m].append((w,(1+l1-h0)/2,(1+h1-l0)/2))
                    if m==2:
                        a=observed[g]
                        def blocked(mask):
                            z=a[mask][idx]
                            return ((z[:,C["reached"]]>0)&(z[:,C["offer"]]==0)).astype(float)
                        v=(1+blocked(bb)-blocked(cc))/2
                        noexit.append((w,v,v))
        def estimate(q):
            r=ends(q)
            return {k:(v if k=="n" else 2*v-1) for k,v in r.items() if not k.startswith("bounded")}
        pairs[key]=dict(first=list(map(estimate,terms)),blocked_per_reversi=estimate(noexit))
    return pairs


def audit(stage):
    start=time.monotonic()
    protocol=plan.read(plan.REPORT/"protocol.json")
    if protocol["hashes"]!=plan.inputs():
        raise ValueError("試験用ソースまたはモデルが途中で変わりました")
    pool=plan.read(stage.choice)
    opts,_=expand(stage,pool)
    if len(opts)!=stage.k or stage.progress()!=(stage.games,0):
        raise ValueError("案または対局数の不一致")
    by_group={g:[] for g in stage.groups}
    observed={g:[] for g in stage.groups}
    records={}
    lines=[]
    for name,(g,n,seed) in stage.blocks():
        path=plan.GAMES/stage.tag/name
        cfg=expected(stage,g,n,seed,pool,protocol)
        x,checked,seq,calls,evals=verify_block(path,cfg,stage)
        by_group[g].append(x)
        observed[g].append(checked)
        records[name]=dict(games=len(x),seed=seed,sha256=plan.sha(path),teacher=calls,evals=evals)
        lines.extend(seq)
    vg={g:np.vstack(v) for g,v in by_group.items()}
    va={g:np.vstack(v) for g,v in observed.items()}
    a=np.vstack(list(va.values()))
    x=np.vstack(list(vg.values()))
    if len(x)!=stage.games or len(lines)!=len(x):raise ValueError("総数")
    stats={}
    for i,key in enumerate(opts):
        y=x[:,0]==i
        rows={g:v[v[:,0]==i] for g,v in vg.items()}
        results=metric(rows)
        results["access"]=access(a[y])
        if stage.name.startswith("final"):
            results["opening8"]=opening_sensitivity(x,M,lines)
            results["by_group"]={g:contrast({g:v}) for g,v in rows.items()}
            results["academy"]=contrast({g:rows[g] for g in ("2-2","3-3","2-3")})
            results["school"]=contrast({g:rows[g] for g in ("0-0","1-1","0-1")})
        stats[key]=results
    cache=plan.BASE/"access"/(stage.name+".npz")
    cache.parent.mkdir(parents=True,exist_ok=True)
    with cache.with_suffix(".pending").open("wb") as f:
        np.savez_compressed(f,trace=a,fields=FIELDS)
    cache.with_suffix(".pending").replace(cache)
    report=dict(stage=stage.name,protocol=plan.sha(plan.REPORT/"protocol.json"),
                rules=opts,blocks=records,games=len(x),cuts=int((x[:,4]==9).sum()),
                engine=Path(lib._name).name,choices=stats,
                pairs=diff_pairs(opts,vg,va) if stage.pool in ("scan","six") else {})
    plan.write(plan.REPORT/(stage.name+".json"),report,freeze=True)
    print(f"{stage.name} {len(x)} games replayed and verified, {report['cuts']} cuts, {time.monotonic()-start:.1f}s",flush=True)
    return report


def rank(names,reports):
    """試験の強さを足し合わせない。最悪超過の最小値から0.5pt以内だけで二次順位を使う。"""
    rows={}
    for k in names:
        cells=[r["choices"][k] for r in reports]
        losses=[v["excess"] for v in cells]
        noexit=[v["access"]["no_offer"]/v["access"]["games"] for v in cells]
        short=[v["short"]/max(1,sum(v["count"][1:])) for v in cells]
        rows[k]=dict(worst=max(losses),pass_count=sum(v<=1e-12 for v in losses),mean_excess=sum(losses)/len(losses),
                     blocked=sum(noexit)/len(noexit),short=sum(short)/len(short))
    seq=[]
    while len(seq)<len(rows):
        rest=[n for n in names if n not in seq]
        best=min(rows[k]["worst"] for k in rest)
        band=[k for k in rest if rows[k]["worst"]<=best+.005+1e-12 and
              (best>1e-12 or rows[k]["worst"]<=1e-12)]
        seq.append(min(band,key=lambda k:(-rows[k]["pass_count"],rows[k]["mean_excess"],
                                          rows[k]["blocked"],rows[k]["short"],k)))
    return seq,rows


def advance(name):
    if name=="scan16":
        stages=["scan3","scan16"]
        pool,target="scan","six"
    elif name=="semi48":
        stages=["scan3","scan16","semi48"]
        pool,target="six","one"
    else:
        return
    reports=[plan.read(plan.REPORT/(k+".json")) for k in stages]
    options=plan.read(plan.BASE/(pool+".json"))
    seq,rows=rank(list(options),reports)
    if target=="six":
        keep=["base"]
        for k in seq:
            group=k.rsplit("-",1)[0]
            if group not in keep:keep.append(group)
            if len(keep)==3:break
        picks=[k for k in options if k.rsplit("-",1)[0] in keep]
    else:
        picks=seq[:1]
    lock={k:options[k] for k in picks}
    plan.write(plan.REPORT/("select-"+target+".json"),dict(picks=picks,rank=seq,metrics=rows,
              inputs={k:plan.sha(plan.REPORT/(k+".json")) for k in stages},rules=lock),freeze=True)
    plan.write(plan.BASE/(target+".json"),lock,freeze=True)
    print("FROZEN",target,picks,flush=True)


if __name__=="__main__":
    from .train import low_priority
    low_priority()
    name=sys.argv[1]
    if name=="init":
        replay_dll()
        print("Audit engine ready",Path(lib._name).name)
    else:
        audit(plan.BY_NAME[name])
        advance(name)
