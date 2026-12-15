"""同じ序盤・同じ席で4倍に読まれた場合の差。探索回数と学習の違いを混ぜない。"""
import argparse
import json

import numpy as np

from .evidence import REPORT,store
from .short_cross import MODELS,READS,compare
from .short_web import digest
from .train import low_priority


def at(x,what):
    """上下端の平均。ばらつきは局面ごとに席を平均してから。"""
    vals = np.array(x,dtype=float).reshape(-1,2)
    if what != "difference" and np.any(np.abs(vals)>1):
        raise ValueError("得点の範囲")
    sample = vals.mean(1)
    avg = sample.mean()
    se = sample.std(ddof=1)/np.sqrt(len(sample))
    return dict(mean=float(avg),se=float(se),low=float(avg-1.96*se),high=float(avg+1.96*se))


def table(rows):
    x = np.array([z["score"] for z in rows],dtype=float)
    n = len(x)
    if n<4 or n%2 or any(v not in (0,.5,1,None) for v in (z["score"] for z in rows)):
        raise ValueError("両席の結果")
    wins = x==1
    white,black = int(wins[1::2].sum()),int(wins[::2].sum())
    win_boards = int(wins.reshape(-1,2).any(1).sum())
    mates = [int(ok and r["finish"]["reason"]=="checkmate") for ok,r in zip(wins,rows)]
    lower,upper = [np.nan_to_num(x,nan=v) for v in (0.,1.)]
    seat = [[float(v[j::2].mean()) for v in (lower,upper)] for j in (0,1)]
    # 上限到達時は勝敗も詰みの検査も未確定。完走分の検査欠けだけはエラーにする。
    tip = [r["tactics"]["reader"] if r["score"] is not None else [] for r in rows]
    return dict(games=n,cut=int(np.isnan(x).sum()),wld=[int((x==v).sum()) for v in (1,0,.5)],
                white=white,black=black,mates=sum(mates),win_boards=win_boards,
                win_both=int(wins.reshape(-1,2).all(1).sum()),
                both_seats=seat,lower=at(lower,"score"),upper=at(upper,"score"),
                tactics_checked=int((~np.isnan(x)).sum()),
                opportunities=sum(bool(t) for t in tip),found=sum(t[0][2] for t in tip if t),
                won_by_hit=sum(t[0][2] for ok,t in zip(wins,tip) if t and ok),
                replicated=win_boards>=8 and min(white,black)>0 and
                4*sum(mates)>=3*int(wins.sum()+np.isnan(x).sum()))


def diff(new,prior):
    a,b = [np.array([z["score"] for z in v],dtype=float) for v in (new,prior)]
    lo = np.nan_to_num(a,nan=0.)-np.nan_to_num(b,nan=1.)
    hi = np.nan_to_num(a,nan=1.)-np.nan_to_num(b,nan=0.)
    return dict(min=at(lo,"difference"),max=at(hi,"difference"),repeat=int(((a==1)&(b==1)).sum()),
                improved=int((lo>0).sum()),worse=int((hi<0).sum()),same=int(((lo==0)&(hi==0)).sum()),
                missing=int((lo!=hi).sum()))


def results(batch):
    boards = batch[MODELS[0]]["boards"]
    if any(batch[m]["boards"]!=boards for m in MODELS):
        raise ValueError("使用した序盤の不一致")
    lookup = {}
    for m in MODELS:
        for r in batch[m]["games"]:
            key = m,r["sims"],r["i"],r["seat"]
            if r["model"]!=m or key in lookup or r["rank"]!=boards[r["i"]]["rank"]:
                raise ValueError("局の重複か割付違い")
            lookup[key] = r["entry"]
    if len(lookup)!=512:
        raise ValueError("棋譜数")
    cells = {}
    for name,begin in (("original",0),("next",32)):
        def games(m,n):
            return [lookup[m,n,i,seat] for i in range(begin,begin+32) for seat in (0,1)]
        labels = {f"{m}-{n}":games(m,n) for m in MODELS for n in READS}
        regular = {m:diff(games(m,256),games(m,64)) for m in MODELS}
        cross = {n:diff(games("B40",n),games("A50",n)) for n in READS}
        common = np.array([[r["score"]==1 for r in group] for group in labels.values()])
        retained = np.all(common,axis=0)
        cells[name] = dict(matches={k:table(g) for k,g in labels.items()},
                           four_times=regular,opponents=cross,same_seat_all_won=int(retained.sum()),
                           all_won_boards=int(retained.reshape(-1,2).any(1).sum()))
    return cells


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    args = p.parse_args()
    low_priority()
    batch = {m:compare(m,True) for m in MODELS}
    cells = results(batch)
    for k,r in cells.items():
        for g,v in r["matches"].items():
            print(k,g,v["wld"],v["cut"],v["win_boards"],v["black"],v["white"],v["mates"],v["replicated"])
        print("held",r["same_seat_all_won"],r["all_won_boards"])
    if args.report:
        base = (REPORT/"short-web.json").read_text(encoding="utf8")
        output = dict(prior=digest(base.encode()),conditions={m:s["info"] for m,s in batch.items()},
                      boards=batch[MODELS[0]]["boards"],stats=cells,
                      new=[row for m,s in batch.items() for row in s["games"]
                           if not (m=="A50" and row["sims"]==64 and row["i"]<32)])
        if len(output["new"])!=448:
            raise ValueError("追加分")
        store("short-cross",output)


if __name__=="__main__":
    main()
