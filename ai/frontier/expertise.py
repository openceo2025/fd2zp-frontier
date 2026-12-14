"""同じ重みから、手本の内訳だけを変える。読む回数を増やす実験とは独立。"""
import argparse
from pathlib import Path
import json
import re
import time
import numpy as np
import torch

from .arena import prepare,sha
from .core import ROOT,lib,guard
from .net import load
from .refine import checkpoint
from .train import Trainer,check_stop,KEEPS


def bucket(size):
    h=lib.fr_new(4,1,3,107)
    lib.fr_cap(h,size)
    return h


def teachers(mode):
    """どの生徒にも90万例。対照は30万例ずつ。"""
    book=bucket(900_000)
    for k in (range(3) if mode==3 else (mode,)):
        check_stop()
        n=300_000 if mode==3 else 900_000
        buf=bucket(n)
        try:
            size=lib.fr_load_mode(buf,str(KEEPS[1]).encode("cp932"),k)
            if size<n or lib.fr_move(book,buf)!=n:
                raise RuntimeError(("手本不足",mode,k,size))
        finally:
            lib.fr_free(buf)
    if lib.fr_size(book)!=900_000:
        raise RuntimeError("教師数が不一致")
    return book


def learn(o,out,src,spec,own,m):
    name=("chess","go","reversi","mixed")[m]
    final=out/(name+".pt")
    temp=out/(name+"-resume.pt")
    if final.exists():
        return
    check_stop()
    torch.manual_seed(o.seed)
    net,record=load(temp if temp.exists() else src)
    book=teachers(m)
    try:
        t=Trainer(net,own,book,batch=o.batch,share=o.share)
        t.steps=600
        step=0
        if temp.exists():
            if record["spec"]!=spec:
                raise ValueError("違う手本です")
            t.net.load_state_dict(record["raw"])
            t.opt.load_state_dict(record["optimizer"])
            step=record["trained"]
            t.steps+=step
        t.data.n=o.seed*100003+step
        while step<o.steps:
            check_stop()
            chunk=min(200,o.steps-step)
            loss=t.train(chunk,o.lr)
            if not np.isfinite(loss).all():
                raise ValueError(loss)
            step+=chunk
            checkpoint(t.ema,temp,trained=step,raw=t.net.state_dict(),optimizer=t.opt.state_dict(),spec=spec)
            print(time.strftime("%F %T"),name,step,loss[:2],flush=True)
        checkpoint(t.ema,final,trained=step,spec=spec,teacher=name)
    finally:
        lib.fr_free(book)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("name")
    p.add_argument("--source",default="seed-b/s040")
    p.add_argument("--steps",type=int,default=2400)
    p.add_argument("--batch",type=int,default=768)
    p.add_argument("--seed",type=int,default=779313)
    p.add_argument("--lr",type=float,default=.00012)
    p.add_argument("--share",type=float,default=.65)
    o=p.parse_args()
    if not re.fullmatch(r"[-_a-zA-Z0-9]+",o.name):
        raise ValueError(o.name)
    root=ROOT/"models"/"lab"
    out=root/o.name
    src=root/(o.source+".pt")
    if not src.resolve().is_relative_to(root.resolve()) or src.parent==out:
        raise ValueError("親の重み")
    out.mkdir(exist_ok=True,parents=True)
    prepare()
    _,record=load(src,"cpu")
    shards=record["progress"]["shards"]
    spec=dict(**vars(o),base=sha(src),shards=shards)
    manifest=out/"study.json"
    if manifest.exists() and json.loads(manifest.read_text(encoding="utf8"))!=spec:
        raise ValueError("別の実験です")
    if not manifest.exists():
        tmp=manifest.with_suffix(".pending")
        tmp.write_text(json.dumps(spec,indent=2),encoding="utf8")
        tmp.replace(manifest)
    own=bucket(1_700_000)
    try:
        for shard in shards:
            path=src.parent/shard["file"]
            if not path.resolve().is_relative_to(src.parent.resolve()) or sha(path)!=shard["sha"]:
                raise ValueError("対局例が一致しません")
            if lib.fr_load(own,str(path).encode("cp932"))!=shard["n"]:
                raise ValueError("対局例が欠損")
        if lib.fr_size(own)<100_000:
            raise ValueError("共通の自己対局例が少なすぎます")
        for i in range(4):
            learn(o,out,src,sha(manifest),own,i)
    finally:
        lib.fr_free(own)


if __name__=="__main__":
    guard(main)
