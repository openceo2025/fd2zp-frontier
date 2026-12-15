"""26手目の封鎖から切り返せた場合を Fairy-Stockfish で最後まで指す。"""
import argparse
import contextlib
from collections import Counter
import json
import os
import re
import subprocess
from pathlib import Path

from .arena import sha
from .core import CHESS,GO,TO,WINDOW,ROOT,State,rules,lib
from .design import window
from .evidence import store
from .fortress import move
from .repertoire import text
from .train import low_priority,check_stop

GAME=ROOT/"reports/frontier-next/fortress.json"
EXE=ROOT/"teachers/stockfish/fairy-stockfish.exe"
INI=ROOT/"engine/frontier.ini"
DEST=ROOT/"data"/"fortress-end"
DEPTH=(5000,50000,200000)


def uci(m):
    def square(q):
        return "abcdefgh"[q&7]+str((q>>3&7)+1)
    return square(m&63)+square(m>>6)+" qrbn"[m>>12].strip()


class Player:
    def __init__(self):
        self.p=subprocess.Popen([str(EXE)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,cwd=ROOT,
            creationflags=(subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS) if os.name=="nt" else 0,
            text=True,encoding="utf8",errors="replace")
    def send(self,s):
        print(s,file=self.p.stdin,flush=True)
    def lines(self):
        while True:
            row=self.p.stdout.readline()
            if not row:raise RuntimeError("専用エンジンが終了しました")
            if re.search("unknown command|no such option|invalid value|not found|failed to load",row,re.I):
                raise RuntimeError(row.rstrip())
            yield row.rstrip()
    def ready(self):
        self.send("isready")
        for row in self.lines():
            if row=="readyok":return
    def configure(self):
        self.send("uci")
        for row in self.lines():
            if row.startswith("id name "):self.name=row[8:]
            if row=="uciok":break
        for key,value in [("VariantPath","engine/frontier.ini"),("UCI_Variant","frontier"),
                          ("Use NNUE","false"),("Threads",1),("Hash",16)]:
            self.send(f"setoption name {key} value {value}")
        self.ready()
    def ask(self,fen,path,nodes):
        self.send("position fen "+fen+(" moves "+" ".join(path) if path else ""))
        self.send(f"go nodes {nodes}")
        score=None
        for row in self.lines():
            if row.startswith("bestmove "):
                return row.split()[1],score
            m=re.search(r" score (cp|mate) (-?\d+)",row)
            if m and (score is None or "bound" not in row):
                score=[m[1],int(m[2])]
    def close(self):
        try:
            self.send("quit")
            self.p.wait(timeout=7)
        except (OSError,subprocess.TimeoutExpired):
            if self.p.poll() is None:
                self.p.terminate()
                self.p.wait(timeout=7)
        finally:
            self.p.stdin.close()
            self.p.stdout.close()


def run(s,player,nodes):
    p=s.copy()
    fen=p.fen()
    turns=[]
    path=[]
    analysis=[]
    player.send("ucinewgame")
    player.ready()
    while p.info()["stage"]!=2:
        check_stop()
        if p.info()["mode"]!=CHESS or p.info()["stage"]!=0:raise ValueError("最終種目")
        best,value=player.ask(fen,turns,nodes)
        choices={uci(t):t for t in map(int,p.moves())}
        if best not in choices:raise ValueError(("違法手",p.fen(),best))
        path.append(choices[best])
        turns.append(best)
        analysis.append(value)
        p.apply(path[-1])
    return dict(path=path,moves=turns,evals=analysis,result=p.info())


def verify(s,doc):
    p=s.copy()
    for t,algebraic in zip(doc["path"],doc["moves"],strict=True):
        if uci(t)!=algebraic:raise ValueError("表記が異なります")
        move(p,t)
    i=p.info()
    if i!=doc["result"] or i["stage"]!=2:raise ValueError("結果の不一致")
    return i


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    o=p.parse_args()
    if not WINDOW:p.error("FRONTIER_WINDOW=1")
    low_priority()
    config=window()["r"]
    s=State(GO,rules(**config))
    line=json.loads(GAME.read_text(encoding="utf8"))["proof"]["path"]
    for t in line:move(s,t)
    if len(s.moves())!=25:raise ValueError("黒の着手数")
    DEST.mkdir(exist_ok=True,parents=True)
    with contextlib.closing(Player()) as player:
        player.configure()
        meta=dict(game=sha(GAME),engine=Path(lib._name).name,variant=config,version=player.name,
                  ini=sha(INI),exe=sha(EXE),nnue=False,threads=1,hash=16)
        report={}
        for nodes in DEPTH:
            out=[]
            for token in map(int,s.moves()):
                p=s.copy()
                move(p,token)
                move(p,TO)
                if p.info()["turn"]!=0 or p.info()["phase"]!=3:raise ValueError("手番")
                specs=dict(meta=meta,fen=p.fen(),nodes=nodes,turn=token)
                dst=DEST/f"{nodes}-{token}.json"
                if not dst.exists():
                    if o.verify:raise ValueError("欠番")
                    data=run(p,player,nodes)
                    tmp=dst.with_suffix(".writing")
                    tmp.write_text(json.dumps(dict(specs=specs,data=data)),encoding="utf8")
                    tmp.replace(dst)
                raw=json.loads(dst.read_text(encoding="utf8"))
                if raw["specs"]!=specs:raise ValueError("試験条件の変更")
                info=verify(p,raw["data"])
                out.append(dict(token=token,placement=text([token]),fen=p.fen(),**raw["data"]))
                print(nodes,out[-1]["placement"],info["winner"],info["reason"],len(out[-1]["path"]),flush=True)
            report[str(nodes)]=out
            print(nodes,Counter(r["result"]["winner"] for r in out),flush=True)
    if o.report:store("fortress-end",dict(meta=meta,opening=line,results=report))


if __name__=="__main__":
    main()
