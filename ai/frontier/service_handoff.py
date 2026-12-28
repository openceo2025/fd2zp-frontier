"""予選・準決勝の探索的対照。手順の分岐が専用AIの開始前か後かを分ける。"""
from collections import defaultdict
import hashlib
from queue import Queue
import subprocess as sp
import threading

import numpy as np

from . import service_plan as p
from .service_controls import SCREEN, matched, TO
from .service_results import verified

PORTIONS=("identical","after_transfer","before_second","before_first")


def bucket(a,b):
    first,second,whole=matched(a,b)
    return PORTIONS[0 if whole else 1 if second else 2 if first else 3]


def summarize(data):
    games=0
    report=[]
    for values in data:
        parts={}
        for name in PORTIONS:
            a=values[name]
            games+=len(a)
            known=[x for x in a if x is not None]
            parts[name]=dict(n=len(a),cuts=len(a)-len(known),changed=sum(d!=0 for d in known),
                             total_delta_known=sum(known))
        report.append(parts)
    return dict(pairs=games,by_start=report)


def pairs(stage,probe=False):
    info,_=verified(stage)
    st=p.BY_NAME[stage]
    keys=list(info["rules"])
    links=[(i,keys.index(k[:-9]+"-check")) for i,k in enumerate(keys) if k.endswith("-ordinary")]
    if len(links)*2!=len(keys):raise ValueError("数値条件の対")
    data=[defaultdict(list) for _ in range(3)]
    # どの局を検査するかは、チェスに入るまでの一致と割付だけで決める。
    candidates=defaultdict(list)
    for path,(g,n,_) in st.blocks():
        with np.load(p.GAMES/st.tag/path,allow_pickle=False) as f:
            x,off,m=f["x"],f["offsets"],f["moves"]
        for idx in np.argsort(x[:,25]).reshape(3*n,len(keys)):
            for i,j in links:
                a,b=idx[i],idx[j]
                start=int(x[a,1])
                if not (x[a,0]==i and x[b,0]==j and (x[a,1:3]==x[b,1:3]).all()):
                    raise ValueError("対局番号・条件・席")
                u=m[off[a]:off[a+1]]
                v=m[off[b]:off[b+1]]
                part=bucket(u,v)
                if part=="after_transfer" and not x[a,26]==x[b,26]==1:
                    raise ValueError("専用AIへの移行")
                if part=="identical" and not (x[a,3:6]==x[b,3:6]).all():
                    raise ValueError("同一手順が違う結末")
                delta=None if 9 in (x[a,4],x[b,4]) else float(x[b,3]-x[a,3])/2
                data[start][part].append(delta)
                if probe and start==1 and part in PORTIONS[:2] and x[a,26]==x[b,26]==1:
                    switch=np.flatnonzero(u>=TO)
                    if len(switch)!=2 or u[switch[-1]]!=TO:
                        raise ValueError("囲碁から最終チェス")
                    tag=f"{path}:{int(x[a,25])}"
                    prefix=u[:switch[1]+1].copy()
                    if not np.array_equal(prefix,v[:len(prefix)]):raise ValueError("初期局面")
                    candidates[g].append((hashlib.sha256(tag.encode()).hexdigest(),tag,keys[i],prefix))
    result=summarize(data)
    if result["pairs"]*2!=st.games:raise ValueError("組数")
    if probe and set(candidates)!=set(st.groups):raise ValueError("組の欠落")
    return result,candidates,info["rules"]


def positions(groups,options):
    from .core import State,rules,REPLY
    if not REPLY:raise ValueError("FRONTIER_REPLY=1")
    out=[]
    for key,group in sorted(groups.items()):
        if len(group)<20:raise ValueError("1組20局を選べない")
        for _,tag,rule,prefix in sorted(group)[:20]:
            s=State(1,rules(**options[rule]))
            for mv in prefix:
                if mv not in s.moves():raise ValueError("棋譜")
                s.apply(mv)
            v=s.info()
            if not (v["mode"]==0 and v["phase"]==3 and v["phasePly"]==0):
                raise ValueError("移行先")
            out.append((key,tag,s.fen(),set(map(int,s.moves()))))
    return out


