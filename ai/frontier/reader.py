"""学習なしの少数候補探索で、どの手数で気付けるかを測る。正解は独立に求める。"""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import time

import numpy as np

from .arena import read, save, sha, STORE
from .core import KEEP, TO, ROOT, State, ptr, rules
from .evidence import store
from .force import K, proof_library, scan
from .train import low_priority, check_stop

DATA = ROOT/"data"/"reader"
TEMPO = ROOT/"data"/"proof"/"tempo-pure-wave-11-12-70000.json"
DEFENSE = ROOT/"data"/"parry"/"pure-wave"/"plan.json"
DEPTHS = (2, 3, 5)
WIDTH = 6


def fingerprint():
    return hashlib.sha256(b"".join(p.read_bytes() for p in (
        ROOT/"proof/reader.cpp", ROOT/"engine/rules.hpp"))).hexdigest()


@lru_cache(maxsize=1)
def library():
    lib = proof_library("reader", fingerprint())
    p, i = ct.c_void_p, ct.c_int
    lib.reader_rank.argtypes = [p, i, p, i, i, i, p, i]
    lib.reader_rank.restype = i
    lib.reader_match.argtypes = [p, i, p, i, i, i, i, i, ct.c_uint, p, i]
    lib.reader_match.restype = i
    return lib


def params(ru, start, line):
    if not (ru.dtype == np.float32 and ru.shape == (24,) and ru.flags.c_contiguous):
        raise ValueError("設定の形式")
    if start not in range(3) or len(line)>800 or any(not 0 <= x <= 65535 for x in line):
        raise ValueError("解析できない棋譜")
    return np.ascontiguousarray(line,dtype=np.uint16)


def rank(ru, start, line, depth, width=WIDTH):
    seq = params(ru, start, line)
    data = np.zeros(193, np.int32)
    n = library().reader_rank(ptr(ru), start, ptr(seq), len(seq), depth, width, ptr(data), data.size)
    if n<=0:
        raise ValueError(("指し手を探せません", n, start, len(line), depth))
    return int(data[0]), data[1:1+n*4].reshape(-1,4).tolist()


def match(ru, start, line, first, second, width, varied, seed):
    seq = params(ru, start, line)
    data = np.zeros(808, np.int32)
    n = library().reader_match(ptr(ru), start, ptr(seq), len(seq), first, second, width,
                               varied, seed, ptr(data), data.size)
    if n<=0:
        raise ValueError(("対局を進められません", n, start, len(line), first, second))
    return data[:8].tolist(), data[8:8+n].tolist()


def decision(ru, r):
    out = {}
    for d in (0,)+DEPTHS:
        work, choices = rank(ru, 0, r["prefix"], d)
        if {k[1] for k in choices}!={KEEP, TO+2} or len(choices)!=2:
            raise ValueError("宣言できない局面")
        signed = choices[0][-1]-choices[1][-1]
        out[str(d)] = dict(change=choices[0][1]!=KEEP, visited=work, tie=signed==0,
                           delta=signed if choices[0][1]!=KEEP else -signed)
    return dict(id=r["id"], history=r["history"], game=[r["sample"], r["game"]],
                took=bool(r["took"]), answer=r["A"]==1, estimates=out)


def selected():
    doc = json.loads(TEMPO.read_text(encoding="utf-8"))
    return rules(**doc["config"]), [r for r in doc["rows"]
            if (r["A"],r["B"]["score"]) in ((1,-1),(-1,1))]

def tactical_sets(ru):
    """実戦の初機会と同じファイル・開始・段階・手番で、最も近い手数の対照を1対1で取る。"""
    from .force import DIR as folder, fingerprint as oracle
    raw = json.loads(DEFENSE.read_text(encoding="utf-8"))
    if not np.array_equal(rules(**raw["rules"]["wave"]),ru):
        raise ValueError("対象ルールが異なります")
    groups = defaultdict(list)
    for r in raw["records"]:
        groups[r["file"]].append(r)
    for p, rows in sorted(groups.items()):
        path = STORE/"pure"/p
        cfg,x,lines = read(path)
        if raw["files"][p]!=sha(path) or not np.array_equal(rules(**cfg["rules"]["wave"]), ru):
            raise ValueError("棋譜が異なります")
        with np.load(folder/"pure"/"wave"/(path.stem+"-full.npz"),allow_pickle=False) as z:
            if str(z["digest"])!=oracle()+raw["files"][p]:
                raise ValueError("元の検算が古い")
            table = z["block"]
        bucket = defaultdict(list)
        known = {}
        for row in table:
            get = lambda k:int(row[K[k]])
            j,i = get("game"),get("decision")
            if get("force"):
                known.setdefault(j,(get("ply"),get("phase"),get("who"),i,get("hit"),get("used")))
            else:
                bucket[int(x[j,1]),get("phase"),get("who")].append((get("ply"),j,i,get("used")))
        for rec in rows:
            j,i,start = rec["game"], rec["token"], rec["start"]
            ply,phase,who,idx,hit,used = known[j]
            if idx!=i or int(x[j,1])!=start or rec["actor"]!=1-who:
                raise ValueError("元の着手と不一致")
            line = lines[j].tolist()
            paired = bucket[start,phase,who]
            ctrl = None
            if paired:
                z = min(range(len(paired)), key=lambda k:(abs(paired[k][0]-ply),paired[k][1]==j,k))
                step,c,t,played = paired.pop(z)
                ctrl = dict(sample=p, game=c, start=start, ply=step, prefix=lines[c][:t].tolist(),
                            change=bool(played), hit=False)
            yield (dict(sample=p, game=j, start=start, ply=ply, prefix=line[:i],
                        change=bool(used), hit=bool(hit)), ctrl, rec["result"])


