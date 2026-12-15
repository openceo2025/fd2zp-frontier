"""確認戦の棋譜をCPUで再集計。指名と凍結の手続きから分離する。"""
import argparse
import json

from .cup import ROOT, RUNS, invoke, plan_name


def steps(tag,threads,key=None):
    _,groups,n,_,_ = RUNS[tag]
    trial = tag.startswith("trial")
    if trial and not key:
        raise ValueError("指名を先に固定すること")
    dims = [tag,str(n),",".join(groups)]
    pool = ["--threads",str(threads)]
    yield ["frontier.cup","--audit",tag]
    if trial:
        yield ["frontier.trial",tag,"--report"]
        yield ["frontier.access",tag,*pool]
    yield ["frontier.precision",*dims,"--report"]
    yield ["frontier.middle",tag,"--report"]
    if trial or tag=="bridge":
        yield ["frontier.agency",tag,*pool,"--report"]
    yield ["frontier.entitlement",tag,*pool,"--report"]
    yield ["frontier.scorecard",tag,"--width","2",*pool]
    yield ["frontier.selection",tag,"--width","2","--show","3"]
    detail = ["--detail",key] if trial else []
    yield ["frontier.evidence","arena",*dims,"--label","confirmation" if trial else "exploration",*detail]
    if trial:
        yield ["frontier.force",tag,key,*pool,"--report"]
        yield ["frontier.glance",tag,key,*pool,"--report"]
        yield ["frontier.reserve",tag,"--keys",key,"--report"]
        yield ["frontier.trump",tag,key,*pool,"--report"]
        yield ["frontier.cues",tag,key,*pool,"--report"]


def review(tag,threads):
    path = ROOT/"data"/"arena"/(plan_name(tag)+".json")
    plan = json.loads(path.read_text(encoding="utf8"))
    key = None
    if tag.startswith("trial"):
        if len(plan)!=1:
            raise ValueError("確認戦の候補は一つ")
        key = next(iter(plan))
    elif not (ROOT/"data"/"access"/(tag+".json")).is_file():
        # 探索中は cup --run の access 完了後に読む。二重書込みを避ける。
        raise ValueError("探索戦の集計はまだありません")
    for args in steps(tag,threads,key):
        invoke(tag,args)


def training():
    """対局で用いる両選手の由来と保存された履歴を照合。重複した再開ログからは加算しない。"""
    import torch
    from .arena import sha
    from .cup import MODELS,NEXT
    from .evidence import store
    from .train import low_priority
    low_priority()
    torch.set_num_threads(1)
    plan = json.loads((ROOT/"data"/"arena"/"academy.json").read_text(encoding="utf8"))
    results = {}
    for parent,student,seed in zip(MODELS,NEXT,(425171,583971),strict=True):
        folder = (ROOT/"models"/student).parent
        manifest = folder/"experiment.json"
        m = json.loads(manifest.read_text(encoding="utf8"))
        if (m["source"]!=parent or m["parent"]!=sha(ROOT/"models"/(parent+".pt"))
                or list(m["rules"].items())!=list(plan.items()) or m["features"]!="cycle-2"
                or (m["seed"],m["sims"],m["cycles"],m["evals"])!=(seed,24,36,2200000)):
            raise ValueError("追加学習の条件")
        path = folder/"cycles.jsonl"
        cycles = [json.loads(s) for s in path.read_text(encoding="utf8").splitlines()]
        if [row["cycle"] for row in cycles]!=list(range(1,37)):
            raise ValueError("学習記録の抜け")
        out = dict(parent=parent,parent_hash=m["parent"],seed=seed,manifest=sha(manifest),
                   cycles_hash=sha(path),peakMB=max(v["peakMB"] for v in cycles),snapshots={})
        results[student] = out
        shards = {}
        for i in (12,24,36):
            p = folder/f"s{i:03d}.pt"
            state = torch.load(p,map_location="cpu",weights_only=True)
            rec = state["progress"]
            stats = {k:rec[k] for k in ("cycle","samples","steps","games","teacher","evals")}
            if (state["experiment"]!=sha(manifest) or
                    any(cycles[i-1][k]!=v for k,v in stats.items()) or
                    any(not torch.isfinite(v).all() for v in state["net"].values())):
                raise ValueError("学習の記録と重み")
            for item in rec["shards"]:
                f = item["file"]
                if f not in shards:
                    shards[f] = sha(folder/f)
                if shards[f]!=item["sha"]:
                    raise ValueError("棋譜データの不一致")
            out["snapshots"][p.stem] = dict(stats,model=sha(p),shape=state["cfg"])
        out["shards"] = shards
        print(student,len(shards),out["snapshots"]["s036"])
    store("academy-training",dict(plan=sha(ROOT/"data"/"arena"/"academy.json"),training=results))


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("tag",choices=[*RUNS,"training"])
    parser.add_argument("--threads",type=int,default=3,choices=range(1,5))
    opt = parser.parse_args()
    if opt.tag=="training":
        training()
    else:
        review(opt.tag,opt.threads)
