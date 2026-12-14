"""実験専用モデルを追加学習。既存の重み・棋譜バッファを上書きしない。
python -m frontier.coexist frontier.refine crownA data/arena/rounds.json --cycles 24
再開時は直近の保存から、重み、最適化器、保存済みの直近の学習例を戻す。進行中の対局は作り直す。
"""
import argparse
import json
import os
from pathlib import Path
import random
import re
import time

import numpy as np
import torch

from .arena import prepare,sha,FEATURES,VERSIONS
from .core import ROOT,guard,lib,ptr,rules
from .net import Net,fast,load,save
from .play import Runner
from .train import KEEPS,Trainer,check_stop


def checkpoint(net, out, **meta):
    temporary=out.with_suffix(".pending")
    save(net,temporary,**meta)
    temporary.replace(out)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("name")
    parser.add_argument("plan",type=Path)
    parser.add_argument("--source",default="main/check5")
    parser.add_argument("--seed",type=int,default=131381)
    parser.add_argument("--sims",type=int,default=20)
    parser.add_argument("--cycles",type=int,default=24)
    parser.add_argument("--evals",type=int,default=2020000)
    parser.add_argument("--lr",type=float,default=.000135)
    parser.add_argument("--batch",type=int,default=768)
    parser.add_argument("--reuse",type=float,default=3.)
    parser.add_argument("--scratch",nargs=2,type=int,help="新しい形のネットの段数と幅")
    parser.add_argument("--warm",type=int,default=0,help="最初の学習回数。--history なしの新規ネットは専用AIの手本だけで初期化")
    parser.add_argument("--history",action="store_true",help="過去の自己対局データも初期化に使う")
    parser.add_argument("--keep-every",type=int,default=8)
    o=parser.parse_args()
    if not re.fullmatch(r"[-_a-zA-Z0-9]+",o.name):
        raise ValueError(o.name)
    out=ROOT/"models"/"lab"/o.name
    out.mkdir(exist_ok=True,parents=True)
    src=ROOT/"models"/(o.source+".pt")
    last=out/"latest.pt"
    pop=json.loads(o.plan.read_text(encoding="utf-8-sig"))
    plan=[rules(**r) for r in pop.values()]
    spec=dict(**{k:v for k,v in vars(o).items() if k!="plan"},
              rules=pop,parent=sha(src) if not o.scratch else None)
    manifest=out/"experiment.json"
    # 既に開始した学習の途中で表現を変えない。記録のなかった学習は cycle-1。
    old=json.loads(manifest.read_text(encoding="utf8")) if manifest.exists() else None
    if old is None or "features" in old:
        spec["features"]=FEATURES if old is None else old["features"]
    for r in plan:
        r[23]=VERSIONS[spec.get("features","cycle-1")]
    if manifest.exists() and json.loads(manifest.read_text(encoding="utf8"))!=spec:
        raise ValueError("保存先は別の実験です")
    if not manifest.exists():
        tmp=manifest.with_suffix(".pending")
        tmp.write_text(json.dumps(spec,indent=2,ensure_ascii=False),encoding="utf8")
        tmp.replace(manifest)
    prepare()
    torch.manual_seed(o.seed)
    if last.exists():
        net,record=load(last)
        meta=record["progress"]
        if record["experiment"]!=sha(manifest):
            raise ValueError("条件の一致しない重みです")
    else:
        net=Net(*o.scratch) if o.scratch else load(src)[0]
        meta=dict(cycle=0,steps=0,samples=0,games=0,evals=0,teacher=0,learning=0,warm=0)
    print("start",out,{k:v for k,v in meta.items() if k!="shards"},flush=True)
    if meta["cycle"]>=o.cycles:
        snapshot=out/f"s{o.cycles:03d}.pt"
        if not snapshot.exists():
            checkpoint(net,snapshot,progress=meta,experiment=sha(manifest))
        return
    def store(name):
        training=dict(model=tr.net.state_dict(),optimizer=tr.opt.state_dict(),train_steps=tr.steps) if name=="latest" else {}
        checkpoint(tr.ema,out/(name+".pt"),progress=meta,experiment=sha(manifest),**training)
    threads=int(os.getenv("FRONTIER_THREADS","12"))
    r=Runner(3072,2,threads,seed=o.seed+meta["cycle"]*1313131,cap=2_000_000)
    book=lib.fr_new(8,1,4,9)
    lib.fr_cap(book,2_000_000)
    lib.ma_book(r.h,book)
    if o.history:
        print("履歴",lib.fr_load(r.h,str(KEEPS[0]).encode("cp932")),flush=True)
    # 学習中に GPU を譲っても、直近の自己対局をなるべく失わない。
    # 旧版の実験にはこのリストが無いため、実際に保存できたサイクルから復元する。
    recent=meta.setdefault("shards",[])
    for item in recent:
        path=out/item["file"]
        if sha(path)!=item["sha"] or lib.fr_load(r.h,str(path).encode("cp932"))!=item["n"]:
            raise ValueError("直近の学習データを復元できません")
    if not lib.fr_load(book,str(KEEPS[1]).encode("cp932")):
        raise ValueError("手本がありません")
    tr=Trainer(net,r.h,book,batch=o.batch,share=.28)
    tr.steps=meta["steps"] if o.scratch else max(600,meta["steps"])
    if last.exists() and "optimizer" in record:
        tr.net.load_state_dict(record["model"])
        tr.opt.load_state_dict(record["optimizer"])
        tr.steps=record["train_steps"]
        del record
    tr.data.n=o.seed*100003+meta["steps"]+meta.get("pending",{}).get("done",0)
    if o.warm and not (o.history or o.scratch):
        raise ValueError("warmにはhistoryまたはscratchが必要です")
    while meta["warm"]<o.warm:
        check_stop()
        n=min(400,o.warm-meta["warm"])
        loss=tr.train(n,.001 if meta["warm"]<o.warm*.7 else .00045)
        if not np.isfinite(loss).all():
            raise ValueError(loss)
        meta["warm"]+=n
        meta["steps"]+=n
        print("履歴で練習" if o.history else "専用AIの手本で練習",meta["warm"],loss,flush=True)
        store("latest")
    meta["session"]=0
    counts=np.zeros(2,np.uint64)
    deep=np.array([20000,10,16],np.float32)
    r.config(sims=o.sims,record=1,noise=1.,noise_plies=96,rand_p=.12,rand_max=6,wild=.1,
             consult=3,judge=1,what=0,effort=(2000,6,1))
    fresh=True
    for cycle in range(meta["cycle"]+1,o.cycles+1):
        check_stop()
        t=time.monotonic()
        if "pending" not in meta:
            rng=random.Random(o.seed+cycle*379711)
            jobs=[]
            for i in range(12288):
                k=rng.randrange(len(plan))
                jobs.append((plan[k],k,i%3,(i//3)%2))
            r.jobs(jobs,reset=fresh)
            fresh=False
            initial=lib.fr_total(r.h)
            start=r.evals
            nnet=fast(tr.ema)
            while r.evals-start<o.evals:
                for _ in range(8):
                    r.step([nnet])
            parked=lib.ma_settle(r.h,r.h,book,ptr(deep))
            played=r.results()
            lib.ma_count(ptr(counts))
            if counts[1]:
                raise RuntimeError(("手本のエラー",counts))
            add=lib.fr_total(r.h)-initial
            if add:
                path=out/f"replay-{cycle:03d}.bin"
                tmp=path.with_suffix(".pending")
                if lib.fr_save_recent(r.h,str(tmp).encode("cp932"),add)!=add:
                    raise RuntimeError("学習データの一時保存")
                tmp.replace(path)
                recent.append(dict(file=path.name,n=add,sha=sha(path)))
                while sum(x["n"] for x in recent[1:])>=1_700_000:
                    recent.pop(0)
            meta["pending"]=dict(cycle=cycle,done=0,n=add,games=len(played),parked=parked,
                                   teacher=int(counts[0])-meta["session"],evals=r.evals-start,
                                   ended=[int(np.sum(played[:,1]==i)) for i in range(3)],
                                   dll=Path(lib._name).name,seconds=time.monotonic()-t)
            meta["session"]=int(counts[0])
            store("latest")
            t=time.monotonic()
        d=meta["pending"]
        if cycle!=d["cycle"]:
            raise ValueError("学習途中の番号が一致しません")
        add=d["n"]
        frac=cycle/o.cycles
        lr=o.lr*min(1.,max(.22,(1-frac)*3))
        n=int(o.reuse*add/(o.batch*(1-tr.data.share)))
        loss=[]
        while d["done"]<n:
            steps=min(n-d["done"],160)
            loss=tr.train(steps,lr,recent=min(1700000,220000+meta["samples"]//3))
            if not np.isfinite(loss).all():
                raise ValueError(loss)
            d["done"]+=steps
            if d["done"]<n:
                d["seconds"]+=time.monotonic()-t
                store("latest")
                t=time.monotonic()
        dt=d["seconds"]+time.monotonic()-t
        for k,v in dict(steps=n,games=d["games"],samples=add,evals=d["evals"],
                        teacher=d["teacher"],learning=dt).items():
            meta[k]+=v
        del meta["pending"]
        meta["cycle"]=cycle
        row=dict(**{k:v for k,v in meta.items() if k!="shards"},lr=lr,seconds=round(dt,1),
                 settled=d["parked"],loss=loss,ended=d["ended"],
                 peakMB=round(torch.cuda.max_memory_reserved()/2**20),dll=d["dll"])
        store("latest")
        if not cycle%o.keep_every or cycle==o.cycles:
            store(f"s{cycle:03d}")
        with (out/"cycles.jsonl").open("a",encoding="utf8") as f:
            print(json.dumps(row),file=f)
        print(time.strftime("%F %T"),row,flush=True)
    lib.fr_free(book)


if __name__=="__main__":
    guard(main)
