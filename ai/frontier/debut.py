"""初手の全列挙と、候補に対する後手の全応手。初手の勝率と混ぜない。"""
import argparse
import json
import os
from pathlib import Path
import re
import time

import numpy as np

from .arena import FEATURES, VERSIONS, STORE, read, save, pack, sha, verify, prepare
from .core import ROOT, State, guard, rules, ptr, PASS, KEEP, TO, lib
from .measure import C
from .net import fast, load
from .play import Runner
from .train import check_stop

DIR=ROOT/"data"/"debut"
EVIDENCE=ROOT/"reports"/"frontier-next"
NAMES=("chess","go","reversi")


def notation(code):
    m=code[0]
    sq=lambda i:"abcdefgh"[i&7]+str(1+(i>>3&7))
    if m==PASS:
        name="pass"
    elif m&0x8000:
        name="KQRBNP"[m>>6&7]+"@"+sq(m)
    else:
        name=sq(m)+sq(m>>6)
    if len(code)>1 and code[1]!=KEEP:
        name+="→"+NAMES[code[1]-TO]
    return name


def moves(s):
    """手を指した後の宣言も画面上では同じ1手。パス、変更なし、強制変更も含める。"""
    if s.info()["stage"]!=0:
        raise ValueError("着手前の局面が必要")
    out=[]
    for mv in sorted(map(int,s.moves())):
        t=s.copy()
        t.apply(mv)
        if t.info()["stage"]==1:
            out.extend([[mv,k] for k in sorted(map(int,t.moves()))])
        else:
            out.append([mv])
    if len({tuple(m) for m in out})!=len(out) or not out:
        raise ValueError("空または重複")
    return out


def enumerate_jobs(variants,reply=None):
    rows=[]
    for key,params in variants.items():
        for mode,start in enumerate(NAMES):
            source=State(mode,rules(**params))
            first=moves(source)
            book=reply[key][start] if reply is not None else [[]]
            if len({tuple(line) for line in book})!=len(book) or not book:
                raise ValueError("固定した初手が空または重複")
            for parent in book:
                pos=source.copy()
                if parent:
                    if parent not in first:
                        raise ValueError("初手が一致しない")
                    for a in parent:
                        pos.apply(a)
                for code in [[]]+(moves(pos) if parent else first):
                    rows.append([key,mode,parent,code])
    return rows


