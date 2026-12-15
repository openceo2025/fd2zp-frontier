"""2手で二択ありとした局面をリバーシ終盤の完全読みで確かめる。CPU専用。"""
import argparse
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from .arena import STORE,prepare,read
from .endings import replay
from .evidence import store,files
from .measure import C


def verify(args):
    rule,row,line = args
    return replay(rule,row,line,8,calibrate=True)


def labels(r):
    a = r["possible"]
    b = r["rescue"]
    k = r["legal"]
    if not (0<=a<=b<=k and k>0 and (not r["proxy"] or k>1)):
        raise ValueError("数え方の不整合")
    # ここで「間違い」は最善時の勝敗を失う選択を含むこと。
    return (a>=2,2<=a<k,b>=2)


def ratio(n,d):
    return float(n/d) if d else None


def scores(matrix):
    # 行は浅い予測の無/有、列は検査による無/有
    n = matrix.sum()
    a = matrix[1].sum()
    b = matrix[:,1].sum()
    both = matrix[1,1]
    return dict(matrix=matrix.tolist(),predicted=ratio(a,n),true=ratio(b,n),
                precision=ratio(both,a),recall=ratio(both,b))


def block(rows):
    raw = np.zeros((3,2,2),np.int64)
    means = np.zeros((3,2,2),float)
    games = 0
    for group in rows:
        if not group:
            continue
        games += 1
        local = np.zeros_like(raw)
        for r in group:
            for j,q in enumerate(labels(r)):
                local[j,int(r["proxy"]),int(q)] += 1
        raw += local
        means += local/len(group)
    result = dict(n=int(raw[0].sum()),games=games)
    for k,m,v in zip(("nonloss","alsoLoss","oneReply"),raw,means,strict=True):
        by_game = scores(v)
        by_game.pop("matrix")
        result[k] = dict(**scores(m),gameWeighted=by_game)
    no,yes = raw[0,1]
    result["rejectAlone"] = bool(no+yes>=60 and no>=yes)
    return result


def check(rows):
    moves = [[v for v in group if not v["passed"]] for group in rows]
    count = sum(bool(v) for v in rows)
    out = dict(finished=len(rows),fixed=count,withPlaced=sum(bool(v) for v in moves))
    for side in ("behind","other"):
        q = [[v for v in group if v["behind"]==(side=="behind")] for group in moves]
        def where(f):
            return block([[r for r in group if f(r)] for group in q])
        out[side] = dict(all=block(q),multiple=where(lambda r:r["legal"]>=2),
                         near=where(lambda r:r["left"]<=4),far=where(lambda r:r["left"]>=5))
    return out


def analyze(tag,threads):
    source = files(STORE/tag)
    groups = {}
    plan = None
    n = {}
    cuts = {}
    with ThreadPoolExecutor(max_workers=threads) as pool:
        for path in sorted((STORE/tag).glob("*.npz")):
            cfg,x,lines = read(path)
            if plan is None:
                plan = cfg["rules"]
                groups = {k:[] for k in plan}
                n = {k:0 for k in plan}
                cuts = n.copy()
            if plan!=cfg["rules"] or list(plan)!=list(cfg["rules"]):
                raise ValueError("異なる設定")
            reason = x[:,C["reason"]]
            for i,(k,rule) in enumerate(plan.items()):
                take = x[:,0]==i
                n[k] += int(take.sum())
                cuts[k] += int((take & (reason==9)).sum())
                jobs = [(rule,x[j],lines[j]) for j in np.flatnonzero(take & (reason==8))]
                groups[k].extend(pool.map(verify,jobs))
            print(path.name,sum(map(len,groups.values())),flush=True)
    if not source or not n or any(v==0 for v in n.values()) or source!=files(STORE/tag):
        raise ValueError("入力未確定")
    return dict(source=source,rules=plan,analysis={
        k:dict(assigned=n[k],cut=cuts[k],**check(rows)) for k,rows in groups.items()})


def main():
    p = argparse.ArgumentParser()
    p.add_argument("tag",choices=("pure","bridge","trial64","trial3","trial256"))
    p.add_argument("--threads",type=int,default=2,choices=range(1,7))
    p.add_argument("--report",action="store_true")
    o = p.parse_args()
    prepare(o.threads)
    out = analyze(o.tag,o.threads)
    for k,r in out["analysis"].items():
        a = r["behind"]["all"]
        print(k,r["fixed"],r["finished"],a["games"],a["n"],a["nonloss"]["matrix"],
              a["alsoLoss"]["matrix"],a["oneReply"]["matrix"])
    if o.report:
        store("agency-"+o.tag,out)


if __name__=="__main__":
    main()
