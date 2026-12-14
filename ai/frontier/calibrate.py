"""人間の振り返りとの検算。読み取り専用。名前、時刻、個々の棋譜・回答を出力しない。"""
import argparse
from collections import Counter,defaultdict
import json
from pathlib import Path
import sqlite3
import statistics
import subprocess
import numpy as np

from .core import State, ROOT, rules, lib, ptr, PASS, KEEP, TO
from .edition import game_rules
from .insight import VIEW, V, probe, trailing

MODES=("chess","go","reversi")
KIND="KQRBNP"


def edition():
    result=subprocess.run(["node","--input-type=module","-e",
        "import {BETA} from './packages/engine/src/edition.ts'; console.log(JSON.stringify(BETA))"],
        cwd=ROOT.parent,capture_output=True,check=True,timeout=15)
    return json.loads(result.stdout)


def play(s,move):
    t=move["type"]
    if t=="pass":
        m=PASS
    elif t=="move":
        m=move["from"]+64*move["to"]+4096*KIND.index(move.get("promotion","K"))
    elif t=="place":
        m=0x8000+move["at"]+64*KIND.index(move["kind"])
        if m not in s.moves():
            places=[int(a) for a in s.moves() if 0x8000<=a<PASS and a&63==move["at"]]
            if len(places)==1 and (places[0]>>6)&7==5:
                m=places[0]  # チェスに戻れない局面の駒種統合
    else:
        raise ValueError("unknown move")
    if m not in s.moves():
        raise ValueError("invalid move")
    s.apply(m)
    return m


def classify(q):
    d=q[2:6]-q[6:10]
    reveal=next((h for h,g in zip((2,3,5),d[1:]) if g>=.10),None)
    if d[0]>=.05:
        return "surface"
    if reveal is None:
        return "unseen"
    return str(reveal) if d[-1]>=.10 else "faded"


def replay(version,modes,turns):
    start=MODES.index(modes[0])
    ru=rules(**game_rules(version))
    s=State(start,ru)
    actions=[]
    switches=[]
    for ply,turn in enumerate(turns,1):
        actions.append(play(s,turn["move"]))
        change=turn.get("change")
        if s.info()["stage"]==1:
            code=TO+MODES.index(change) if change else KEEP
            if code not in s.moves():
                raise ValueError("change")
            if change:
                actor="WB"[s.info()["turn"]]
                if change!=modes[len(switches)+1]:
                    raise ValueError("path")
                signal=classify(probe(s,code)) if KEEP in s.moves() else "forced"
                switches.append((ply,actor,signal))
            actions.append(code)
            s.apply(code)
        elif change:
            raise ValueError("change")
    if len(switches)+1!=len(modes) or s.info()["phase"]!=len(modes):
        raise ValueError("phases")
    line=np.ascontiguousarray(actions,np.uint16)
    a=np.empty((len(line),len(VIEW)),np.float32)
    # 投了、合意引分、切断では記録が盤上の終局に先んじて終わる。
    fail=lib.fr_view(ptr(ru),start,ptr(line),len(line),len(modes),1,ptr(a))
    if fail and not (fail==-1 and s.info()["stage"]==0):
        raise ValueError("prefix")
    return a[a[:,V["stage"]]==0],switches


def records(path,version):
    db=sqlite3.connect(path.resolve().as_uri()+"?mode=ro",uri=True)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        q="""SELECT json_extract(g.record,'$.modes'),json_extract(g.record,'$.turns'),
           json_extract(g.record,'$.result.reason'),b.timing,w.reply,k.reply
           FROM beta_games b JOIN games g USING(at)
           LEFT JOIN beta_replies w ON w.at=b.at AND w.color='W'
           LEFT JOIN beta_replies k ON k.at=b.at AND k.color='B'
           WHERE json_extract(g.record,'$.edition')=?"""
        for modes,turns,reason,timing,w,k in db.execute(q,[version["id"]]):
            yield (json.loads(modes),json.loads(turns),reason,json.loads(timing),
                   {"W":json.loads(w) if w else {},"B":json.loads(k) if k else {}})
    finally:
        db.close()


