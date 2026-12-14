"""各手で実際に選べた変更、見送り、以後温存のみの値の証拠を作る。"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import subprocess

import numpy as np
from deadline import AI,OUT,compile_exe
from frontier.core import State,rules,KEEP,TO,GO,REV,CHESS
from frontier.arena import STORE,read,sha
from frontier.train import low_priority


def select(o):
    rows=[]
    config=None
    sources={}
    total=0
    for path in sorted((STORE/o.tag).glob("*.npz")):
        cfg,x,lines=read(path)
        keys=list(cfg["rules"])
        if config is not None and config!=cfg["rules"][o.name]:
            raise ValueError("ルールが不一致")
        config=cfg["rules"][o.name]
        sources[path.stem]=sha(path)
        params=rules(**config)
        for r,line in zip(x,lines):
            if r[0]!=keys.index(o.name) or r[1]!=CHESS:
                continue
            total+=1
            s=State(CHESS,params)
            h=hashlib.sha256(line.tobytes()).hexdigest()[:16]
            for j,m in enumerate(line):
                if m in (KEEP,TO+REV) and s.info()["mode"]==GO and KEEP in s.moves():
                    info=s.info()
                    empty=s.board().count(".")
                    if empty<=o.left and info["ply"]+2*empty<400:
                        first=info["turn"]==0
                        result=int(r[3] if first else -r[3]) if r[4]!=9 else None
                        rows.append(dict(id=len(rows),sample=path.stem,game=int(r[25]),history=h,
                            prefix=line[:j].tolist(),side="W" if first else "B",empty=empty,
                            ply=info["ply"],local=info["phasePly"],took=bool(m!=KEEP),outcome=result))
                s.apply(m)
                if m==TO+REV:
                    break
    if not rows or not sources:
        raise ValueError("該当局面なし")
    return total,config,rows,sources


def analyze(o):
    low_priority()
    if not 5<=o.left<=12 or not 1<=o.depth<=18 or not 0<o.limit<=2000000:
        raise ValueError("範囲外")
    exe,code=compile_exe(Path(__file__).with_suffix(".cpp"))
    total,config,rows,sources=select(o)
    if o.extend:
        src=json.loads((OUT/f"tempo-{o.tag}-{o.name}-{o.left}-{o.extend}.json").read_text(encoding="utf8"))
        if src["base"]!=sources or src["config"]!=config:
            raise ValueError("先行分と一致しません")
        focus=[]
        # Aが敗北、Bが勝利、Cが敗北となり得る未解決の分岐だけをさらに追う。
        # この追加分を採った割合を全ての局面での発生率に換算しない。
        for old,now in zip(src["rows"],rows,strict=True):
            if any(old[k]!=v for k,v in now.items()):
                raise ValueError("局面の順・内容に差があります")
            b,c=old["B"]["score"],old["C"]["score"]
            if old["A"]==-1 and (b,c) in ((1,None),(None,-1)):
                focus.append(now)
        rows=focus
        if not rows:
            raise ValueError("追加探索の該当なし")
    print("eligible",len(rows),"/ games",len({(q["sample"],q["game"]) for q in rows}),"/ start",total,flush=True)
    raw=f"{o.depth} {o.limit} {o.left} "+" ".join(map(str,rules(**config)))+"\n"
    raw+="".join(f'{q["id"]} {len(q["prefix"])} '+" ".join(map(str,q["prefix"]))+"\n" for q in rows)
    worker=subprocess.run([str(exe)],input=raw,capture_output=True,text=True,check=True,timeout=5000)
    output=worker.stdout.splitlines()
    for q,res in zip(rows,output,strict=True):
        j,a,*fields=map(int,res.split())
        if j!=q["id"] or a not in (-1,0,1):
            raise ValueError("対局番号または石差が不正")
        q["A"]=a
        for k in ("B","C"):
            score,d,visited,n,*fields=fields
            q[k]=dict(score=None if score==2 else score,depth=d,visited=visited,steps=fields[:n])
            fields=fields[n:]
        if len(fields)!=1:
            raise ValueError("手の数が違います")
        q["endings"]=fields[0]
        if q["B"]["score"]==-1 and q["C"]["score"]==1:
            raise ValueError("権利の追加で敗北。証明が矛盾")
    triples=Counter((q["A"],q["B"]["score"],q["C"]["score"]) for q in rows)
    print("A/B/C",triples,"distinct R within scenes",sum(q["endings"] for q in rows))
    result=dict(base=sources,config=config,start=total,solver=code,
                conditions={k:v for k,v in vars(o).items() if v is not None},rows=rows)
    suffix="-extended-"+o.extend if o.extend else ""
    file=OUT/f"tempo-{o.tag}-{o.name}-{o.left}-{o.depth}-{o.limit}{suffix}.json"
    text=json.dumps(result,separators=(",",":"),allow_nan=False)
    if file.exists() and file.read_text(encoding="utf8")!=text:
        raise ValueError("別の結果で上書きできません")
    file.write_text(text,encoding="utf8")
    print(file)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tag",nargs="?",default="pure")
    p.add_argument("name",nargs="?",default="wave")
    p.add_argument("--depth",type=int,default=6)
    p.add_argument("--left",type=int,default=10)
    p.add_argument("--limit",type=int,default=8000)
    p.add_argument("--extend",help="深い探索の対象を選ぶ元ファイルの深さ-節上限")
    # 従来どおりの探索では未指定の項目を証明書に増やさない。
    analyze(p.parse_args())
