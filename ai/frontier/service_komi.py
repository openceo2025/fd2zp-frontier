"""30万局後の追加検査。白コミの採点だけによる変化と実戦の変化を分ける。"""
from pathlib import Path
from collections import Counter

import numpy as np
from . import service_plan as plan
from .core import CHESS, GO, PASS, TO, REPLY, State, rules
from .service_results import FINALS, verified, gates
from .service_routes import outcomes


def rescore(x, actual, new):
    """変更前の白から見た囲碁の点差で新しい勝者を求め、先手の視点に戻す。"""
    y=x.copy()
    go=x[:,4]==7
    a=x[go]
    color=np.where(a[:,1]==CHESS,1,-1)
    margin=a[:,21].astype(float)
    area=margin-actual
    if (not np.all(a[:,5]==GO) or not np.all(np.isfinite(area)) or not np.all(area==np.rint(area))
            or not np.all(a[:,3]==color*np.sign(margin)) or np.any(abs(area)>64)):
        raise ValueError("囲碁のコミ、色、勝者または面積差")
    y[go,21]=area+new
    y[go,3]=color*np.sign(area+new)
    return y


def summary(x):
    rows=[outcomes(x[x[:,1]==i]) for i in range(3)]
    if not all(r["n"]==len(x)//3 and r["n"] for r in rows) or len(x)%3:
        raise ValueError("不均等な開始")
    rates=[(r["low"]+r["high"])/2 for r in rows]
    return dict(first=rates,gap=max(rates)-min(rates),draws=sum(r["d"] for r in rows),rows=rows)


def area(board):
    """64文字の最終盤だけから面積を検算。王やポーンの区別は不要。"""
    if len(board)!=64 or set(board)-set(".KQRBNPkqrbnp"):
        raise ValueError("盤面")
    pts=[sum(c.isupper() for c in board),sum(c.islower() for c in board)]
    empty={i for i,c in enumerate(board) if c=="."}
    while empty:
        todo=[empty.pop()]
        neighbors=set()
        count=0
        while todo:
            a=todo.pop()
            count+=1
            for b in (a-8,a+8,a-1,a+1):
                if not 0<=b<64 or abs(a%8-b%8)>1:continue
                if b in empty:
                    todo.append(b)
                    empty.remove(b)
                elif board[b]!=".":
                    neighbors.add(int(board[b].islower()))
        if len(neighbors)==1:pts[neighbors.pop()]+=count
    return tuple(pts)


def half_point(stage,rule,n):
    """チェス開始、白の半目勝ちだけ再生し、パス、直前の合法手、終局盤を調べる。"""
    from .train import check_stop
    ru=rules(**rule)
    games=first=by16=first_by16=missed=loser_pass=alternative=can_change=0
    totals=Counter()
    entry=Counter()
    pass_counts=Counter()
    for file,_ in stage.blocks():
        check_stop()
        with np.load(plan.GAMES/stage.tag/file,allow_pickle=False) as f:
            x,off,m=f["x"],f["offsets"],f["moves"]
            for i in np.flatnonzero((x[:,1]==CHESS)&(x[:,4]==7)&(x[:,21]==.5)):
                line=m[off[i]:off[i+1]].tolist()
                s=State(CHESS,ru)
                seen_pass=False
                found=False
                for j,token in enumerate(line):
                    if seen_pass and token<PASS:
                        # 白が今パスすればその場で勝てるのに、ほかの手を選んだか。
                        t=s.copy()
                        t.apply(PASS)
                        if t.info()["reason"]!=7:raise ValueError("連続パス")
                        if s.info()["turn"]==0 and t.info()["winner"]==0:found=True
                    if token<=PASS:seen_pass=token==PASS
                    if j==len(line)-1:
                        info=s.info()
                        if token!=PASS or info["mode"]!=GO or info["passes"]!=1:
                            raise ValueError("最終手")
                        if info["turn"]==1:
                            loser_pass+=1
                            alts=[u for u in s.moves() if u!=PASS]
                            alternative+=bool(alts)
                            for move in alts:
                                t=s.copy()
                                t.apply(move)
                                if t.info()["stage"]==1 and TO+2 in t.moves():
                                    can_change+=1
                                    break
                    s.apply(token)
                info=s.info()
                white,black=area(s.board())
                if (info["reason"]!=7 or info["winner"]!=0 or info["ply"]!=x[i,8] or
                        s.score()!=.5 or white-black!=-2):
                    raise ValueError("白の半目勝ちの検算")
                games+=1
                totals[f"{white}-{black}"]+=1
                entry[int(x[i,9])]+=1
                pass_counts[line.count(PASS)]+=1
                first+=int(x[i,28]==1)
                by16+=int(x[i,9]<=16)
                first_by16+=int(x[i,28]==1 and x[i,9]<=16)
                missed+=found
    if games!=n:raise ValueError("半目の件数")
    return dict(games=games,areas=dict(totals.most_common()),by_first=first,by16=by16,
                by_first_through16=first_by16,entry=dict(entry.most_common(10)),
                pass_counts=dict(sorted(pass_counts.items())),earlier_pass_win_for_white=missed,
                black_final_pass=loser_pass,black_other_move=alternative,black_reversi_alternative=can_change)


def analyze(name):
    info,groups=verified(name)
    x=np.vstack(list(groups.values()))
    candidates=info["rules"]
    result={}
    for index,(key,rule) in enumerate(candidates.items()):
        if name not in FINALS and not key.startswith(("base-","komi15-","komi35-")):continue
        if rule["komi_to"]!=0:raise ValueError("白コミが前提")
        a=x[x[:,0]==index]
        value=rule["komi"]
        current=summary(a)
        if name in FINALS and not np.allclose(gates(info)["first"],current["first"],atol=1e-10,rtol=0):
            raise ValueError("元の先手得点")
        rescored={str(k):summary(rescore(a,value,k)) for k in (1.5,2.,2.5,3.5)}
        if current!=rescored[str(float(value))]:raise ValueError("元の集計")
        item=dict(komi=value,actual=current,fixed=rescored)
        if name in FINALS:
            if value!=2.5 or len(candidates)!=1:raise ValueError("独立確認の設定")
            item["white_half"]=[int(((a[:,1]==o)&(a[:,4]==7)&(a[:,21]==.5)).sum()) for o in range(3)]
            item["chess_half"]=half_point(plan.BY_NAME[name],rule,item["white_half"][0])
        result[key]=item
    if name not in FINALS:
        for flag in ("ordinary","check"):
            base=candidates["base-"+flag]
            for stem,komi in (("komi15-",1.5),("komi35-",3.5)):
                if candidates[stem+flag]!=dict(base,komi=komi):
                    raise ValueError("コミ以外の条件も違う")
    return result


def main():
    if not REPLY:raise RuntimeError("FRONTIER_REPLY=1")
    stages=("scan3","scan16",*FINALS)
    archive=plan.REPORT/"verified.json"
    files={n+".json":plan.sha(plan.REPORT/(n+".json")) for n in stages}
    if not files.items()<=plan.read(archive)["reports"].items():
        raise ValueError("30万局の検算と異なる")
    result={}
    for name in stages:
        result[name]=analyze(name)
        print(name,"ok",flush=True)
    plan.write(plan.REPORT/"post-komi.json",dict(study=plan.sha(archive),reports=files,
            script=plan.sha(Path(__file__)),results=result),freeze=True)


if __name__=="__main__":
    main()