def run(cfg,items,net):
    p={k:rules(**r) for k,r in cfg["rules"].items()}
    for ru in p.values():
        ru[23]=VERSIONS[cfg["features"]]
    n=len(items)
    before=np.zeros(2,np.uint64)
    lib.ma_count(ptr(before))
    if cfg["cpu"]:
        from .cpuarena import CpuRunner
        player=CpuRunner(min(192,n),min(cfg["cpu"],4),cfg["seed"])
    else:
        player=Runner(2*min(1536,max(96,(n+1)//2)),2,int(os.getenv("FRONTIER_THREADS",12)),cfg["seed"])
    lib.fr_research(player.h,cfg["seed"])
    lib.fr_full_reads(player.h,cfg["full_reads"])
    player.config(sims=cfg["sims"],m=cfg["width"],noise_plies=0,noise=0,
                  consult=3 if cfg["pro"] else 0,effort=(2000,6,1),judge=3 if cfg["pro"] else 0,
                  keep=1,nets=(0,0),max_ply=0)
    player.jobs([(p[k],i,m,1) for i,(k,m,_,_) in enumerate(items)],loop=False)
    prefixes=[a+b for _,_,a,b in items]
    player.prefixes(prefixes,range(cfg["offset"]+1,cfg["offset"]+n+1),[-1]*n)
    x=player.run_all([net],log=160)
    if cfg["pro"]:
        x=player.verdicts(x,effort=(20000,10,16),play=(5000,8,4))
    else:
        x[:,C["judged"]]=np.nan
    after=np.zeros(2,np.uint64)
    lib.ma_count(ptr(after))
    if after[1]!=before[1]:
        raise ValueError("専用AIの失敗")
    order=np.argsort(x[:,C["job"]])
    x=x[order]
    if not np.array_equal(x[:,C["job"]],np.arange(n)):
        raise ValueError("欠測")
    lines=[player.line(int(j)) for j in order]
    for i,(row,game) in enumerate(zip(x,lines)):
        if (row[1]!=items[i][1] or row[2]<=0 or game[:len(prefixes[i])].tolist()!=prefixes[i]):
            raise ValueError(("初手または先後が不一致",i,row[:3],items[i]))
        verify(cfg["rules"][items[i][0]],row,game)
    return dict(x=x,calls=after-before,evals=player.evals,**pack(lines))


def read_games(tag):
    folder=DIR/tag
    plan=json.loads((folder/"plan.json").read_text(encoding="utf8"))
    if plan.get("book")=="three-pawns":
        from .pawns import enumerate_pawns
        jobs,_=enumerate_pawns(plan["rules"])
    else:
        jobs=enumerate_jobs(plan["rules"],plan["reply"])
    if plan["items"]!=jobs:
        raise ValueError("合法手の網羅性")
    spec=None
    x=[]
    games=[]
    checks={}
    for path in sorted(folder.glob("*.npz")):
        cfg,rows,lines=read(path)
        checks[path.name]=sha(path)
        base={k:v for k,v in cfg.items() if k not in ("n","offset","seconds")}
        if cfg["plan"]!=sha(folder/"plan.json") or cfg["offset"]!=len(games) or len(lines)!=cfg["n"]:
            raise ValueError("探索計画と棋譜が不一致")
        if spec is not None and spec!=base:
            raise ValueError("複数条件の混在")
        spec=base
        x.append(rows)
        games.extend(lines)
    if len(games)!=len(plan["items"]):
        raise ValueError(("未完成の実験",tag,len(games),len(plan["items"])))
    return plan,spec,checks,np.vstack(x),games


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--variants",type=Path,default=STORE/"hands.json")
    kind=p.add_mutually_exclusive_group()
    kind.add_argument("--reply",type=Path,help="debut_reportで選んだ対策試験の初手")
    kind.add_argument("--three-pawns",action="store_true",help="白f4・b4・g4に対する黒の全応手を調べる")
    p.add_argument("--net",default="lab/seed-b/s040")
    p.add_argument("--sims",type=int,default=16)
    p.add_argument("--width",type=int,default=16)
    p.add_argument("--pro",action="store_true")
    p.add_argument("--full-reads",action="store_true")
    p.add_argument("--seed",type=int,default=723653)
    p.add_argument("--per",type=int,default=3000)
    p.add_argument("--cpu",type=int,default=0)
    o=p.parse_args()
    if not re.fullmatch(r"[-a-zA-Z0-9_]+",o.tag) or o.per<1 or not 2<=o.width<=63:
        p.error("試験名または件数に問題があります")
    if not 0<=o.cpu<=6 or (o.cpu and o.pro) or o.sims<=0 or o.seed<=0:
        p.error("探索条件が不正")
    prepare(o.cpu)
    ruleset=json.loads(o.variants.read_text(encoding="utf-8-sig"))
    reply=None
    if o.reply is not None:
        targets=json.loads(o.reply.read_text(encoding="utf8"))
        if targets["rules"]!=ruleset:
            raise ValueError("別のルールの候補")
        reply=targets["selected"]
    if o.three_pawns:
        from .pawns import enumerate_pawns
        items,_=enumerate_pawns(ruleset)
    else:
        items=enumerate_jobs(ruleset,reply)
    netpath=ROOT/"models"/(o.net+".pt")
    folder=DIR/o.tag
    folder.mkdir(parents=True,exist_ok=True)
    job=dict(rules=ruleset,reply=reply,source=sha(o.reply) if o.reply else None,items=items)
    if o.three_pawns:
        job["book"]="three-pawns"
    plan=folder/"plan.json"
    if plan.exists():
        if job!=json.loads(plan.read_text(encoding="utf8")):
            raise ValueError("実験計画が変更された")
    else:
        pending=plan.with_suffix(".pending")
        pending.write_text(json.dumps(job,separators=(",",":")),encoding="utf8")
        pending.replace(plan)
    model=fast(load(netpath,"cpu" if o.cpu else "cuda")[0],half=not o.cpu)
    base=dict(model=o.net,checksum=sha(netpath),sims=o.sims,pro=o.pro,width=o.width,seed=o.seed,
              full_reads=o.full_reads,cpu=o.cpu,rules=ruleset,features=FEATURES,
              plan=sha(plan),dll=Path(lib._name).name,per=o.per)
    for i in range(0,len(items),o.per):
        check_stop()
        chunk=items[i:i+o.per]
        path=folder/f"{i:06d}.npz"
        cfg=dict(**base,offset=i,n=len(chunk))
        if path.exists():
            old=read(path)[0]
            if any(old[k]!=v for k,v in cfg.items()):
                raise ValueError("試験条件が変更された")
            continue
        print(time.strftime("%F %T"),o.tag,i,len(items),flush=True)
        start=time.monotonic()
        result=run(cfg,chunk,model)
        cfg["seconds"]=time.monotonic()-start
        save(path,cfg=json.dumps(cfg,separators=(",",":")),**result)
    _,_,_,x,lines=read_games(o.tag)
    print(o.tag,"checked",len(lines),"cut",int((x[:,4]==9).sum()),flush=True)


if __name__=="__main__":
    guard(main)
