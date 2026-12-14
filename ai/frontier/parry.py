"""一手前の守りで、リバーシからの詰みを逃れた後にどれだけ戦えるか。"""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
import time
import numpy as np

from .arena import FEATURES, STORE, read, sha, save, prepare
from .balance import clustered_moments
from .core import ROOT,State,KEEP,TO,PASS,guard,lib,rules
from .debut import run
from .edition import edition, game_rules
from .evidence import files,store
from .force import DIR,K,scan,fingerprint
from .net import fast,load
from .train import check_stop,low_priority


BASE=ROOT/"data"/"parry"


def threatening(ru,start,prefix,state):
    if state.info()["stage"]==2:
        return False
    # scan は着手直前の全合法手を見る。最終手として合法な仮の1手を付ける。
    v=scan(ru,start,prefix+[int(state.moves()[0])],False)
    return bool(len(v) and v[-1,K["decision"]]==len(prefix) and v[-1,K["force"]])


def distance(original,m):
    if m==PASS or original==PASS:
        return (int(m!=original),16,m)
    return (int((m>>6)!=(original>>6)),abs((m&7)-(original&7))+abs((m>>3&7)-(original>>3&7)),m)


def choices(ru,start,prefix,original,expected):
    s=State(start,ru)
    for a in prefix:
        s.apply(a)
    info=s.info()
    actor=info["turn"]
    if (info["mode"]!=2 or info["stage"]!=0 or actor==int(expected[K["who"]])
            or info["ply"]+2!=expected[K["ply"]] or original not in s.moves()):
        raise ValueError("一手前を再現できません")
    stay,change=[],[]
    for m in map(int,s.moves()):
        t=s.copy()
        t.apply(m)
        how=[m]
        if t.info()["stage"]==1:
            if TO in t.moves():
                c=t.copy()
                c.apply(TO)
                change.append((c,m))
            if KEEP not in t.moves():
                continue
            how.append(KEEP)
            t.apply(KEEP)
        win=False
        if t.info()["stage"]==2:
            win=t.info()["winner"]==actor
            if not win and t.info()["winner"]!=2:
                continue
            rank=0
        else:
            if threatening(ru,start,prefix+how,t):
                continue
            b=t.board()
            if actor:
                b=b.swapcase()
            corners=sum(int(b[k].isupper())-int(b[k].islower()) for k in (0,7,56,63))
            rank=len({int(x)&63 for x in t.moves() if x!=PASS})-8*corners
        stay.append((not win,distance(original,m),rank,how))
    if len(stay)!=expected[K["escape"]] or len(change)!=expected[K["preempt"]]:
        raise ValueError("全合法手の防御数が一致しません")
    if any(h[-1][0]==original for h in stay):
        raise ValueError("元の着手で防げてしまう")
    escapes=stay.copy()
    if not stay:
        for t,m in change:
            lose=False
            for mv in t.moves():
                u=t.copy()
                u.apply(mv)
                if u.info()["reason"]==2 and u.info()["winner"]!=actor:
                    lose=True
                    break
            if not lose:
                escapes.append((True,distance(original,m),len(t.moves()),[m,TO]))
    if not escapes:
        return "no_defense",[]
    close=min(escapes,key=lambda v:v[:2])
    mobility=min(escapes,key=lambda v:(v[0],v[2],v[1]))
    return "stay" if stay else "preempt",[close[-1],mobility[-1]]


def build(tag,key):
    spec=None
    records=[]
    items=[]
    uid={}
    for path in sorted((STORE/tag).glob("*.npz")):
        check_stop()
        cfg,x,lines=read(path)
        if spec is not None and cfg["rules"][key]!=spec:
            raise ValueError("版が混在")
        spec=cfg["rules"][key]
        if spec["order"]!=1 or spec["changes"]!=2 or spec["again"]!=0:
            raise ValueError("巡回順")
        ru=rules(**spec)
        with np.load(DIR/tag/key/(path.stem+"-full.npz"),allow_pickle=False) as z:
            if str(z["digest"])!=fingerprint()+sha(path):
                raise ValueError("元の検算が古い")
            table=z["block"]
        seen=set()
        for v in table[table[:,K["force"]]>0]:
            j=int(v[K["game"]])
            if j in seen:
                continue
            seen.add(j)
            if list(cfg["rules"])[int(x[j,0])]!=key or x[j,4]==9:
                raise ValueError("対局の照合")
            start=int(x[j,1])
            line=lines[j].tolist()
            i=int(v[K["decision"]])
            rec=dict(file=path.name,game=j,actor=1-int(v[K["who"]]),start=start,token=i,ids=[])
            if v[K["prev"]]:
                n=i-1-int(line[i-1]>=KEEP)
                if n<0 or line[n]>=KEEP or (n==i-2 and line[n+1]!=KEEP):
                    raise ValueError("着手番号の不一致")
                prefix=line[:n]
                rec["result"],moves=choices(ru,start,prefix,line[n],v)
                for a in moves:
                    index=start,tuple(prefix+a)
                    if index not in uid:
                        uid[index]=len(items)
                        items.append([key,start,prefix,a])
                    rec["ids"].append(uid[index])
            else:
                rec["result"]="no_turn"
            records.append(rec)
        print(path.name,len(records),len(items),flush=True)
    return dict(tag=tag,key=key,source=fingerprint(),files=files(STORE/tag),
                rules={key:spec},records=records,items=items)


