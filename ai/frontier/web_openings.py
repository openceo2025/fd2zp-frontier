"""端末のAI同士を先後を替えて戦わせる。序盤の6手以外の情報で選ばない。"""
import argparse
import hashlib
import json
from .arena import STORE,read,sha
from .core import State,rules,KEEP,TO,ROOT
from .edition import edition,game_rules


def first_six(line):
    moves=[]
    for n in map(int,line):
        if n<KEEP:
            if len(moves)==6:
                break
            moves.append([n,None])
        elif n>=TO:
            moves[-1][1]=int(n-TO)
    return moves if len(moves)==6 else None


def build(tag,variant,version,*,extra_reversi=0):
    trial=edition(version)
    r=rules(**game_rules(trial))
    inputs={}
    pool={}
    boards={}
    for f in sorted((STORE/tag).glob("*.npz")):
        cfg,rows,lines=read(f)
        if cfg["nets"] not in (["lab/succession-a/s024"],["lab/seed-b/s040"]):
            continue
        if rules(**cfg["rules"][variant]).tolist()!=r.tolist():
            raise ValueError("版が異なります")
        who=cfg["nets"][0]
        inputs[f.name]=sha(f)
        k=list(cfg["rules"]).index(variant)
        for row,line in zip(rows,lines):
            if row[0]!=k:
                continue
            turns=first_six(line)
            if turns is None:
                continue
            start=int(row[1])
            s=State(start,r)
            for n in line:
                if s.info()["ply"]==6 and s.info()["stage"]!=1:
                    break
                s.apply(n)
            if s.info()["stage"]!=0:
                continue
            token=json.dumps([version,start,turns],separators=(",",":"))
            rank=hashlib.sha256(token.encode()).hexdigest()
            boards[rank]=s.board()
            pool.setdefault((start,who),{})[rank]=turns
    result=[]
    for start in range(3):
        seen=set()
        positions=set()
        for j in range(16+(extra_reversi if start==2 else 0)):
            for who in ("lab/succession-a/s024","lab/seed-b/s040"):
                options=pool[start,who]
                rank=next(k for k in sorted(options) if k not in seen and (j<16 or boards[k] not in positions))
                if extra_reversi and start==2 and boards[rank] in positions:
                    raise ValueError("同じ盤面")
                positions.add(boards[rank])
                result.append(dict(start=start,net=who,rank=rank,turns=options[rank]))
                seen.add(rank)
    return dict(tag=tag,variant=variant,trial=trial,inputs=inputs,starts=result)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--version",default="frontier-b1")
    p.add_argument("--tag",default="pure")
    p.add_argument("--variant",default="wave")
    o=p.parse_args()
    data=build(o.tag,o.variant,o.version)
    path=ROOT/"reports"/"frontier-next"/("web-starts-"+o.version+".json")
    if path.exists() and json.loads(path.read_text(encoding="utf8"))!=data:
        raise ValueError("序盤を変更しないでください")
    path.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf8")
    print(path,len(data["starts"]),sha(path))


if __name__=="__main__":
    main()