def defend(ru, start, prefix, who, action):
    """相手の次のリバーシ着手を含む3手詰め、または先にチェスへ入った直後の1手詰めを回避。"""
    from .parry import threatening
    s = State(start,ru)
    how = prefix+[x for x in action[:2] if x>=0]
    for x in how:
        s.apply(x)
    info = s.info()
    if info["stage"]==2:
        return info["winner"] in (who,2)
    if info["turn"]==who or info["stage"]!=0:
        raise ValueError("守りの後の手番")
    if info["mode"]==2:
        return not threatening(ru,start,how,s)
    if info["mode"]!=0:
        raise ValueError("チェスに入っていません")
    for mv in s.moves():
        t = s.copy()
        t.apply(mv)
        if t.info()["reason"]==2:
            return False
    return True


def examine(ru, triplet):
    item, ctrl, result = triplet
    prefix, start = item["prefix"],item["start"]
    answers = {}
    # 探索で候補を決定してから、候補の正否を別の全幅探索で照合。
    def wins(a):
        if a[1]!=TO:
            return False
        if a[0] not in answers:
            proof = scan(ru,start,prefix+a[:2],False)
            if not len(proof) or proof[-1,K["decision"]]!=len(prefix) or not proof[-1,K["force"]]:
                raise ValueError("攻めの正解が一致しません")
            answers[a[0]] = bool(proof[-1,K["hit"]])
        return answers[a[0]]

    def label(base):
        return {k:v for k,v in base.items() if k!="prefix"}

    row = dict(attack=label(item), control=label(ctrl) if ctrl else None, defense=result, estimates={})
    saved = {}
    if result!="no_turn":
        n = len(prefix)-1-int(prefix[-1]>=KEEP)
        state = State(start,ru)
        for x in prefix[:n]:
            state.apply(x)
        who = state.info()["turn"]
        def avoids(a):
            k = tuple(a[:2])
            if k not in saved:
                saved[k] = defend(ru,start,prefix[:n],who,a)
            return saved[k]
    for d in DEPTHS:
        nodes, options = rank(ru,start,prefix,d)
        v = options[0]
        estimate = dict(visited=nodes, action=v[:2], change=v[1]==TO,
                        hit=wins(v), short=any(map(wins,options)), high=v[-1]>=30000)
        if ctrl:
            _,other = rank(ru,start,ctrl["prefix"],d)
            estimate["control"] = dict(change=other[0][1]==TO,
                                       high=other[0][1]==TO and other[0][-1]>=30000)
        if result!="no_turn":
            work,guard = rank(ru,start,prefix[:n],d)
            estimate["guard"] = dict(visited=work, action=guard[0][:2], success=avoids(guard[0]),
                                     short=any(map(avoids,guard)), change=guard[0][1]==TO)
            if result=="no_defense" and estimate["guard"]["short"]:
                raise ValueError("防御の証明と矛盾")
        row["estimates"][str(d)] = estimate
    return row

def score_tempo(rows):
    def scores(true,guess):
        nA=sum(true)
        nB=len(true)-nA
        a=sum(t and g for t,g in zip(true,guess))
        b=sum(not t and not g for t,g in zip(true,guess))
        return dict(correct=a+b,n=len(true),accuracy=(a+b)/len(true),
                    change=[a,nA],hold=[b,nB],balanced=(a/nA+b/nB)/2 if nA*nB else None)
    true=[r["answer"] for r in rows]
    out=dict(always=scores(true,[True]*len(true)),recorded=scores(true,[r["took"] for r in rows]))
    before=None
    for d in ("0","2","3","5"):
        values=[r["estimates"][d] for r in rows]
        now=[r["change"] for r in values]
        out[d]=dict(scores(true,now),ties=sum(r["tie"] for r in values),
                    visited=int(np.median([r["visited"] for r in values])))
        if before is not None:
            out[d]["new"]=sum(t==q and p!=q for t,p,q in zip(true,before,now))
            out[d]["lost"]=sum(t!=q and p!=q for t,p,q in zip(true,before,now))
        before=now
    return out


