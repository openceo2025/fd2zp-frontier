"""E3の同一着手で即行使、温存、31手待ち、不使用、自由な着手を比較する。"""
import argparse
import json
from pathlib import Path

import numpy as np

from .arena import ROOT, prepare, read, save, sha, verify
from .core import KEEP, TO, PASS, State, rules, lib
from .design import even, window
from .material import sources, data, cases
from .measure import C
from .narrow import run_net, verify_policy
from .net import fast, load
from .pressure import WEIGHTS
from .train import check_stop


BASE = ROOT/"data"/"late"
REPORT = ROOT/"reports"/"frontier-next"
MODELS = ("a50","b52")
SPEC = {"e3":even()["even3"], "b1":window()["wave"]}
COUNTS = ((366,51),(1031,426),(673,296))


def position(line, off, ply, m, rule):
    """元の着手の直前まで再生。E3で増えた確認はすべて見送る。"""
    s = State(m,rules(**SPEC[rule]))
    prefix = []
    for j,token in enumerate(line[:off]):
        move = int(token)
        if move > PASS:
            continue
        if move not in s.moves():
            raise ValueError("以前の着手を再現できません")
        s.apply(move)
        prefix.append(move)
        change = int(line[j+1]) if line[j+1]>=KEEP else KEEP
        if s.info()["stage"] == 1:
            if change not in s.moves():
                raise ValueError("宣言不可")
            s.apply(change)
            prefix.append(change)
        elif change != KEEP:
            raise ValueError("宣言が消えました")
    info = s.info()
    move = int(line[off])
    if (info["stage"]!=0 or info["phase"]!=2 or info["phasePly"]!=ply-1
            or move>PASS or move not in s.moves()):
        raise ValueError("対象手番")
    s.apply(move)
    target = TO+(m+2)%3
    if rule=="e3":
        if s.info()["stage"]!=1 or set(s.moves())!={KEEP,target}:
            raise ValueError(("選択不可",s.info(),s.moves()))
        turn = [move,KEEP]
        branches = dict(A=[move,target],B=turn)
        if ply<=15:
            branches["L"] = turn
        branches.update(H=turn,F=[])
    else:
        if s.info()["stage"]!=0 or prefix!=line[:off].tolist():
            raise ValueError("β1の再現")
        branches = dict(B=[move],F=[])
    return dict(start=m, actor=info["turn"], prefix=prefix, branches=branches)


def draw():
    v = sources()
    _,_,g,x,size = data(1,True)
    ids = np.repeat(np.arange(len(size)),size)
    exclude = set()
    for model in ("a50","b40"):
        p = REPORT/f"transfer-e3-{model}.json"
        exclude.update(json.loads(p.read_text(encoding="utf8"))["sources"])
    if len(v)!=4828 or len(exclude)!=30:
        raise ValueError(("棋譜の出所",len(v),len(exclude)))
    rng = np.random.default_rng(521713)
    group = {"e3":[],"b1":[]}
    available = cases(x,"played")["even3"] & ~np.isin(ids,list(exclude))
    for m in range(3):
        ok = available & (g[ids,1]==m)
        def first(cond):
            found = {}
            for idx in np.flatnonzero(ok & cond):
                found.setdefault(int(ids[idx]),idx)
            return found
        early = first((x[:,0]>=3)&(x[:,0]<=15))
        late = first(x[:,0]>=31)
        for paired,pool in enumerate((early.keys()-late.keys(),early.keys()&late.keys())):
            if len(pool)!=COUNTS[m][paired]:
                raise ValueError(("抽出母数",m,paired,len(pool)))
            for key in rng.choice(sorted(pool),48,replace=False):
                key = int(key)
                _,line = v[key]
                for idx in ([early[key],late[key]] if paired else [early[key]]):
                    ply,margin,off = map(int,x[idx,[0,1,4]])
                    for rule in (("e3","b1") if ply<=15 else ("e3",)):
                        r = position(line,off,ply,m,rule)
                        group[rule].append(dict(r,key=key,paired=paired,ply=ply,margin=margin))
    return group

def play(name,groups,verify_only=False):
    path = ROOT/"models"/(WEIGHTS[name]+".pt")
    net = None
    meta = dict(cpu=2,sims=64,seed=1693721,model=name,sha=sha(path),
                dll=Path(lib._name).name,features="cycle-2")
    results,hashes = [],{}
    for label,records in groups.items():
        for offset in range(0,len(records),24):
            check_stop()
            part = records[offset:offset+24]
            cfg = dict(meta,rule=SPEC[label],offset=offset,records=part)
            dest = BASE/name/f"{label}-{offset:03d}.npz"
            if not dest.exists():
                if verify_only:
                    raise FileNotFoundError(dest)
                if net is None:
                    net = fast(load(path,"cpu")[0],False)
                save(dest,cfg=json.dumps(cfg),**run_net(cfg,part,net))
            hashes[dest.name] = sha(dest)
            settings,rows,lines = read(dest)
            if settings!=cfg:
                raise ValueError("保存条件")
            i = 0
            for r in part:
                vals,times,choices = {},{},{}
                for k in r["branches"]:
                    row,line = rows[i],lines[i]
                    a_first = r["actor"]==int(r["start"]!=0)
                    if (row[C["job"]]!=i or row[C["start"]]!=r["start"] or row[C["a_first"]]!=a_first):
                        raise ValueError("選手の席順")
                    verify(SPEC[label],row,line)
                    verify_policy(rules(**SPEC[label]),r,line,k)
                    n = len(r["prefix"])
                    rest = line[n:]
                    choices[k] = int(rest[0])
                    at = np.flatnonzero(rest>=TO)
                    if len(at)>1:
                        raise ValueError("宣言回数")
                    times[k] = r["ply"]-1+int((rest[:at[0]]<=PASS).sum()) if len(at) else None
                    if k in ("A","B") and (times[k]==r["ply"])!=(k=="A"):
                        raise ValueError("今切る指定")
                    if row[C["reason"]]==9:
                        vals[k] = None
                    else:
                        vals[k] = .5+.5*float(row[C["result"]])*(1 if a_first else -1)
                    i += 1
                info = {k:r[k] for k in ("key","start","paired","ply","margin")}
                results.append(dict(info,rule=label,score=vals,times=times,moves=choices))
            if i!=len(rows) or i!=len(lines):
                raise ValueError("余分な棋譜")
            print(name,label,offset+len(part),len(records),flush=True)
    return dict(meta=meta,hashes=hashes,results=results)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--verify",action="store_true")
    p.add_argument("--report",action="store_true")
    a = p.parse_args()
    prepare(2)
    groups = draw()
    games = {name:play(name,groups,a.verify) for name in MODELS}
    if a.report:
        out = REPORT/"late-games.json"
        out.write_text(json.dumps(games,allow_nan=False),encoding="utf8")


if __name__=="__main__":
    main()