def write_plan(tag,key):
    folder=BASE/(tag+"-"+key)
    folder.mkdir(exist_ok=True,parents=True)
    path=folder/"plan.json"
    data=build(tag,key)
    if path.exists():
        if json.loads(path.read_text(encoding="utf8"))!=data:
            raise ValueError("検算結果が変わりました")
    else:
        pending=path.with_suffix(".pending")
        pending.write_text(json.dumps(data,separators=(",",":")),encoding="utf8")
        pending.replace(path)
    print(Counter(r["result"] for r in data["records"]),len(data["items"]),flush=True)


def same(plan,path,cfg,offset):
    if cfg["offset"]!=offset or cfg["plan"]!=sha(path) or cfg["rules"]!=plan["rules"]:
        raise ValueError("計画と不一致")


def play(o,plan,path,folder):
    if not 0<=o.cpu<=4 or o.sims<1 or o.per<2 or o.seed<1:
        raise ValueError("対局条件")
    prepare(o.cpu)
    dest=folder/o.tag
    dest.mkdir(exist_ok=True,parents=True)
    netpath=ROOT/"models"/(o.net+".pt")
    model=fast(load(netpath,"cpu" if o.cpu else "cuda")[0],half=not o.cpu)
    base=dict(model=o.net,checksum=sha(netpath),sims=o.sims,pro=False,width=16,seed=o.seed,
              full_reads=False,cpu=o.cpu,rules=plan["rules"],features=FEATURES,
              plan=sha(path),dll=Path(lib._name).name,per=o.per)
    for i in range(0,len(plan["items"]),o.per):
        check_stop()
        p=dest/f"{i:06d}.npz"
        batch=plan["items"][i:i+o.per]
        cfg=dict(**base,offset=i,n=len(batch))
        if p.exists():
            old=read(p)[0]
            if any(old[k]!=v for k,v in cfg.items()):
                raise ValueError("指し継ぎの条件が変更されました")
            continue
        start=time.monotonic()
        result=run(cfg,batch,model)
        cfg["seconds"]=time.monotonic()-start
        save(p,cfg=json.dumps(cfg,separators=(",",":")),**result)
        print(time.strftime("%F %T"),o.tag,i+len(batch),len(plan["items"]),flush=True)


