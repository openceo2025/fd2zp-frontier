"""30万局の一度きりの対局・検算。常駐サービスの登録はしない。

ai で python -B -u -m frontier.service --run、再開も同じ。無指定は保存済みの表示。
外部の仕事に譲るには data/yield-gpu、終了には models/stop を使う。
"""
from contextlib import contextmanager
from datetime import datetime
import argparse
import json
import os
import subprocess as sp
import sys

from . import service_plan as plan
from .cup import check_time


@contextmanager
def only_one():
    import msvcrt
    plan.BASE.mkdir(parents=True,exist_ok=True)
    with (plan.BASE/"run.lock").open("a+b") as f:
        f.seek(0)
        msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
        try:
            yield
        finally:
            f.seek(0)
            msvcrt.locking(f.fileno(),msvcrt.LK_UNLCK,1)


def now():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def label(name, step):
    plan.write(plan.BASE/"state.json",dict(at=now(),pid=os.getpid(),stage=name,step=step))
    print(now(),name,step,flush=True)


def progress():
    total=0
    ready=0
    for stage in plan.STAGES:
        done,partial=stage.progress()
        total+=done+partial
        path=plan.REPORT/(stage.name+".json")
        verified=False
        if path.exists():
            data=plan.read(path)
            verified=(done==stage.games==data["games"] and data["protocol"]==plan.sha(plan.REPORT/"protocol.json")
                and set(data["blocks"])==set(dict(stage.blocks()))
                and all(plan.sha(plan.GAMES/stage.tag/k)==v["sha256"] for k,v in data["blocks"].items()))
            if not verified:
                raise ValueError(stage.tag+" 保存後にデータの変更があります")
            ready+=done
        print(f"{stage.name:9} {done:6}+{partial:4} /{stage.games:6}", "verified" if verified else "",flush=True)
    print("games on disk",total,"verified",ready,"/300000",flush=True)
    return total,ready


def invoke(stage, gpu):
    check_time()
    env=dict(os.environ)
    for k in ("FRONTIER_WINDOW","FRONTIER_ONE","FRONTIER_TWIN","FRONTIER_EVEN",
              "FRONTIER_DUTY","FRONTIER_ERROR","FRONTIER_OFFER_AT"):
        env.pop(k,None)
    env.update(PYTHONUTF8="1",OPENBLAS_NUM_THREADS="1",OMP_NUM_THREADS="1",FRONTIER_REPLY="1",
               FRONTIER_NEIGHBORS="1",FRONTIER_THREADS="8")
    args=[sys.executable,"-X","utf8","-B","-u","-m"]
    if gpu:
        env.setdefault("FRONTIER_MAX_MINUTES","10080")
        args+=["frontier.coexist",*stage.args()]
    else:
        env["CUDA_VISIBLE_DEVICES"]="-1"
        args+=["frontier.service_eval",stage.name if stage else "init"]
    run=sp.run(args,cwd=plan.ROOT,env=env)
    if run.returncode:
        raise SystemExit(run.returncode)


def run(through):
    with only_one():
        check_time()
        label("preflight","checking")
        plan.setup()
        invoke(None,False)
        print(now(),"experiment locked",plan.sha(plan.REPORT/"protocol.json"),flush=True)
        progress()
        for stage in plan.STAGES:
            check_time()
            if not stage.choice.is_file():
                raise ValueError("候補を確認できません")
            done,part=stage.progress()
            if done!=stage.games:
                print(now(),stage.name,"recovered",done,part,flush=True)
                label(stage.name,"supervised")
                invoke(stage,True)
            label(stage.name,"audit")
            invoke(stage,False)
            if through==stage.name:
                break
        total,verified=progress()
        if not through and not total==verified==300000:
            raise ValueError("未検算の対局があります")
        label(through or "all","verified")


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--run",action="store_true")
    p.add_argument("--through",choices=list(plan.BY_NAME))
    p.add_argument("--init",action="store_true")
    a=p.parse_args()
    plan.validate()
    if a.run and a.init:
        p.error("choose either --run or --init")
    if a.run:
        run(a.through)
    elif a.init:
        with only_one():
            plan.setup()
            invoke(None,False)
            progress()
    else:
        progress()
        state=plan.BASE/"state.json"
        if state.exists():print("last transition",json.dumps(plan.read(state)))


if __name__=="__main__":
    main()
