"""切り札の二択より一手前から、5手の勝ちを見つけられるか。"""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from .arena import sha
from .blind import FILE
from .blind_score import ASSETS, LEVELS
from .core import ROOT, State, KEEP, TO, rules
from .double import prove, actions
from .edition import edition, game_rules
from .evidence import REPORT, store
from .reader import rank, DEPTHS, WIDTH, fingerprint
from .train import check_stop, low_priority
from .transfer import replay
from .trump import F,probe


def proofs(r,ru):
    line=r["prefix"][:-1]
    x,_=probe(ru,r["start"],line)
    result=[]
    for v in x:
        m=int(v[F["move"]])
        for fire in range(1+int(v[F["offer"]])):
            a,b,c=("a3","a5","aLoss") if fire else ("b3","b5","bLoss")
            code=3 if v[F[a]] else 5 if v[F[b]] else -4 if v[F[c]] else 0
            result.append([m,fire,code])
    answer=(r["prefix"][-1],int(r["variant"]==0))
    if score(result,answer)<=0:
        raise ValueError("既存の正解と異なります")
    return result


def score(options,pair):
    vals=[z for m,f,z in options if (m,f)==tuple(pair)]
    if len(vals)!=1:
        raise ValueError(("存在しない一手",pair))
    return vals[0]


def record(tables,attempts):
    if len(attempts)!=len(tables):
        raise ValueError("回答数")
    codes=[score(opts,a) for opts,a in zip(tables,attempts)]
    spare=sum(c<=0 and any(m==a[0] and z>0 for m,_,z in opts)
              for opts,a,c in zip(tables,attempts,codes))
    return dict(hits=sum(c>0 for c in codes),lost=sum(c<0 for c in codes),
                declarationOnly=spare,codes=codes,choices=attempts)


def choose(trial,qs,module,weights):
    cases=[dict(start=r["start"],turns=replay(r["prefix"][:-1]),sims=s) for s in LEVELS for r in qs]
    with TemporaryDirectory(dir=ROOT/"data") as path:
        task=Path(path)/"job.json"
        task.write_text(json.dumps(dict(trial=trial,assets=str(ASSETS),module=module,weights=weights,
                                        cases=cases)),encoding="utf8")
        out=Path(path)/"output.json"
        subprocess.run(["node",ROOT/"browser"/"answer.mjs",task,out],check=True,timeout=900)
        answers=json.loads(out.read_text(encoding="utf8"))
    if len(cases)!=len(answers):
        raise ValueError("回答が足りません")
    return [answers[k:k+len(qs)] for k in range(0,len(cases),len(qs))]


def evaluate(ru,trial,qs):
    tables=[proofs(q,ru) for q in qs]
    base=sum(sum(c>0 for _,_,c in opts)/len(opts) for opts in tables)/len(tables)
    print("uniform",base)
    report=dict(trial=trial,histories=[q["history"] for q in qs],options=tables,
                assets={},models={},short={},uniform=base,reader=fingerprint(),width=WIDTH)
    def stat(key,answers):
        z=record(tables,answers)
        print(key,z["hits"],z["lost"],z["declarationOnly"],z["codes"])
        return z
    for name,module,weights in (("a50","a50.wasm","a50.bin"),("b40","player.wasm","b40.bin")):
        check_stop()
        for file in (module,weights):
            report["assets"][file]=sha(ASSETS/file)
        answers=choose(trial,qs,module,weights)
        report["models"][name]={str(s):stat(name+str(s),a) for s,a in zip(LEVELS,answers)}
    for n in (1,)+DEPTHS:
        guesses=[]
        for q in qs:
            check_stop()
            _,moves=rank(ru,q["start"],q["prefix"][:-1],n)
            m,next_move,*_=moves[0]
            if next_move not in (-1,KEEP,TO):
                raise ValueError("不正な宣言")
            guesses.append([m,int(next_move==TO)])
        report["short"][str(n)]=stat("depth"+str(n),guesses)
    return report


def stall(s,actor):
    """後手の1手と、その後の攻め側の各手に対するもう1手を示す。"""
    if s.info()["stage"]==2:
        return [],[]
    def stops(u):
        if u.info()["stage"]==2:
            return [] if u.info()["winner"]!=actor else None
        for defense,v in actions(u):
            if v.info()["stage"]==2:
                if v.info()["winner"]!=actor:
                    return defense
            elif not any(w.info()["winner"]==actor for _,w in actions(v)):
                return defense
        return None
    for move,t in actions(s):
        pairs=[]
        if t.info()["stage"]==2 and t.info()["winner"]==actor:
            continue
        for attack,u in actions(t):
            reply=stops(u)
            if reply is None:
                break
            pairs.append([attack,reply])
        else:
            return move,pairs
    raise ValueError("勝ちを阻む応手なし")


def demonstrate(ru,qs,report):
    if report["histories"]!=[q["history"] for q in qs]:
        raise ValueError("問題が違います")
    output=[]
    witnesses=[]
    for q,options in zip(qs,report["options"]):
        check_stop()
        actor=q["actor"]
        s=State(q["start"],ru)
        for m in q["prefix"][:-1]:
            s.apply(m)
        if s.info()["turn"]!=actor:
            raise ValueError("手番が異なります")
        branches=[]
        guards=[]
        for tokens,t in actions(s):
            key=[tokens[0],int(tokens[-1]==TO)]
            n=score(options,key)
            if n:
                winner=actor if n>0 else 1-actor
                paths=prove(t,winner,abs(n)-1,2000)
                if not paths:
                    raise ValueError(("手順を再現できません",q["history"],key))
                branches.append(dict(tokens=tokens,winner=winner,paths=paths))
            else:
                response,proof=stall(t,actor)
                branches.append(dict(tokens=tokens,guard=response))
                guards.append([tokens,proof])
        if len(branches)!=len(options):
            raise ValueError("指し手数")
        output.append(dict(history=q["history"],branches=branches))
        witnesses.append(guards)
        print(len(output),len(branches),sum(len(v.get("paths",[])) for v in branches),len(guards))
    return output,witnesses


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--report",action="store_true")
    parser.add_argument("--prove",action="store_true")
    opt=parser.parse_args()
    low_priority()
    check_stop()
    questions=json.loads((REPORT/(FILE+".json")).read_text(encoding="utf8"))["puzzles"]
    trial=edition("frontier-b1")
    ru=rules(**game_rules(trial))
    if opt.prove:
        report=json.loads((REPORT/"playfind.json").read_text(encoding="utf8"))
        trees,witnesses=demonstrate(ru,questions,report)
        if opt.report:
            store("playfind-trees",trees)
            store("playfind-guards",witnesses)
    else:
        result=evaluate(ru,trial,questions)
        if opt.report:
            store("playfind",result)


if __name__=="__main__":
    main()