def inspect(plan,path,dest):
    spec=None
    rows=[]
    ru=rules(**next(iter(plan["rules"].values())))
    for p in sorted(dest.glob("*.npz")):
        cfg,x,lines=read(p)
        same(plan,path,cfg,len(rows))
        env={k:v for k,v in cfg.items() if k not in ("n","offset","seconds")}
        if spec is not None and spec!=env:
            raise ValueError("対局条件の混在")
        spec=env
        if len(x)!=len(lines) or len(x)!=cfg["n"]:
            raise ValueError("件数の不一致")
        for i,(v,line) in enumerate(zip(x,lines)):
            key,mode,prefix,move=plan["items"][len(rows)]
            n=len(prefix)+len(move)
            if (v[0]!=i or v[1]!=mode or v[2]!=1 or line[:n].tolist()!=prefix+move):
                raise ValueError("指し継ぎの照合")
            cut=bool(v[4]==9)
            table=scan(ru,mode,line,False)
            hits=table[table[:,K["force"]]>0]
            if len(hits) and hits[0,K["decision"]]<=n:
                raise ValueError("一手前の防御が成立していません")
            raw=float(v[3]+1)/2
            corrected=int(hits[0,K["who"]]) if len(hits) else raw
            rows.append((raw,corrected,cut,len(hits)>0))
    if len(rows)!=len(plan["items"]):
        raise ValueError("指し継ぎに不足")
    entries={}
    for m in (1,2):
        rec=[r for r in plan["records"] if r["start"]==m]
        d=[r for r in rec if r["ids"]]
        valid=[r for r in d if all(not rows[i][2] for i in r["ids"])]
        summary=dict(total=len(rec),coverage=Counter(r["result"] for r in rec),
                     valid=len(valid),cut=len(d)-len(valid),same=sum(r["ids"][0]==r["ids"][1] for r in valid))
        if valid:
            # 二つの代替手が同じ局面から来たかを、共通棋譜で照合。
            g={}
            groups=[]
            score=[]
            for r in valid:
                a,b=(plan["items"][i] for i in r["ids"])
                if a[:3]!=b[:3]:
                    raise ValueError("元の場面に相違")
                groups.append(g.setdefault(tuple(a[2]),len(g)))
                score.append([(rows[i][0],rows[i][1],rows[i][3]) if r["actor"]==1
                              else (1-rows[i][0],1-rows[i][1],rows[i][3]) for i in r["ids"]])
            y=np.array(score)
            for j,k in enumerate(("close","mobility")):
                summary[k]={name:clustered_moments(y[:,j,l],groups)
                            for l,name in enumerate(("raw","corrected","another"))}
            summary["difference"]=clustered_moments(y[:,1,1]-y[:,0,1],groups)
        entries[str(m)]=summary
    return dict(settings=spec,inputs=files(dest),modes=entries,n=len(rows))


def web_verify(plan,path,version):
    reference=rules(**game_rules(edition(version) if version!="v13" else None))
    actual=rules(**plan["rules"][plan["key"]])
    if not np.array_equal(actual,reference):
        raise ValueError("Webの版と対局の版が違います")
    payload=[]
    current=None
    for rec in plan["records"]:
        if rec["file"]!=current:
            current=rec["file"]
            lines=read(STORE/plan["tag"]/current)[2]
        j=rec["game"]
        line=lines[j][:rec["token"]].tolist()
        choices=[]
        for i in rec["ids"]:
            _,m,prefix,move=plan["items"][i]
            if not (prefix==line[:len(prefix)] and len(line)-len(prefix) in (1,2) and m==rec["start"]):
                raise ValueError("一手前の記録が違います")
            choices.append(move)
        payload.append(json.dumps(dict(source=f"{current} {j}",line=line,moves=choices,actor=rec["actor"],
                  result=rec["result"],edition=version if version!="v13" else None,start=rec["start"])))
    src=ROOT/"proof/check-parry.mjs"
    result=subprocess.run(["node",str(src)],input=("\n".join(payload)+"\n").encode("utf8"),
                          stdout=subprocess.PIPE,timeout=1800,check=True)
    d=json.loads(result.stdout)
    if d["n"]!=len(payload):
        raise ValueError("局数不一致")
    print(d)
    return dict(edition=version,plan=sha(path),source=sha(src),inputs=plan["files"],verification=d)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("source")
    p.add_argument("variant")
    p.add_argument("tag")
    p.add_argument("--net")
    p.add_argument("--verify")
    p.add_argument("--seed",type=int,default=354618)
    p.add_argument("--sims",type=int,default=8)
    p.add_argument("--per",type=int,default=200)
    p.add_argument("--cpu",type=int,default=0)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not all(re.fullmatch(r"[\w-]+",k) for k in [o.source,o.variant,o.tag]):
        p.error("名称")
    low_priority()
    if o.tag=="plan":
        write_plan(o.source,o.variant)
        return
    folder=BASE/(o.source+"-"+o.variant)
    path=folder/"plan.json"
    plan=json.loads(path.read_text(encoding="utf8"))
    if plan["files"]!=files(STORE/o.source) or plan["source"]!=fingerprint():
        raise ValueError("元のデータが変わっています")
    if o.verify:
        result=web_verify(plan,path,o.verify)
        if o.report:
            store("parry-verified-"+o.source+"-"+o.variant,result)
        return
    if o.net:
        play(o,plan,path,folder)
    result=inspect(plan,path,folder/o.tag)
    for m,v in result["modes"].items():
        print(m,v["coverage"],v["valid"],v["same"],
              [round(v[k][q]["value"]*100,2)for k in ("close","mobility") if k in v
               for q in ("raw","corrected","another")])
    if o.report:
        store("parry-"+o.source+"-"+o.variant+"-"+o.tag,result)


if __name__=="__main__":
    guard(main)
