"""対局数、条件、区間、抜粋をローカルの小さい検算用ファイルにまとめる。予測は含めない。
python -m frontier.evidence arena baseline 240 0-0,0-1,1-1 --detail v13
python -m frontier.evidence choice prior-1
"""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np

from . import contrast, joker, threat
from .balance import gates
from .measure import C
from .selection import load,axes

ROOT=Path(__file__).resolve().parents[1]
DATA=ROOT/"data"
REPORT=ROOT/"reports"/"frontier-next"


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def short(d,*attrs):
    return {k:d[k] for k in attrs}


def files(folder):
    return {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(folder.glob("*.npz"))}


def report_text(output):
    """対局ブロックの組は JSON では配列。順番も含めて保存時の表現で照合する。"""
    return json.dumps(output,ensure_ascii=False,allow_nan=False,indent=2)+"\n"


def store(name,output):
    REPORT.mkdir(exist_ok=True,parents=True)
    text=report_text(output)
    path=REPORT/(name+".json")
    if path.exists() and path.read_text(encoding="utf8")!=text:
        raise ValueError(f"既存の集計が異なります {path}")
    if not path.exists():
        path.write_text(text,encoding="utf8")
    print(path)


def rates(b):
    return dict(first=[f["value"] for f in b["first"]],gap=b["gap"],finals=[f["value"] for f in b["finals"]],
                cut=b["cut"],point=b["point_ok"] and b["finals_ok"],
                interval=b["conditional_balance"] and b["conditional_finals"])


def arena(o):
    tag=o.tag
    rules,config,groups=contrast.read(tag)
    expected=o.n*3*len(rules)
    if set(groups)!=set(o.groups.split(",")) or any(len(x)!=expected for x in groups.values()):
        raise ValueError(f"事前に指定した対戦数と違います {tag}")
    cards,access=load(tag,2) if not o.basic else ({},{})
    rows={}
    details={}
    if any(key not in rules for key in o.detail):
        raise ValueError("未知の案")
    for i,(key,r) in enumerate(rules.items()):
        samples={}
        settings={}
        for name,data in groups.items():
            sample=data[data[:,0]==i]
            # 測定不能な対局も母数には含める。
            counts=[np.count_nonzero((sample[:,1]==m)&(sample[:,2]==a)) for m in range(3) for a in (0,1)]
            if counts!=[o.n//2]*6:
                raise ValueError("席順が不均衡")
            samples[name]=sample
            settings[name]=rates(gates(sample,C))
        x=np.vstack(list(samples.values()))
        b=gates(x,C)
        q=rates(b)
        if not o.basic:
            a=cards[key]
            if rates(a["balance"])!=q or a["n"]!=len(x):
                raise ValueError(f"採点ファイルを更新してください {tag} {key}")
            q["proxies"]=axes(a,access.get(key))
        q.update(groups=settings,all_groups=all(v["point"] for v in settings.values()))
        rows[key]=q
        if key not in o.detail:
            continue
        item=dict(rule=r,balance=b,match={name:contrast.summary(y) for name,y in samples.items()})
        if not o.basic:
            item.update(short(a,"summary","by_start","calibration","openings","tails","last","after_change","fixed",
                              "ending_by_mode","games_behind","options_in_game","abrupt","middle2","early","forced",
                              "distinct","max_repetitions"))
            item["turns"]={k:v for k,v in a["turns"].items() if k!="when"}
            if key in access:
                d=access[key]
                item["availability"]=d["behind"]
                keep=("n","never","no_voluntary","old_block","old_block_never","missing","touching","reopened","converted",
                      "used","declined_despite_option","early_offer","early_used","both_turns","no_normal_turn","at_least_twice")
                item["access"]=[[short(p,*keep) for p in z] for z in d["starts"]]
            path=DATA/"insight"/f"endings-{tag}-8.json"
            if path.exists():
                result=read(path).get(key)
                if result and result["n"]==len(x):
                    item["reversi_exact"]=result
        details[key]=item
    eligible=[k for k,v in rows.items() if v["point"]]
    complete=[k for k,v in rows.items() if v["all_groups"]]
    print(tag,"games",expected*len(groups),"point",eligible[:12],"by group",complete[:12])
    # 個々の手順を保存する圧縮ファイルはローカル専用。内容のハッシュを残す。
    conditions=DATA/"arena"/(tag+".json")
    study=dict(tag=tag,label=o.label,units="fraction",order=["chess","go","reversi"],
               totals=dict(games=expected*len(groups),per_start_per_group=o.n,variants=len(rules)),
               checks=dict(pooled_points=eligible,each_group_points=complete,
                pooled_intervals=[k for k,v in rows.items() if v["interval"]]),
               settings=config,sha256=files(DATA/"arena"/tag),details=details,observations=rows)
    data=conditions.read_text(encoding="utf8") if conditions.exists() else None
    study["rules"]=json.loads(data) if data else dict(rules)
    if study["rules"]!=rules:
        raise ValueError("元の案と記録が不一致")
    # 全候補のデータは1件1行、抜粋した案は詳細データも残す。
    for k,v in rules.items():
        if k=="v13" or k in o.detail or "v13" not in rules:
            continue
        if set(v)==set(rules["v13"]):
            study["rules"][k]={"base":"v13","set":{p:b for p,b in v.items() if rules["v13"][p]!=b}}
    store("arena-"+tag,study)


def choice(o):
    tags=o.tags
    d=joker.analyze(tags)
    d["underlying"]={}
    for tag in tags:
        z=threat.inspect(tag)
        groups={}
        for i,row in enumerate(z["phases"]):
            groups[str(i+1)]={k:dict(
                n=q["all"]["n"],unused=q["unused"]["n"],forced=q["forced"]["n"],voluntary=q["voluntary"]["n"],
                unused_reply=q["unused"]["reply"],all=short(q["all"],"reply","unused_changed_gained","unused_changed_lost","squeeze")
                ) for k,q in row.items()}
        d["underlying"][tag]=dict(sha256=files(DATA/"branches"/tag),threat=groups)
    store("choice-"+"-".join(tags),d)


def main():
    p=argparse.ArgumentParser()
    sub=p.add_subparsers(dest="cmd",required=True)
    a=sub.add_parser("arena")
    a.add_argument("tag")
    a.add_argument("n",type=int)
    a.add_argument("groups")
    a.add_argument("--label",default="exploration")
    a.add_argument("--detail",nargs="*",default=[])
    a.add_argument("--basic",action="store_true")
    b=sub.add_parser("choice")
    b.add_argument("tags",nargs="+")
    o=p.parse_args()
    (arena if o.cmd=="arena" else choice)(o)


if __name__=="__main__":
    main()
