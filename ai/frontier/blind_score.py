"""凍結した二択に対する実機用WASMの判断を測る。盤上の着手を選ぶ問題とは区別する。"""
import argparse
import json
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path
import numpy as np
from .arena import sha
from .blind import FILE
from .core import ROOT, State, KEEP, TO, NPOL, rules
from .evidence import REPORT, store
from .edition import edition,game_rules
from .reader import rank, DEPTHS, WIDTH, fingerprint
from .train import check_stop, low_priority
from .transfer import replay

LEVELS=(8,64,256)
ASSETS=ROOT.parent/"apps"/"web"/"src"/"game"/"portable"


def case(r,ru):
    line=r["prefix"]
    s=State(r["start"],ru)
    for a in line:
        if a not in s.moves():
            raise ValueError("再現不能")
        s.apply(a)
    if list(s.moves())!=[KEEP,TO] or line[-1]>=KEEP or s.info()["turn"]!=r["actor"]:
        raise ValueError("宣言局面ではない")
    turns=replay(line)
    return dict(start=r["start"],last=turns.pop()[0],turns=turns)


def rate(correct, guesses):
    if len(guesses)!=len(correct) or any(v not in (0,1) for v in guesses):
        raise ValueError("正解数の集計")
    hits=[sum(v==w==k for v,w in zip(correct,guesses)) for k in (0,1)]
    return dict(total=sum(hits),cut=hits[0],hold=hits[1],choices=guesses)


def choose(trial,cases,module,weights):
    job=dict(trial=trial,assets=str(ASSETS),module=module,weights=weights,
             cases=[dict(c,sims=n) for n in LEVELS for c in cases])
    with TemporaryDirectory(dir=ROOT/"data") as path:
        task=Path(path)/"job.json"
        task.write_text(json.dumps(job),encoding="utf8")
        out=Path(path)/"output.bin"
        subprocess.run(["node",ROOT/"browser"/"verify.mjs",task,out],check=True,timeout=900)
        values=np.fromfile(out,"<f4").reshape(len(LEVELS),len(cases),NPOL+2)
    moves=values[:,:,-1]
    if not np.isfinite(values).all() or not np.isin(moves,[TO,KEEP]).all():
        raise ValueError("不正な出力")
    return (moves==KEEP).astype(int).tolist()


def evaluate():
    trial=edition("frontier-b1")
    ru=rules(**game_rules(trial))
    bank=json.loads((REPORT/(FILE+".json")).read_text(encoding="utf8"))
    puzzles=bank["puzzles"]
    histories=[r["history"] for r in puzzles]
    if len(set(histories))!=20:
        raise ValueError("問題数が違います")
    cases=[case(r,ru) for r in puzzles]
    correct=[r["variant"] for r in puzzles]
    if sorted(correct)!=[0]*10+[1]*10:
        raise ValueError("二択に偏り")
    result=dict(trial=trial,histories=histories,assets={},models={},reader=fingerprint(),width=WIDTH,short={})
    for name,module,weights in (("a50","a50.wasm","a50.bin"),("b40","player.wasm","b40.bin")):
        check_stop()
        for file in (module,weights):
            result["assets"][file]=sha(ASSETS/file)
        scores={}
        for n,guesses in zip(LEVELS,choose(trial,cases,module,weights)):
            scores[str(n)]=rate(correct,guesses)
            print(name,n,scores[str(n)])
        result["models"][name]=scores
    for d in (0,)+DEPTHS:
        selections=[]
        ties=[]
        for i,r in enumerate(puzzles):
            check_stop()
            _,a=rank(ru,r["start"],r["prefix"],d)
            if len(a)!=2 or {k[1] for k in a}!={KEEP,TO}:
                raise ValueError("二択以外")
            selections.append(int(a[0][1]==KEEP))
            if a[0][-1]==a[1][-1]:
                ties.append(i+1)
        result["short"][str(d)]={**rate(correct,selections),"ties":ties}
        print(d,result["short"][str(d)])
    return result


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--report",action="store_true")
    opt=parser.parse_args()
    low_priority()
    out=evaluate()
    if opt.report:
        store("blind-results",out)
