"""途中保存をさらに分割。メモリを他の用途に譲るとき、同じ一部分を何度もやり直さない。"""
import json
from pathlib import Path
import time

import numpy as np


def evaluate(nets,small,offset,cache):
    from .arena import run,lib,check_stop
    flag=cache.parents[1]/"subsets.json"
    if not flag.exists():return run(nets,small,offset)
    c=json.loads(flag.read_text(encoding="utf8"))
    allowed=c.get("pieces")
    if allowed is not None and cache.stem not in allowed:
        return run(nets,small,offset)
    size=c["games"]
    if (not isinstance(size,int) or size<6 or size%6 or not small.get("paired_variants")
       or "domains" in small or "matrix" in small or len(small["rules"])!=1 or offset%6
       or not small.get("full_reads")):
        raise ValueError("分割は3開始で対応する単一案、偶数行に限ります")
    if small["n"]*3<=size:return run(nets,small,offset)
    def compute(cfg,begin):
        check_stop()
        return run(nets,cfg,begin)
    return assemble(small,offset,cache,size,Path(lib._name).name,compute)


def assemble(small,offset,cache,size,dll,compute):
    from .arena import read,save,pack
    folder=cache.parent/"subsets"/cache.stem
    pieces=[]
    lines=[]
    evals=0
    calls=np.zeros(2,np.uint64)
    for j in range(0,small["n"],size//3):
        n=min(small["n"]-j,size//3)
        begin=offset+3*j
        if n%2 or begin%6:raise ValueError("先手の割付が変わります")
        part=dict(small,n=n)
        spec=dict(part,offset=begin,dll=dll)
        file=folder/f"{begin}-{n}.npz"
        if not file.exists():
            result=compute(part,begin)
            save(file,cfg=json.dumps(spec,ensure_ascii=False),**result)
            print(time.strftime("%F %T"),"subset",cache.stem,begin,n,flush=True)
        cfg,x,seq=read(file)
        if cfg!=json.loads(json.dumps(spec)) or len(x)!=n*3 or len(seq)!=len(x):
            raise ValueError(f"再開条件 {file}")
        y=x[np.argsort(x[:,25])]
        if (not np.array_equal(y[:,25],np.arange(begin+1,begin+len(y)+1)) or
            np.any(y[:,0]) or np.any(y[:,1]!=np.arange(len(y))%3) or
            np.any(y[:,2]!=np.arange(len(y))//3%2) or
            any(len(q)<v[8]for q,v in zip(seq,x,strict=True))):
            raise ValueError(f"対局番号、開始、席、棋譜 {file}")
        with np.load(file,allow_pickle=False) as a:
            if int(a["calls"][1]) or int(a["evals"])<=0:raise ValueError("専用AIまたは探索の異常")
            evals+=int(a["evals"])
            calls+=a["calls"]
        pieces.append(x)
        lines.extend(seq)
    return dict(x=np.concatenate(pieces),evals=evals,calls=calls,**pack(lines))
