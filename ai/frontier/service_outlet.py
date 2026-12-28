"""固定済みの経路を変えず、王の継承と、チェスで最初に切り返せる手を別に集計。
FRONTIER_REPLY=1 python -B -m frontier.service_outlet final3 final64 final256
"""
import argparse
import numpy as np

from . import force
from . import service_plan as p
from . import service_eval as ev
from . import service_tactics as tactics
from .core import State, rules, REPLY, TO, KEEP, CHESS, GO, REV
from .service_results import verified, FINALS
from .train import check_stop, low_priority

TURNS=tuple(range(1,15,2))


def at_ply(params,line,base,ply,earliest,length):
    # 最初の宣言機会以前は第2段階に見送りも含まれない。追加する手の直後だけを調べる。
    # この手までに限れば、解禁をその手に移した場合と例外を1回追加した場合は一致。
    if (earliest and earliest<=ply) or length<ply:return 0
    if ply not in TURNS or line[base]!=TO+CHESS:
        raise ValueError("宣言した位置")
    pos=base+ply
    s=State(REV,params[ply])
    for code in line[:pos]:s.apply(code)
    v=s.info()
    moves=s.moves()
    if ((v["mode"],v["phase"],v["phasePly"],v["stage"])!=(CHESS,2,ply-1,0)
            or line[pos] not in moves):
        raise ValueError("分岐前の再生")
    def possible(move):
        t=s.copy()
        t.apply(move)
        options=t.moves()
        return TO+GO in options and KEEP in options
    if possible(line[pos]):return 1
    if length>ply:
        raise ValueError("終局しない手で囲碁へ移れない")
    return 2 if any(possible(m) for m in moves if m!=line[pos]) else 0


def change_stats(no,earlier,check,forced):
    # 1=実戦の手でも宣言可、2=別の着手だけ。王手応答はどこか一度でも早まれば該当する。
    def count(mask):return int(np.count_nonzero(mask))
    def comparison(extra):
        return dict(new=count(no&extra),sooner=count(~no&extra),
                    remaining=count(no&~extra),mate_available=count(no&forced&extra))
    return dict(check=comparison(check>0),windows={str(turn):dict(
        **comparison(z>0),other_move_only=count(no&(z==2)),both=count(no&(z>0)&(check>0)),
        with_check=comparison((z>0)|(check>0))) for turn,z in zip(TURNS,earlier.T)})


def run(name):
    if not REPLY:raise ValueError("FRONTIER_REPLY=1")
    meta,_=verified(name)
    stage=p.BY_NAME[name]
    key,=meta["rules"]
    spec=meta["rules"][key]
    if key!="entry6-ordinary" or spec["hold2"]!=15 or spec["response"]!=1:
        raise ValueError("対象の案")
    params={t:rules(**dict(spec,hold2=t)) for t in TURNS}
    current=rules(**spec)
    target=p.REPORT/("decisions-"+name+".json")
    decisions=p.read(target)
    if decisions["source"]!=p.sha(p.REPORT/(name+".json")):
        raise ValueError("検査元")
    checked=[]; rows=[]; extra=[]; flags=[]
    for file,_ in stage.blocks():
        check_stop()
        path=p.GAMES/stage.tag/file
        with np.load(path,allow_pickle=False) as data:
            x=data["x"]
            moves=data["moves"]
            off=data["offsets"]
            cells=ev.replay(meta,x,off,moves)
        proof=force.DIR/stage.tag/key/(path.stem+"-short.npz")
        with np.load(proof,allow_pickle=False) as data:
            if str(data["digest"])!=force.fingerprint()+meta["blocks"][file]["sha256"]:
                raise ValueError("詰み検査の照合")
            a=data["block"]
        k=force.K
        attacks=a[(a[:,k["phase"]]==1)&(a[:,k["hit"]]>0)]
        hits=set(map(int,attacks[:,k["game"]]))
        if len(hits)!=len(attacks):raise ValueError("宣言の重複")
        present=np.flatnonzero(cells[:,ev.C["reached"]])
        if not hits<=set(present):raise ValueError("実戦で詰む着手と宣言")
        checked.append(cells[present])
        rows.append(x[present])
        for j in present:
            first=int(cells[j,ev.C["earliest"]])
            chess=int(x[j,10])
            if x[j,1]!=REV or bool(first)!=bool(cells[j,ev.C["offer"]]) or (first and not first%2):
                raise ValueError("手番")
            line=moves[off[j]:off[j+1]]
            base,=np.flatnonzero(line==TO+CHESS)
            vals=[at_ply(params,line,int(base),t,first,chess) for t in TURNS]
            special=tactics.inspect(current,line)
            q=tactics.K
            # 機会の先送りを仮定しない。現行の最初の機会より前だけで特例を調べる。
            if first:special=special[special[:,q["ply"]]-int(x[j,9])<first]
            new_check=(1 if special[:,q["can"]].any() else 2) if len(special) else 0
            extra.append(vals)
            flags.append((j in hits,new_check))
    y=np.vstack(rows)
    c=np.vstack(checked)
    if ev.access(c)!=meta["choices"][key]["access"]:raise ValueError("入口からの検算")
    no=c[:,ev.C["offer"]]==0
    mate,check=np.array(flags,int).T
    mate=mate>0
    early=np.array(extra,int)
    played=(y[:,10]==2)&(y[:,4]==2)
    who=y[:,28]*y[:,3]
    data=change_stats(no,early,check,mate)
    def count(test):return int(test.sum())
    if ((played&(who!=1)).any() or (no&mate&(early[:,0]!=1)).any() or
        data["windows"]["1"]["remaining"]>count(no&(y[:,10]==1))):
        raise ValueError("移行時の詰み、または初回の選択")
    acc=decisions["access"]["starts"]
    crown={k:{col:a[col] for col in ("n","never","missing","touching","old_block","old_block_never",
             "reopened","converted","crowns","first_reached","second_reached")}
           for k,a in (("from_go",acc[1][1]),("from_reversi",acc[2][0]))}
    values=dict(stage=name,source=p.sha(target),candidate=key,crown=crown,entered=len(y),
        no_offer=count(no),first_two=count(no&(y[:,10]<=2)),
        mate_chosen=count(mate),mate_no_offer=count(no&mate),completed_no_offer=count(no&played),
        completed_forced=count(no&played&mate),no_offer_loss=count(no&(y[:,4]!=9)&(who==1)),
        **data)
    p.write(p.REPORT/("outlet-"+name+".json"),values,freeze=True)
    print(name,"without choice",values["no_offer"],"check",data["check"],"third",data["windows"]["3"])


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("stages",nargs="+",choices=FINALS)
    args=cli.parse_args()
    low_priority()
    for name in args.stages:run(name)