def score_tactics(rows):
    pick = [r for r in rows if r["control"]]
    guards = [r for r in rows if r["defense"] in ("stay","preempt")]
    out=dict(n=len(rows), defense=len(guards), categories=dict(Counter(r["defense"] for r in rows)),
             controls=len(pick), distances=dict(Counter(abs(r["attack"]["ply"]-r["control"]["ply"])
                                                         for r in pick)),
             original=dict(change=sum(r["attack"]["change"] for r in rows),
                           hit=sum(r["attack"]["hit"] for r in rows),
                           control=sum(r["control"]["change"] for r in pick)))
    prev=None
    for d in map(str,DEPTHS):
        est = [r["estimates"][d] for r in rows]
        control=[r["estimates"][d]["control"] for r in pick]
        defense=[r["estimates"][d]["guard"] for r in guards]
        row=dict(change=sum(e["change"] for e in est), hit=sum(e["hit"] for e in est),
                 short=sum(e["short"] for e in est), visited=int(np.median([e["visited"] for e in est])),
                 control=sum(e["change"] for e in control), high_control=sum(e["high"] for e in control),
                 high_change=sum(e["high"] and e["change"] for e in est),
                 high_hit=sum(e["high"] and e["hit"] for e in est),
                 block=sum(e["success"] for e in defense), guard_short=sum(e["short"] for e in defense),
                 preempt=sum(e["success"] and e["change"] for e in defense))
        if prev:
            for key,seq,last,attr in (("attack",est,prev[0],"hit"),("defense",defense,prev[1],"success")):
                row[key+"_new"]=sum(b[attr] and not a[attr] for a,b in zip(last,seq))
                row[key+"_lost"]=sum(a[attr] and not b[attr] for a,b in zip(last,seq))
        prev=est,defense
        out[d]=row
    return out


def puzzles(threads, report):
    ru, rows=selected()
    check_stop()
    library()
    t=time.time()
    tempo=[decision(ru,r) for r in rows]
    situations=list(tactical_sets(ru))
    print("exact samples",len(tempo),len(situations),flush=True)
    with ThreadPoolExecutor(threads) as pool:
        tactical=list(pool.map(lambda a: examine(ru,a),situations))
    unique={}
    by_game={}
    for r in tempo:
        unique.setdefault(r["history"],r)
        by_game.setdefault(tuple(r["game"]),r)
    result=dict(width=WIDTH, source=[sha(TEMPO),sha(DEFENSE)],reader=fingerprint(),
                changes=score_tempo(tempo), unique=score_tempo(list(unique.values())),
                first=score_tempo(list(by_game.values())),
                tactics=score_tactics(tactical),
                go=score_tactics([r for r in tactical if r["attack"]["start"]==1]),
                reversi=score_tactics([r for r in tactical if r["attack"]["start"]==2]))
    if report:
        DATA.mkdir(exist_ok=True,parents=True)
        obj=json.dumps(dict(tempo=tempo,tactical=tactical,summary=result),separators=(",",":"))
        path=DATA/("examples-"+fingerprint()[:12]+".json")
        if path.exists() and path.read_text(encoding="utf8")!=obj:
            raise ValueError("再現できません")
        path.write_text(obj,encoding="utf8")
        store("reader-example",result)
    print("seconds", round(time.time()-t,1))
    for k,s in result["changes"].items():
        print(k,s["correct"],s["change"],s["hold"],round(s["balanced"],4))
    for k in ("tactics","go","reversi"):
        s=result[k]
        print(k,s["n"],s["defense"],s["original"]["hit"],
              [[s[d][q] for q in ("hit","short","block","guard_short","control")] for d in ("2","3","5")])
    return result

def game_seed(seed,start,first,second,index):
    return seed + 1000000*start + 100000*first + 10000*second + index


def complete(ru,start,first,second,seed):
    info,line=match(ru,start,[],first,second,WIDTH,10,seed)
    winner,reason,ply,final,phases,t1,t2,nodes=info
    score=0.5 if winner==2 else float(winner==int(start!=0))
    return [start,first,second,score,reason,ply,final,phases,t1,t2,nodes,seed],line


