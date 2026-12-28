"""9試験と追加分析の対応を点検。学習・対局・元データの変更は行わない。
python -B -m frontier.service_close    # 最終検算と検証用集計
"""
import argparse

import numpy as np

from . import service_plan as p
from .service_results import FINALS, verified

WEB=(*FINALS,"special","policy")
SCREEN=("scan3","scan16","semi48")
REASONS=("none","kingCapture","checkmate","stalemate","threefold","fiftyMove",
         "insufficientMaterial","goScore","reversiCount","cut")


def source(file,key):
    item=p.read(p.REPORT/(file+".json"))
    if item.get("source")!=p.sha(p.REPORT/(key+".json")):
        raise ValueError(file+" の検査元を照合してください")
    return item


def web_check(name,raw):
    item=source("web-"+name,name)
    if item["stage"]!=name or item["checker"]!=p.sha(p.ROOT/"browser/service-replay.mjs"):
        raise ValueError("配信実装の検査スクリプト")
    if (not {"packages/engine/src/"+f+".ts" for f in ("game","chess","go","reversi","crown","edition")}
            <=set(item["sources"]) or set(item["assets"])!={
                "a50.bin","b40.bin","a50.wasm","player.wasm","long-a50.wasm","long-b40.wasm"}):
        raise ValueError("配信実装か検査用AIの不足")
    for sub,root in (("sources",p.ROOT.parent),("assets",p.ROOT.parent/"apps/web/src/game/portable")):
        for file,digest in item[sub].items():
            if p.sha(root/file)!=digest:raise ValueError("再生後の変更 "+file)
    expected={k:v for k,v in raw.items() if k in ("games","plies","changes","by_start","completed")}
    expected["unfinished"]=raw["cuts"]
    expected["reasons"]={k:v for k,v in raw["reasons"].items() if k!="cut"}
    if item["stats"]!=expected:
        raise ValueError("Web版の照合 "+name)


def report(name):
    info,rows=verified(name)
    x=np.vstack(list(rows.values()))
    n=len(x)
    cut=x[:,4]==9
    by_start=[int((x[:,1]==i).sum()) for i in range(3)]
    done=[int(((x[:,5]==i)&~cut).sum()) for i in range(3)]
    seats=[int((x[:,2]==i).sum()) for i in range(2)]
    if (by_start!=[n//3]*3 or seats!=[n//2]*2 or not (x[cut,8]==400).all()
            or info["cuts"]!=int(cut.sum()) or sum(done)+sum(cut)!=n):
        raise ValueError("開始・席・終局・打切り "+name)
    if (not np.isin(x[:,4],range(1,10)).all() or not np.isin(x[:,7],(1,2,3)).all()
            or not np.isin(x[:,3],(-1,0,1)).all()):
        raise ValueError("終局理由・段階・勝者 "+name)
    reasons={key:int((x[:,4]==i).sum()) for i,key in enumerate(REASONS) if (x[:,4]==i).any()}
    raw=dict(games=n,by_start=by_start,completed=done,by_seat=seats,blocks=len(info["blocks"]),
             plies=int(x[:,8].sum()),cuts=info["cuts"],changes=int(x[:,7].sum())-n,
             reasons=reasons,teacher_calls=sum(v["teacher"] for v in info["blocks"].values()))
    if name in WEB:web_check(name,raw)
    if name in (*WEB,"single"):source("assess-"+name,name)
    if name in (*SCREEN,*FINALS):
        source("routes-"+name,name)
        if source("escapes-"+name,name)["escape_source"]!=p.sha(p.ROOT/"proof/service_escape.cpp"):
            raise ValueError("王手応答の検査元 "+name)
        if p.read(p.REPORT/("controls-"+name+".json"))["inputs"]!={name+".json":p.sha(p.REPORT/(name+".json"))}:
            raise ValueError("選択と対照の検査元 "+name)
    if name in FINALS:
        for label,parent in [("decisions",""),("timing","decisions-"),("defense","decisions-"),("outlet","decisions-"),
                             ("mate-gain","defense-"),("recheck","defense-")]:
            source(label+"-"+name,parent+name)
        opening=source("initiative-"+name,"decisions-"+name)
        if (opening["implementation"]!=p.sha(p.ROOT/"proof/service_initiative.cpp")
                or opening["checker"]!=p.sha(p.ROOT/"proof/check-initiative.mjs")
                or opening["games"]+opening["excluded"]!=by_start[2]):
            raise ValueError("11手目の検査 "+name)
    if name=="policy":source("first-choice-policy","assess-policy")
    return raw


def close(through=None):
    p.validate()
    protocol=p.read(p.REPORT/"protocol.json")
    config=p.sha(p.REPORT/"protocol.json")
    for file,value in protocol["hashes"].items():
        if p.sha(p.ROOT/file)!=value:raise ValueError("固定した資料の変更 "+file)
    if protocol["total"]!=300000 or protocol["hashes"]!=p.inputs():
        raise ValueError("計画の総数・固定資料")
    stages={}
    for st in p.STAGES:
        stats=report(st.name)
        stages[st.name]=stats
        print(st.name,stats["games"],stats["plies"],stats["cuts"])
        if through==st.name:return
    if p.read(p.REPORT/"controls-transfer.json")["inputs"]!={n+".json":p.sha(p.REPORT/(n+".json"))
            for n in ("final64","final256")}:
        raise ValueError("探索をまたぐ対照")
    for step in ("six","one"):
        doc=p.read(p.REPORT/("select-"+step+".json"))
        if (doc["rules"]!=p.read(p.BASE/(step+".json")) or
                any(p.sha(p.REPORT/(key+".json"))!=val for key,val in doc["inputs"].items())):
            raise ValueError("選抜時の照合")
    def total(keys):
        return {k:sum(stages[t][k] for t in keys) for k in ("games","blocks","plies","changes","cuts","teacher_calls")}
    all_stats=total(stages)
    state=p.read(p.BASE/"state.json")
    if (all_stats["games"]!=protocol["total"] or state["stage"]!="all" or state["step"]!="verified"):
        raise ValueError("試験が未完了")
    files=[*stages,"protocol","select-six","select-one","first-choice-policy","controls-transfer"]
    for labels,names in [(("web",),WEB),(("assess",),(*WEB,"single")),
                         (("controls","routes","escapes"),(*SCREEN,*FINALS)),
                         (("decisions","timing","defense","outlet","initiative","mate-gain","recheck"),FINALS)]:
        files.extend(a+"-"+b for a in labels for b in names)
    hashes={name+".json":p.sha(p.REPORT/(name+".json")) for name in sorted(files)}
    values=dict(protocol=config,inputs=len(protocol["hashes"]),reports=hashes,stages=stages,total=all_stats,
                independent=total(FINALS),web=total(WEB))
    p.write(p.REPORT/"verified.json",values,freeze=True)
    print("all",all_stats,"web",values["web"])


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--through",choices=list(p.BY_NAME),help="途中まで点検。最終集計は作成しない")
    close(parser.parse_args().through)
