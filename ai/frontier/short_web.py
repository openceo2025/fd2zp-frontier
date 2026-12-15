"""配布中のA50に、独立した2・3・5手読みで挑む。1局ずつ再開可能な形で全手を残す。"""
import argparse
import hashlib
import json
import subprocess
import time

import numpy as np

from .core import KEEP,TO,ROOT,State,rules,REASONS
from .edition import game_rules
from .evidence import REPORT,store
from .force import scan,K
from .reader import rank,WIDTH,DEPTHS,fingerprint
from .train import low_priority,check_stop

WEB=ROOT/"browser/short.mjs"
SAMPLE=REPORT/"web-starts-frontier-b1.json"
FOLDER=ROOT/"data/browser/short"


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Opponent:
    def __enter__(self):
        self.child=subprocess.Popen(["node",str(WEB)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                    text=True,encoding="utf8",cwd=ROOT,
                                    creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        self.initial=self.receive()
        return self

    def __exit__(self,*args):
        self.child.stdin.close()
        rc=self.child.wait()
        self.child.stdout.close()
        if rc and not args[0]:raise RuntimeError("読み手を閉じられません")

    def receive(self):
        raw=self.child.stdout.readline()
        if not raw:raise RuntimeError("ブラウザ用AIの応答がありません")
        return json.loads(raw)

    def from_web(self,start,turns,check=False):
        self.child.stdin.write(json.dumps(dict(start=start,turns=turns,check=check))+"\n")
        self.child.stdin.flush()
        return self.receive()


def move(state,seq,turn):
    m,to=turn
    if m not in state.moves():raise ValueError(("着手",state.info(),turn))
    seq.append(m)
    state.apply(m)
    if state.info()["stage"]==1:
        switch=KEEP if to is None else TO+to
        if switch not in state.moves():raise ValueError(("宣言",state.info(),turn))
        seq.append(switch)
        state.apply(switch)
    elif to is not None:raise ValueError(("宣言機会なし",turn))


def play(opponent,ru,opening,depth,seat,previous=None):
    start=opening["start"]
    state=State(start,ru)
    seq=[]
    turns=opening["turns"].copy()
    for turn in turns:move(state,seq,turn)
    init=len(turns)
    if init and init!=6:raise ValueError("序盤")
    side=state.info()["first"]^seat
    while state.info()["stage"]!=2:
        check_stop()
        who=state.info()["turn"]
        if previous is not None:turn=previous["line"][len(turns)-init]
        elif who==side:
            _,best=rank(ru,start,seq,depth)
            m,to,_,_=best[0]
            turn=[m,to-TO if to>=TO else None]
        else:turn=opponent.from_web(start,turns)
        move(state,seq,turn)
        turns.append(turn)
    info=state.info()
    end=dict(reason=REASONS[info["reason"]],winner=info["winner"],mode=info["mode"],ply=info["ply"])
    check=opponent.from_web(start,turns,True)
    if check!=end:raise ValueError(("Web終局",end,check))
    value=None if info["reason"]==9 else .5 if info["winner"]==2 else int(side==info["winner"])
    details={}
    if info["reason"]!=9 and start!=0:
        proof=scan(ru,start,seq,False)
        for label,player in (("reader",side),("a50",side^1)):
            a=proof[(proof[:,K["ply"]]>init)&(proof[:,K["who"]]==player)&(proof[:,K["force"]]>0)]
            details[label]=[[int(r[K["ply"]]),int(r[K["chosen"]]),int(r[K["hit"]]>0)] for r in a]
    return dict(line=turns[init:],score=value,finish=end,tactics=details)


def sample(opponent):
    raw=json.loads(SAMPLE.read_text(encoding="utf8"))
    game=opponent.initial
    ref=json.loads((REPORT/"web-match-frontier-b1.json").read_text(encoding="utf8"))["spec"]
    if (raw["trial"]!=game["trial"] or ref["assets"]["a50.wasm"]!=game["wasm"] or
            ref["assets"]["a50.bin"]!=game["weights"] or
            digest(SAMPLE.read_text(encoding="utf8").replace("\n","\r\n").encode())!=ref["starts"]):
        raise ValueError("比較する版・重み・試験開始が異なります")
    entries=[dict(start=i,turns=[]) for i in range(3)]+raw["starts"]
    if len(entries)!=99 or len({v["rank"] for v in entries[3:]})!=96:raise ValueError("開始の重複")
    contract=dict(opponent=game,reader=fingerprint(),depths=list(DEPTHS),width=WIDTH,sims=64,
                  starts=ref["starts"],helper=digest(WEB.read_text(encoding="utf8").encode()))
    return contract,entries,rules(**game_rules(game["trial"]))


def record(out,k,cut,read_only,opponent,ru,opening,depth,seat,instance):
    path=FOLDER/(k+"-"+str(instance)+"-"+str(depth)+"-"+str(seat)+".json")
    if not path.exists() and read_only:raise ValueError(("棋譜なし",path))
    if path.exists():
        original=json.loads(path.read_text(encoding="utf8"))
        prior=original["entry"]
    else:prior=None
    entry=play(opponent,ru,opening,depth,seat,prior)
    row=dict(key=k,opening=instance,seat=seat,depth=depth,start=opening["start"],entry=entry)
    if prior is not None:
        if original!=row:raise ValueError("保存済みの局を再現できません")
    else:
        tmp=path.with_suffix(".pending")
        tmp.write_text(json.dumps(row,separators=(",",":"))+"\n",encoding="utf8")
        tmp.replace(path)
    out.append(row)
    if entry["score"] is None:cut.append((instance,depth,seat))


def summarize(rows):
    result={}
    for d in DEPTHS:
        keep=[r for r in rows if r["depth"]==d and r["opening"]>=3]
        def cell(sample):
            values=[r["entry"]["score"] for r in sample]
            vals=[v for v in values if v is not None]
            if not values:raise ValueError("空の集計")
            return dict(n=len(values),wld=[vals.count(v) for v in (1,0,.5)],cut=values.count(None),
                        low=sum(vals)/len(values),high=(sum(vals)+values.count(None))/len(values))
        tactics={}
        for name in ("reader","a50"):
            chances=[r["entry"]["tactics"].get(name,[]) for r in keep]
            tactics[name]=dict(n=sum(bool(a) for a in chances),has_hit=sum(any(h for _,_,h in a) for a in chances),
                               count=sum(map(len,chances)),hits=sum(h for a in chances for _,_,h in a))
        result[str(d)]=dict(all=cell(keep),per_start=[cell([r for r in keep if r["start"]==i]) for i in range(3)],
                      per_seat=[cell([r for r in keep if r["seat"]==i]) for i in range(2)],
                      win_roots=len({r["opening"] for r in keep if r["entry"]["score"]==1}),tactics=tactics,
                      distinct=len({(r["start"],json.dumps(r["entry"]["line"])) for r in keep}))
    return result


def paired(rows):
    by_id={(r["opening"],r["depth"],r["seat"]):r["entry"]["score"] for r in rows}
    delta=[]
    for i in range(3,99):
        values=[by_id[i,d,s] for d in (2,5) for s in (0,1)]
        if None not in values:delta.append((sum(values[2:])-sum(values[:2]))/2)
    if len(delta)<2:return None
    gap=float(np.mean(delta))
    band=1.96*float(np.std(delta,ddof=1))/len(delta)**.5
    return dict(n=len(delta),mean=gap,low=gap-band,high=gap+band)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    p.add_argument("--first",type=int,default=99)
    args=p.parse_args()
    if args.first<1 or args.first>99 or (args.report and args.first!=99):p.error("開始局面の数")
    low_priority()
    FOLDER.mkdir(parents=True,exist_ok=True)
    begun=time.monotonic()
    out=[]
    cut=[]
    with Opponent() as rival:
        spec,starts,ru=sample(rival)
        code=digest(json.dumps(spec,sort_keys=True).encode())[:18]
        print("key",code,flush=True)
        # 試験途中で止めた場合にも一方の開始ばかりにならないよう交互に実行する。
        order=[0,1,2]+[3+32*j+i for i in range(32) for j in range(3)]
        for index in order[:args.first]:
            for d in DEPTHS:
                for s in (0,1):
                    record(out,code,cut,args.verify,rival,ru,starts[index],d,s,index)
                    print(len(out),index,d,s,out[-1]["entry"]["score"],out[-1]["entry"]["finish"]["ply"],
                          round(time.monotonic()-begun,1),flush=True)
    if args.report:
        if len(out)!=594 or len({(v["opening"],v["depth"],v["seat"]) for v in out})!=594:
            raise ValueError("対局の重複か欠落")
        store("short-web",dict(spec=spec,n=len(out),cuts=cut,summary=summarize(out),depth5_2=paired(out),
                               lines=out))


if __name__=="__main__":main()