def replay(ru,row,line):
    start,first,second,score,reason,ply,final,phases,t1,t2,nodes,seed=row
    t=State(int(start),ru)
    counts=[0,0,0]
    for move in line:
        if move not in t.moves():
            raise ValueError(("違法手",move,t.info(),seed))
        if move<KEEP:
            counts[t.info()["phase"]-1]+=1
        t.apply(move)
    i=t.info()
    if ([i["stage"],i["reason"],i["ply"],i["mode"],i["phase"]]!=[2,reason,ply,final,phases]
            or counts[:2]!=[t1,t2] or sum(counts)!=ply):
        raise ValueError(("終局が一致しません",i,row,counts))
    points=.5 if i["winner"]==2 else float(i["winner"]==i["first"])
    if points!=score:
        raise ValueError("勝者が違います")


def project(x):
    return dict(n=len(x), first=[float(x[x[:,0]==i,3].mean()) for i in range(3)],
                finals=[float(np.mean(x[:,6]==i)) for i in range(3)],
                switches=[float(np.mean(x[:,7]==i)) for i in (1,2,3)],
                draw=float(np.mean(x[:,3]==.5)), median=[float(np.median(x[x[:,0]==i,5])) for i in range(3)],
                first_move_change=[float(np.mean(x[x[:,0]==i,8]==1)) for i in range(3)],
                limit=int((x[:,4]==9).sum()))


def league(tag,specs,n,seed,threads,report):
    from .arena import pack
    check_stop()
    library()
    result=dict(reader=fingerprint(),width=WIDTH,n=n,seed=seed,noise=10,depths=DEPTHS,results={})
    base=DATA/tag
    for name, spec in specs.items():
        ru=rules(**spec)
        begin=time.time()
        allrows=[]
        details={}
        distinct=set()
        for a in DEPTHS:
            for b in DEPTHS:
                check_stop()
                path=base/(name+"-"+str(a)+"-"+str(b)+".npz")
                cfg=dict(version=fingerprint(), rules=spec, width=WIDTH, first=a, second=b, varied=10,n=n,seed=seed)
                jobs=[(s,game_seed(seed,s,a,b,i)) for s in range(3) for i in range(n)]
                if not path.exists():
                    with ThreadPoolExecutor(threads) as pool:
                        games=list(pool.map(lambda v:complete(ru,v[0],a,b,v[1]),jobs))
                    save(path,cfg=json.dumps(cfg),x=np.array([g[0] for g in games]),**pack([g[1] for g in games]))
                desc,x,lines=read(path)
                if desc!=cfg or len(x)!=3*n or len(lines)!=len(x):
                    raise ValueError(("対局の条件が違います",path))
                for (start,v),row,line in zip(jobs,x,lines):
                    if row[0]!=start or row[-1]!=v or row[1]!=a or row[2]!=b:
                        raise ValueError("座席が違います")
                    replay(ru,row,line)
                    stop=next((k for k in range(min(20,len(line))) if sum(line[:k+1]<KEEP)==10),len(line)-1)
                    cut=stop+1
                    if cut<len(line) and line[cut]>=KEEP:
                        cut+=1
                    distinct.add((start,line[:cut].tobytes()))
                allrows.append(x)
                row=project(x)
                details[str(a)+str(b)]=row
                print(name,a,b,round(time.time()-begin,1),np.round(100*np.array(row["first"]),2),flush=True)
        x=np.concatenate(allrows)
        advantage={}
        for a in DEPTHS:
            for b in DEPTHS:
                if a<=b:
                    continue
                advantage[str(a)+str(b)]=[
                    (details[str(a)+str(b)]["first"][i]+1-details[str(b)+str(a)]["first"][i])/2
                    for i in range(3)]
        result["results"][name]=dict(
            spec=spec, all=project(x), equal=project(x[x[:,1]==x[:,2]]),
            openings=[sum(k==i for k,p in distinct) for i in range(3)],
            by_depth=details, deeper=advantage)
    if report:
        store("reader-"+tag,result)
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("task",choices=("puzzles","baseline","league"))
    p.add_argument("--name")
    p.add_argument("--variants")
    p.add_argument("--n",type=int,default=192)
    p.add_argument("--seed",type=int,default=361942)
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    if not 1<=o.n<=5000 or not 1<=o.threads<=5 or not 1<=o.seed<2**30:
        raise ValueError("範囲外")
    if o.task=="puzzles":
        puzzles(o.threads,o.report)
    else:
        import re
        if o.task=="baseline":
            from .arena import V13
            tag="baseline"
            specs={"v13":V13, "wave":json.loads(TEMPO.read_text(encoding="utf8"))["config"]}
        else:
            tag=o.name
            from pathlib import Path
            specs=json.loads(Path(o.variants).read_text(encoding="utf8"))
        if not specs or not all(re.fullmatch(r"[\w-]+",k or "") for k in [tag,*specs]):
            raise ValueError("対局名を確認してください")
        league(tag,specs,o.n,o.seed,o.threads,o.report)


if __name__=="__main__":
    main()
