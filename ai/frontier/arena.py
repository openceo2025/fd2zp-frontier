"""再開可能な対局。条件・棋譜・判定・実際の結果を分けて残す。
例: python -m frontier.coexist frontier.arena baseline --groups 0-0,0-1,1-1
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import time

import numpy as np
import torch

from .core import ROOT, State, lib, ptr, rules, guard
from .measure import C
from .net import fast, load
from .play import Runner
from .space import NOW
from .train import check_stop, low_priority

STORE = ROOT / "data" / "arena"
MODELS = ["main/check5", "main/final3", "main/search3-8", "main/search3-5"]
FEATURES = "cycle-2"
VERSIONS = {"legacy":1,"cycle-1":0,FEATURES:2}
V13 = dict(NOW, komi=2.5, hold1=0, hold2=0, limit2=35, safe=6, order=1, kingback=0)
V12 = dict(V13, komi=7.5, hold1=20, limit2=0, safe=4, order=4)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def prepare(cpu=0):
    low_priority()
    check_stop()
    if cpu:
        torch.set_num_threads(cpu)
        torch.set_num_interop_threads(1)
        print("CPU",cpu,"DLL",Path(lib._name).name,flush=True)
        return
    torch.set_num_threads(2)
    torch.backends.cudnn.benchmark = False
    torch.cuda.set_per_process_memory_fraction(.36)
    print("GPU", torch.cuda.get_device_name(), "DLL", Path(lib._name).name, flush=True)


def pack(lines):
    offsets = np.cumsum([0] + [len(v) for v in lines], dtype=np.int64)
    return dict(offsets=offsets, moves=np.concatenate(lines).astype(np.uint16))


def read(path):
    with np.load(path, allow_pickle=False) as a:
        cfg, x, offsets, moves = json.loads(str(a["cfg"])), a["x"], a["offsets"], a["moves"]
    return cfg, x, [moves[l:r] for l, r in zip(offsets, offsets[1:])]


def save(path, **data):
    path.parent.mkdir(exist_ok=True, parents=True)
    tmp = path.with_suffix(".pending")
    with tmp.open("wb") as f:
        np.savez_compressed(f, **data)
    tmp.replace(path)
    if os.getenv("FRONTIER_OFFER_AT"):
        from .sharing import offer_at_checkpoint
        offer_at_checkpoint()


def verify(rule, row, line):
    s = State(int(row[C["start"]]), rules(**rule))
    for m in line:
        if m not in s.moves():
            raise ValueError(("illegal", s.info(), int(m), s.board()))
        s.apply(m)
    i = s.info()
    if i["stage"] != 2 or i["reason"] != row[C["reason"]] or i["ply"] != row[C["plies"]]:
        raise ValueError(("end", i, row))
    result = 0 if i["winner"] == 2 else 1 if i["winner"] == i["first"] else -1
    if result != row[C["result"]]:
        raise ValueError(("winner", i, row))


def run(nets, cfg, offset=0):
    count = np.zeros(2, np.uint64)
    lib.ma_count(ptr(count))
    params = [rules(**r) for r in cfg["rules"].values()]
    for v in params:
        v[23]=VERSIONS[cfg.get("features","legacy")]  # 対局規則には影響しない。
    n, seed = cfg["n"], cfg["seed"]
    jobs = [(v, i, m, g % 2) for g in range(n) for m in range(3) for i,v in enumerate(params)]
    # 2つのタスクを同時に開始してもルールごとに毎回同じ乱数列にする
    if cfg.get("cpu"):
        from .cpuarena import CpuRunner
        if cfg["consult"] or cfg["pro"]:
            raise ValueError("CPUモードでは専用AIは使いません")
        r=CpuRunner(min(192,len(jobs)),min(4,cfg["cpu"]),seed)
    else:
        r = Runner(2 * min(1536, max(96, (len(jobs) + 1)//2)), 2,
                   int(os.getenv("FRONTIER_THREADS", 12)), seed=seed)
        if cfg.get("full_reads") and cfg["sims"]>=16:
            from .graph_reads import eligible,predict
            if eligible(cfg):r.predict=predict
    lib.fr_research(r.h, seed)
    if "domains" in cfg:
        from .play import Domains
        if len(nets)!=2 or cfg["consult"] or cfg["pro"] or not cfg.get("full_reads"):
            raise ValueError("同じ探索量の2モデルが必要")
        r.domains=Domains(cfg["domains"])
    lib.fr_strategy(r.h, cfg.get("strategy",0))
    lib.fr_full_reads(r.h,cfg.get("full_reads",False))
    r.config(sims=cfg["sims"], m=cfg.get("width",16), noise_plies=cfg["noise_plies"], noise=cfg["noise"],
             keep=1, consult=cfg["consult"], effort=(2000, 6, 1), judge=3 if cfg["pro"] else 0,
             focus=cfg["focus"], nets=(0,len(nets)-1), max_ply=0)
    r.jobs(jobs, loop=False)
    if cfg.get("matrix"):
        # 1組の対局番号と開始に対して、各ルール・各方針の組を同じ種で戦わせる。
        # 対局番号は個別のまま。統計は同じ種を共有する対応を保つ。
        pairs=np.asarray(cfg["matrix"],np.int32)
        if pairs.shape!=(len(params),2) or cfg.get("strategy"):
            raise ValueError("方針の指定が不正")
        schedule=np.asarray([pairs[i] if first else pairs[i,::-1] for _,i,_,first in jobs],np.int32)
        if not lib.fr_policies(r.h,len(jobs),ptr(schedule)):
            raise ValueError("方針を設定できません")
        r.prefixes([()] * len(jobs), np.arange(offset,offset+len(jobs))//len(params), [-1]*len(jobs))
    elif cfg.get("paired_variants"):
        r.prefixes([()] * len(jobs), np.arange(offset,offset+len(jobs))//len(params), [-1]*len(jobs))
    elif offset:
        # 中間保存を挟んでも、対局ごとの乱数の種と席順を変えない。
        r.prefixes([()] * len(jobs), range(offset,offset+len(jobs)), [-1] * len(jobs))
    x = r.run_all(nets, log=120)
    if "predict" in vars(r):
        from .graph_reads import activity
        print("graph activity (batch, calls, checks)",activity(),flush=True)
    if cfg["pro"]:
        x = r.verdicts(x, effort=cfg["judge"], play=cfg["pro"])
    else:
        x[:, C["judged"]] = np.nan
    if len(x) != len(jobs) or len(np.unique(x[:, C["uid"]])) != len(x):
        raise ValueError("lost games")
    lines = [r.line(i) for i in range(len(x))]
    if not all(len(line) >= row[C["plies"]] for row, line in zip(x, lines)):
        raise ValueError("lost moves")
    if not np.all(np.sum(x[:, C["len1"]:C["len3"]+1],axis=1) == x[:, C["plies"]]):
        raise ValueError("phase lengths")
    for q in (1,2):
        if not np.all((x[:, C["who"+str(q)]]!=0)==(x[:, C["phases"]]>q)):
            raise ValueError("missing changer")
    for i in np.linspace(0, len(x)-1, min(len(x), 24),dtype=int):
        verify(list(cfg["rules"].values())[int(x[i,0])], x[i], lines[i])
    after = np.zeros_like(count)
    lib.ma_count(ptr(after))
    if after[1]!=count[1]:
        raise RuntimeError(("teacher errors", after-count))
    x[:,C["uid"]]+=offset
    data=dict(x=x, calls=after-count, evals=r.evals, **pack(lines))
    if r.domains is not None:
        data["routing"]=r.domains.calls
        if int(data["routing"].sum())!=r.evals:raise ValueError("評価数が不一致")
    return data


def portions(n,k,budget):
    size=k*3
    chunks=min(n//2,(n*size+budget-1)//budget) if budget else 1
    offset=0
    for i in range(chunks):
        count=2*(n//2//chunks+int(i<n//2%chunks))
        yield offset,count
        offset+=count*size


def resume(nets,cfg,path,budget):
    """外部GPU作業に明け渡しても、終了済みの小分け対局を捨てない。"""
    parts=list(portions(cfg["n"],len(cfg["rules"]),budget))
    if len(parts)==1:
        return run(nets,cfg)
    result=[]
    lines=[]
    calls=np.zeros(2,np.uint64)
    evals=0
    routing=np.zeros((2,3,2),np.int64)
    for offset,n in parts:
        # 未完成の区切りは、集計するフォルダの直下には置かない。
        cache=path.parent/"pieces"/f"{path.stem}-{offset}-{n}.npz"
        small=dict(cfg,n=n)
        stamp=json.dumps(small,ensure_ascii=False)
        if not cache.exists():
            check_stop()
            if (path.parent/"subsets.json").exists():
                from .subbatch import evaluate
                item=evaluate(nets,small,offset,cache)
            else:
                item=run(nets,small,offset)
            save(cache,cfg=stamp,dll=Path(lib._name).name,**item)
            print(time.strftime("%F %T"),"piece",cache.name,flush=True)
        with np.load(cache,allow_pickle=False) as a:
            if str(a["cfg"])!=stamp:
                raise RuntimeError(f"分割時の条件が異なります {cache}")
            if os.getenv("FRONTIER_NEIGHBORS") == "1" and str(a["dll"]) != Path(lib._name).name:
                raise RuntimeError("分割時のエンジンが異なります")
            x,points,moves=a["x"],a["offsets"],a["moves"]
            if not np.array_equal(np.sort(x[:,C["uid"]]),np.arange(offset+1,offset+len(x)+1)):
                raise ValueError("小分け対局の番号が一致しません")
            result.append(x)
            lines.extend(moves[i:j] for i,j in zip(points,points[1:]))
            calls+=a["calls"]
            evals+=int(a["evals"])
            if "domains" in cfg:routing+=a["routing"]
    data=dict(x=np.concatenate(result),calls=calls,evals=evals,**pack(lines))
    if "domains" in cfg:data["routing"]=routing
    return data


def summary(cfg, x):
    for k,name in enumerate(cfg["rules"]):
        y=x[x[:,0]==k]
        m=y[:,C["start"]]
        done=y[:,C["reason"]]!=9
        first=(y[:,C["result"]]+1)/2
        wr=[round(float(first[(m==i)&done].mean()*100),2) if np.any((m==i)&done) else None for i in range(3)]
        finals=[round(float(np.mean(y[done,C["final"]]==i)*100),2) if done.any() else None for i in range(3)]
        lengths=[round(float(y[m==i,C["plies"]].mean()),1) for i in range(3)]
        print(f" {name} n={len(y)} cut={sum(~done)} first={wr} finals={finals} plies={lengths}",flush=True)


def feature_version(folder,legacy=False):
    """途中再開時に学習器の入力が変わらないようにする。"""
    old=next(folder.glob("*.npz"),None) or next((folder/"pieces").glob("*.npz"),None)
    if old:
        with np.load(old,allow_pickle=False) as item:
            version=json.loads(str(item["cfg"])).get("features","legacy")
        if version not in VERSIONS or (legacy and version!="legacy"):
            raise ValueError("別の入力形式で始めた試験です")
        return version
    return "legacy" if legacy else FEATURES


def series(o):
    if o.tag=="baseline":
        variants={"v13":V13, "v12":V12, "optional":dict(V13,limit2=0)}
    else:
        variants=json.loads(Path(o.variants).read_text(encoding="utf-8-sig"))
    if not variants or o.n%2 or o.n<=0 or not o.seed:
        raise ValueError("empty plan or unbalanced seats")
    matrix=[]
    if getattr(o,"policies",None):
        if (o.strategy or "@" in "".join(variants) or len(set(o.policies))!=len(o.policies)
                or any(a!=b for a,b in (g.split("-") for g in o.groups.split(",")))):
            raise ValueError("作戦の総当たりは同じAI同士、重複なし、--strategyなしで指定します")
        original=variants
        variants={}
        for name,rule in original.items():
            for a in o.policies:
                for b in o.policies:
                    variants[f"{name}@{a}_{b}"]=rule
                    matrix.append([a,b])
    domains=getattr(o,"domains",False)
    if domains and (matrix or o.strategy or o.pro or o.consult or len(o.nets)!=2 or
                    len(set(o.nets))!=2 or not o.full_reads or np.any(o.focus)):
        raise ValueError("専門比較は --nets 共通 専門 --no-pro --consult 0 --full-reads で行います")
    nets={}
    version=feature_version(STORE/o.tag,getattr(o,"legacy_features",False))
    prepare(o.cpu)
    for q,g in enumerate(o.groups.split(",")):
        names = list(o.nets) if domains else list(dict.fromkeys(o.nets[int(i)] for i in g.split("-")))
        paths = [ROOT/"models"/(n+".pt") for n in names]
        for b,n,block in batches(o,len(variants),g):
            path=STORE/o.tag/f"{g}-{block}.npz"
            spec=dict(rules=variants, n=n, seed=o.seed+q*100003+b*1009,
                      sims=o.sims,noise_plies=o.noise_plies,noise=o.noise,consult=o.consult,
                      nets=names,checksums=[sha(p) for p in paths],pro=o.pro,judge=o.judge,focus=o.focus)
            if o.strategy:
                spec["strategy"]=o.strategy
            if domains:
                spec["domains"]=[int(v) for v in g.split("-")]
            if version!="legacy":
                spec["features"]=version
            if matrix:
                spec["matrix"]=matrix
            if getattr(o,"paired_variants",False):
                spec["paired_variants"]=True
            if o.cpu:
                spec["cpu"]=o.cpu
            if o.full_reads:
                spec["full_reads"]=True
            if o.width!=16:
                spec["width"]=o.width
            if path.exists():
                saved=read(path)[0]
                if saved.get("domains")!=spec.get("domains"):
                    raise RuntimeError(f"専門設定が違います {path}")
                if saved.get("features","legacy")!=version:
                    raise RuntimeError(f"入力形式が違います {path}")
                if saved.get("matrix",[])!=matrix or saved.get("width",16)!=o.width or saved.get("full_reads",False)!=o.full_reads:
                    raise RuntimeError(f"読みの条件が違います {path}")
                if saved.get("paired_variants",False)!=spec.get("paired_variants",False):
                    raise RuntimeError(f"開幕乱数の対応が違います {path}")
                if saved.get("strategy",0)!=o.strategy or saved.get("cpu",0)!=o.cpu or not all(saved[k]==v if k!="rules" else
                           list(saved[k])==list(v) and all(np.array_equal(rules(**saved[k][name]),rules(**rule))
                           for name,rule in v.items()) for k,v in spec.items()):
                    raise RuntimeError(f"試験条件が違います {path}")
                print("resume",path.name,flush=True)
                continue
            check_stop()
            for n,p in zip(names,paths):
                if n not in nets:
                    nets[n]=fast(load(p,"cpu" if o.cpu else "cuda")[0],half=not o.cpu)
            t=time.monotonic()
            print(time.strftime("%F %T"),"start",path.name,flush=True)
            data=resume([nets[n] for n in names],spec,path,o.piece)
            elapsed=time.monotonic()-t
            spec.update(dll=Path(lib._name).name, seconds=elapsed)
            save(path,cfg=json.dumps(spec,ensure_ascii=False),**data)
            peak=0 if o.cpu else round(torch.cuda.max_memory_reserved()/2**20)
            print(time.strftime("%F %T"),path.name,"seconds",round(elapsed,1),"teacher calls",data["calls"],
                  "eval",int(data["evals"]/elapsed),"peak MB",peak,flush=True)
            summary(spec,data["x"])


def batches(o,k,g):
    """他アプリに譲ったら未完の区切りだけ再試行する。先後を同数に保つ。"""
    for b in range(o.blocks):
        one=STORE/o.tag/f"{g}-{b:03d}.npz"
        chunks=max(1,(k*3*o.n+o.chunk-1)//o.chunk) if not one.exists() else 1
        chunks=min(o.n//2,chunks)
        for i in range(chunks):
            count=2*((o.n//2)//chunks+int(i<(o.n//2)%chunks))
            name=f"{b:03d}"+(f"-{i:02d}" if chunks>1 else "")
            yield b+i*10000,count,name


def main():
    a=argparse.ArgumentParser()
    a.add_argument("tag")
    a.add_argument("--variants")
    a.add_argument("--groups",default="0-0")
    a.add_argument("--nets",nargs="+",default=MODELS)
    a.add_argument("--blocks",type=int,default=1)
    a.add_argument("--chunk",type=int,default=3000)
    a.add_argument("--piece",type=int,default=3200,help="同じ座席・乱数を保ったまま中間保存する目安。0なら無効")
    a.add_argument("--sims",type=int,default=32)
    a.add_argument("--n",type=int,default=240)
    a.add_argument("--noise-plies",type=int,default=16)
    a.add_argument("--noise",type=float,default=1.)
    a.add_argument("--seed",type=int,default=141208)
    a.add_argument("--pro",type=int,nargs=3,default=[5000,8,4])
    a.add_argument("--judge",type=int,nargs=3,default=[20000,10,16])
    a.add_argument("--consult",type=int,default=3)
    a.add_argument("--focus",type=int,nargs=6,default=[0]*6)
    a.add_argument("--strategy",type=int,choices=range(11),default=0,
                   help="Aだけ方針を指定。1=即 2=初回を見送り 3=31手まで待つ 4=温存 5=隣接K 6=解禁手から即使用 7=期限回避 8〜10=2,3,5手読み")
    a.add_argument("--policies",type=int,nargs="+",choices=range(11),help="先手と後手の方針の総当たり")
    a.add_argument("--paired-variants",action="store_true",help="同一組・席・開始の各案に同じ乱数の種を使う")
    a.add_argument("--legacy-features",action="store_true",help="以前の入力で再現試験を行う")
    a.add_argument("--full-reads",action="store_true",help="宣言時・大差判定後も読みを減らさない")
    a.add_argument("--domains",action="store_true",help="--groups の各席に専門(0,1,2)または共通(3)を指定")
    a.add_argument("--width",type=int,choices=range(2,64),default=16)
    a.add_argument("--no-pro",action="store_true")
    a.add_argument("--cpu",type=int,default=0,help="CPUだけで対局する場合のスレッド数")
    o=a.parse_args()
    if o.piece<0 or o.chunk<=0:
        a.error("piece >= 0, chunk > 0")
    if o.no_pro:
        o.pro=None
    if o.cpu and (o.cpu<1 or o.cpu>12 or o.pro or o.consult):
        a.error("CPU試験は --cpu 1〜12 --no-pro --consult 0 で指定してください")
    o.focus=[o.focus[:3],o.focus[3:]]
    series(o)


if __name__=="__main__":
    guard(main)