def stats(xs):
    a=[x for x in xs if x is not None]
    return dict(n=len(a),missing=len(xs)-len(a),mean=statistics.fmean(a) if a else None,
                median=float(statistics.median(a)) if a else None)


def evaluate(version,rows):
    count=Counter()
    change=defaultdict(list)
    enjoyment=defaultdict(list)
    options=defaultdict(list)
    tail=defaultdict(list)
    errors=[]
    for modes,turns,reason,clock,replies in rows:
        count["games"]+=1
        if clock.get("autoStart") or clock.get("abandoned") or reason=="timeout":
            count["auto_disconnect_timeout"]+=1
            continue
        if not any(replies.values()):
            count["no_reply"]+=1
            continue
        if len(turns)>=400:
            count["over_engine_limit"]+=1
            continue
        times=clock["movesMs"]
        if len(times)!=len(turns) or not times or times!=sorted(times) or times[-1]>clock["elapsedMs"]:
            count["invalid_clock"]+=1
            continue
        try:
            a,switches=replay(version,modes,turns)
        except (ValueError,IndexError,TypeError,KeyError):
            count["invalid_record"]+=1
            continue
        count["analyzed"]+=1
        n,_=trailing(a)
        estimated=clock["elapsedMs"]-times[len(times)-n-1] if 0<n<len(times) else clock["elapsedMs"] if n else 0
        settled=[r.get("settled") for r in replies.values()]
        name="short" if n<3 else "3_to_19" if n<20 else "20_plus"
        final=a[a[:,V["phase"]]==len(modes)]
        if all(isinstance(p,int) and 0<p<=len(times) for p in settled):
            reported=clock["elapsedMs"]-times[max(settled)-1]
            tail[name].append(reported/1000)
            errors.append(abs(estimated-reported)/1000)
        elif 0 in settled:
            count["unsure"]+=1
        else:
            count["missing_tail"]+=1
        for color,reply in replies.items():
            mine=final[final[:,V["side"]]=="WB".index(color)]
            if len(mine):
                meaningful=float(np.mean((mine[:,V["good"]]>=2)&(mine[:,V["spread"]]>=.1)))
                category="few" if meaningful<.2 else "some" if meaningful<.5 else "many"
                enjoyment[category].append(reply.get("enjoyed"))
                p=mine[:,V["positional"]]
                p=np.where(mine[:,V["side"]]==mine[:,V["first"]],p,1-p)
                losing=mine[p<=.35]
                if reply.get("behind") is True:
                    key="undetected" if not len(losing) else "multiple" if np.any(losing[:,V["good"]]>=2) else "limited"
                    options[key].append(reply.get("options"))
            for ply,actor,signal in switches:
                item=next((c for c in reply.get("changes",[]) if c["ply"]==ply),{})
                key=("actor" if actor==color else "opponent")+"/"+signal
                change[key].append((item,len(times)-ply))
    def response(v):
        result=dict(n=len(v),surprise=stats([a.get("surprise") for a,_ in v]),clear=stats([a.get("clear") for a,_ in v]))
        for h in (2,3,5):
            z=[a.get("understood") for a,n in v if n>=h]
            result[str(h)]=stats([None if x is None else int(0<=x<=h) for x in z])
        return result
    def grouped(d):
        return {key:stats(x) for key,x in sorted(d.items())}
    return dict(edition=version["id"],count=dict(count),absoluteTailErrorSeconds=stats(errors),
                tailSeconds=grouped(tail),optionsBehind=grouped(options),finalEnjoyment=grouped(enjoyment),
                switches={k:response(v) for k,v in sorted(change.items())})


def main():
    p=argparse.ArgumentParser()
    p.add_argument("database",type=Path)
    v=edition()
    data=evaluate(v,records(p.parse_args().database,v))
    print(json.dumps(data,ensure_ascii=False,indent=2,allow_nan=False))


if __name__=="__main__":
    main()
