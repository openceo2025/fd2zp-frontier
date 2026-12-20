"""解禁手数だけを変えた試案で、初手から自由な場合のチェスからの変更を調べる。"""
import argparse
import json

import numpy as np

from .arena import STORE
from .contrast import read
from .domains import check_config
from .evidence import files, store
from .precision import contrast, validate


def plan():
    frozen = json.loads((STORE/"frozen.json").read_text(encoding="utf8"))["reply15f4"]
    return dict(reply15f4=frozen, reply23f4=dict(frozen, hold2=23))


def compare(x):
    rows = [x[(x[:,0]==k) & (x[:,1]==0)] for k in (0, 1)]
    a, b = rows
    if not np.array_equal(a[:,25]+1, b[:,25]) or not np.array_equal(a[:,2],b[:,2]):
        raise ValueError("先後または対応の不一致")
    done = (a[:,4]!=9) & (b[:,4]!=9)
    matrix = np.zeros((2,2), np.int64)
    for i, j in zip(a[done,7], b[done,7], strict=True):
        matrix[int(i==1),int(j==1)] += 1
    n = len(a)
    cut = n-int(matrix.sum())
    delta = int(matrix[1,0]-matrix[0,1])
    return dict(n=n, incomplete=cut, stay15by23=matrix.tolist(),
                bounds=[(delta-cut)/n,(delta+cut)/n])


def report():
    tag = "doorpair"
    variants, env, data = read(tag)
    if variants != plan() or list(variants)!=list(plan()) or set(data)!={"0-1","2-3"}:
        raise ValueError("指定した二案・二組をそろえる")
    validate(env, data, 2, 400)
    for i, (group, players) in enumerate([
        ("0-1",["lab/school-a/s050","lab/school-b/s052"]),
        ("2-3",["lab/academy-a/s036","lab/academy-b/s036"]),
    ]):
        cfg = env[group]["settings"]
        check_config(cfg,players)
        if cfg.get("domains") or cfg.get("cpu") or env[group]["blocks"]!=[(8162391+i*100003,400)]:
            raise ValueError("専門の割当、実行環境または種が異なる")
    result = dict(rules=variants, env=env, sources=files(STORE/tag),
                  chess={g:compare(x) for g,x in data.items()},
                  outcomes={k:contrast({g:x[x[:,0]==j] for g,x in data.items()})
                            for j,k in enumerate(variants)})
    return result


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--plan",action="store_true")
    o=p.parse_args()
    if o.plan:
        path=STORE/"doorpair.json"
        if path.exists():
            if json.loads(path.read_text(encoding="utf8"))!=plan():
                raise ValueError("保存した計画が異なる")
        else:
            path.write_text(json.dumps(plan(),indent=2)+"\n",encoding="utf8")
    else:
        r=report()
        print(r["chess"])
        store("doorpair",r)