def encode_move(uci):
    if len(uci) not in (4,5):raise ValueError(uci)
    sq=lambda s:"abcdefgh".index(s[0])+8*"12345678".index(s[1])
    return sq(uci)+(sq(uci[2:])<<6)+(0 if len(uci)==4 else " qrbn".index(uci[4])<<12)


def bench(roots):
    # 既存の試験プロセスに接続せず、同じ実行ファイルを別のCPUプロセスで一つだけ起動。
    prog=p.ROOT/"teachers"/"stockfish"/"fairy-stockfish.exe"
    protocol=p.read(p.REPORT/"protocol.json")
    for item in (prog,p.ROOT/"engine"/"frontier.ini"):
        if p.sha(item)!=protocol["hashes"][item.relative_to(p.ROOT).as_posix()]:
            raise ValueError("エンジン構成")
    opts=("setoption name VariantPath value engine/frontier.ini\n"
          "setoption name UCI_Variant value frontier\nsetoption name Use NNUE value false\n"
          "setoption name Hash value 16\n")
    out=[]
    with sp.Popen([str(prog)],cwd=p.ROOT,stdin=sp.PIPE,stdout=sp.PIPE,
                  stderr=sp.STDOUT,creationflags=sp.CREATE_NO_WINDOW|sp.BELOW_NORMAL_PRIORITY_CLASS,
                  text=True,encoding="utf-8",errors="replace") as proc:
        q=Queue()
        def reader():
            for line in proc.stdout:q.put(line.strip())
            q.put(None)
        t=threading.Thread(target=reader,daemon=True)
        t.start()
        def exchange(command,marker):
            proc.stdin.write(command+"\n")
            proc.stdin.flush()
            while True:
                line=q.get(timeout=15)
                if line is None:raise RuntimeError("エンジン終了")
                if "unknown command" in line.lower() or "no such option" in line.lower():raise RuntimeError(line)
                if line.startswith(marker):return line
        try:
            exchange(opts+"isready","readyok")
            prev=None
            for group,tag,fen,legal in roots:
                def query(board,allowed):
                    reply=exchange(f"position fen {board}\ngo nodes 5000","bestmove ").split()[1]
                    if encode_move(reply) not in allowed:raise ValueError((tag,reply))
                    return reply
                def clear():exchange("ucinewgame\nisready","readyok")
                clear()
                first=query(fen,legal)
                again=query(fen,legal)
                clear()
                repeat=query(fen,legal)
                clear()
                other,other_legal=prev if prev else roots[-1][2:]
                query(other,other_legal)
                following=query(fen,legal)
                out.append(dict(group=group,case=tag,fresh=first,same_memory=again,
                                fresh_again=repeat,after_other=following))
                prev=fen,legal
            proc.stdin.write("quit\n")
            proc.stdin.flush()
            if proc.wait(timeout=15):raise RuntimeError("エンジンが異常終了")
            t.join(timeout=2)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=10)
    return dict(cases=len(out),unique_fens=len({v[2] for v in roots}),nodes=5000,
                changes={k:sum(row["fresh"]!=row[k] for row in out)
                         for k in ("same_memory","fresh_again","after_other")},moves=out)


def main():
    results={}
    inputs={}
    for k in SCREEN:
        results[k],candidates,opts=pairs(k,k=="semi48")
        inputs[k]=p.sha(p.REPORT/(k+".json"))
        print(k,results[k]["pairs"],flush=True)
        if k=="semi48":
            sample=positions(candidates,opts)
            if len(sample)!=200:raise ValueError("1組20局ずつ")
    test=bench(sample)
    dest=p.REPORT/"handoff-screen.json"
    p.write(dest,dict(inputs=inputs,stages=results,probe=test),freeze=True)
    print(test["cases"],test["unique_fens"],test["changes"])


if __name__=="__main__":main()
