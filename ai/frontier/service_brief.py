"""保存済みの棋譜と、検算した結果だけを表示するローカル用の報告ページ。外部通信なし。"""
from datetime import datetime
import json
from pathlib import Path
from . import service_plan as plan

TEMPLATE=plan.ROOT/"browser"/"service-brief.html"
TITLE=dict(scan3="予選 3",scan16="予選 16",semi48="準決勝 48",final3="確認 3",final64="確認 64",
           single="単体対照",special="専門性",policy="変更方針",final256="確認 256")
ACTIONS={"office-schedule":"投稿・制作予定の前後","office-queue":"制作依頼の待ち行列","office-working":"投稿・制作が進行中",
         "office-wait":"共用基盤の順番待ち","office-reserved":"共用基盤を確保中","office-unreadable":"予定を確認中",
         "manual-yield":"手動で退避","iron-cockpit":"優先の描画測定","other-compute":"他の計算を優先",
         "iron-preparing":"描画測定の準備","iron-measure":"計測の合間も退避",
         "media":"映像・素材制作","graphics-load":"描画負荷","cooldown":"明け渡し後の待機","heat":"冷却",
         "run":"対局処理","render-pause":"描画を優先","render-release":"描画を優先",
         "host-memory":"メモリを確保中","memory":"ビデオメモリを確保中","no-monitor":"計測を確認中"}


def allocation(log,end):
    """監視が切れた期間を GPU 作業に含めない。生の引数、他アプリの情報は表示しない。"""
    if not log.is_file():return []
    roles=("対局ワーカー起動中","描画測定とその前後","映像などの処理","投稿・制作の予定、予約、作業",
           "別の計算・負荷・メモリなど","再開時の待ち時間","監視記録の空白")
    counts=[0]*len(roles)
    tags={s.tag for s in plan.STAGES}
    last=None
    def add(when):
        if last is None:return
        stamp,role=last
        diff=max(0,int(when-stamp))
        # 通常60〜70秒で状態を再記録。長い間隔の帰属は推測しない。
        counts[role if diff<=80 else -1]+=diff
    with log.open("rb") as f:
        for line in f:
            try:
                row=json.loads(line)
                if row["task"][1] not in tags:continue
                t=int(datetime.fromisoformat(row["time"]).timestamp())
                why=row["action"]
            except (ValueError,KeyError,IndexError,TypeError):
                continue
            if t>end:continue
            role=(0 if why=="run" else 1 if why.startswith("iron-") else 2 if why=="media" else
                  3 if why.startswith("office-") else 5 if why=="cooldown" else 4)
            add(t)
            last=t,role
    add(end)
    return [(k,v) for k,v in zip(roles,counts) if v]


def status():
    path=plan.BASE/"state.json"
    if not path.exists():return "準備中"
    state=plan.read(path)
    step=state.get("step")
    if step=="verified":return "検算済み"
    if step=="audit":return "棋譜照合の段階"
    if step!="supervised":return "起動時の確認"
    log=plan.ROOT/"data"/"gpu-study.jsonl"
    if log.exists():
        with log.open("rb") as f:
            f.seek(max(0,log.stat().st_size-65536))
            lines=f.readlines()
        for raw in reversed(lines):
            try:
                row=json.loads(raw)
                if row["task"][1]!="service-"+state["stage"]:continue
                dt=datetime.now().timestamp()-datetime.fromisoformat(row["time"]).timestamp()
                if not 0<=dt<=100:break
                return ACTIONS.get(row["action"],"確認中")
            except (ValueError,IndexError,KeyError):
                continue
    return "稼働状況は未確認"


def checked(file):
    if not file.is_file():return None
    return plan.read(file)


def controls(name, sources):
    doc=checked(plan.REPORT/("controls-"+name+".json"))
    if doc is None:return None
    if doc["inputs"]!={k+".json":plan.sha(plan.REPORT/(k+".json")) for k in sources}:
        raise ValueError(name+" 対照データの更新が必要")
    return doc["result"]


def snapshot():
    protocol=plan.sha(plan.REPORT/"protocol.json")
    stages=[]
    pages={}
    selected={}
    special={}
    decisions={}
    for st in plan.STAGES:
        done,part=st.progress()
        if part+done>st.games:raise ValueError(st.name)
        source=plan.REPORT/(st.name+".json")
        info=checked(source)
        verified=0
        if info:
            if (info["protocol"]!=protocol or info["stage"]!=st.name or
                info["games"]!=st.games or done!=st.games or set(info["blocks"])!=set(dict(st.blocks())) or
                any(plan.sha(plan.GAMES/st.tag/f)!=b["sha256"] for f,b in info["blocks"].items())):
                raise ValueError(st.name+" 照合が必要")
            verified=done
            def follow(prefix):
                doc=checked(plan.REPORT/(prefix+"-"+st.name+".json"))
                if doc and doc["source"]!=plan.sha(source):raise ValueError(st.name+" 集計の更新が必要")
                return doc
            assessment=follow("assess")
            if st.name not in ("special","policy","single"):
                pages[st.name]=dict(n=done,choices={k:dict(precision=v["precision"],access=v["access"],
                        length=v["length"],after_last=v["after_last"],count=v["count"],
                        first_switch=v["first_switch"],draws=v["draws"],short=v["short"])
                    for k,v in info["choices"].items()},pairs=info["pairs"],assess=None,
                    controls=controls(st.name,(st.name,)))
                if assessment:
                    result=assessment["result"]
                    pages[st.name]["assess"]=dict(lift=result["identity_opening"]["difference"],
                         judge=result["judge"]["confidence"],by_start=result["judge"]["all_starts"],
                         length=result["length"]["total"],
                         ranges=[v["gap_range"] for v in result["leave_one"].values()])
                    for name,choice in info["choices"].items():
                        pages[st.name]["choices"][name]["families"]={
                            k:v["first"] for k,v in choice["by_group"].items()}
                detail=follow("decisions")
                if detail:
                    s=detail["observer"]
                    decisions[st.name]=dict(tail=s["summary"]["tails"],last=s["summary"]["last"],
                        game_options=s["summary"]["options_in_game"],timing=s["discovery"]["sample"],
                        endings=s["summary"]["ending_by_mode"],
                        mate=detail["mate"]["results"]["start"])
                    periods=checked(plan.REPORT/("timing-"+st.name+".json"))
                    if periods:
                        if periods["source"]!=plan.sha(plan.REPORT/("decisions-"+st.name+".json")):
                            raise ValueError(st.name+" 早期と終盤の対応の確認")
                        decisions[st.name]["periods"]=periods
                    outlet=checked(plan.REPORT/("outlet-"+st.name+".json"))
                    if outlet:
                        if (outlet["source"]!=plan.sha(plan.REPORT/("decisions-"+st.name+".json")) or
                                outlet["candidate"]!=detail["candidate"]):
                            raise ValueError(st.name+" 王の継承と追加の機会を照合")
                        decisions[st.name]["outlet"]=outlet
                    opening=checked(plan.REPORT/("initiative-"+st.name+".json"))
                    if opening:
                        if opening["source"]!=plan.sha(plan.REPORT/("decisions-"+st.name+".json")):
                            raise ValueError(st.name+" 11手目の照合")
                        decisions[st.name]["opening"]={k:v for k,v in opening.items() if k!="examples"}
                    prevention=checked(plan.REPORT/("defense-"+st.name+".json"))
                    if prevention:
                        if prevention["source"]!=plan.sha(plan.REPORT/("decisions-"+st.name+".json")):
                            raise ValueError(st.name+" 一手前の検査を確認")
                        decisions[st.name]["prevention"]=prevention["first_threat"]
                        gain=checked(plan.REPORT/("mate-gain-"+st.name+".json"))
                        if gain:
                            if gain["source"]!=plan.sha(plan.REPORT/("defense-"+st.name+".json")):
                                raise ValueError(st.name+" 仮定を置いた得点の照合")
                            decisions[st.name]["gain"]=gain
                escape=follow("escapes")
                if escape:
                    for key,value in escape["escapes"].items():
                        pages[st.name]["choices"][key]["escape"]={k:value[k] for k in ("avoided","saved_wins")}
                routes=follow("routes")
                if routes:
                    for key,value in routes["routes"].items():
                        pages[st.name]["choices"][key]["routes"]=value
            elif assessment:
                special[st.name]=assessment["result"]
                if st.name=="policy":
                    first=checked(plan.REPORT/"first-choice-policy.json")
                    if first:
                        if first["source"]!=plan.sha(plan.REPORT/"assess-policy.json"):
                            raise ValueError("方針戦の初回判断の照合")
                        special["first"]=first["result"]
        stages.append(dict(name=st.name,title=TITLE[st.name],goal=st.games,stored=done+part,verified=verified))
    for pool in ("six","one"):
        s=checked(plan.REPORT/("select-"+pool+".json"))
        if s:
            if any(plan.sha(plan.REPORT/(k+".json"))!=v for k,v in s["inputs"].items()):
                raise ValueError("選抜結果の照合が必要")
            selected[pool]=s["picks"]
    time=datetime.now().astimezone().isoformat(timespec="seconds")
    state=plan.read(plan.BASE/"state.json") if (plan.BASE/"state.json").exists() else {}
    end=state["at"] if state.get("step")=="verified" else time
    share=allocation(plan.ROOT/"data"/"gpu-study.jsonl",int(datetime.fromisoformat(end).timestamp()))
    transfer=controls("transfer",("final64","final256")) if {"final64","final256"}<=pages.keys() else None
    audit=checked(plan.REPORT/"verified.json")
    if audit:
        if (audit["protocol"]!=protocol or audit["total"]["games"]!=sum(s["verified"] for s in stages)
                or state.get("step")!="verified" or state.get("stage")!="all" or not transfer
                or any(plan.sha(plan.REPORT/file)!=v for file,v in audit["reports"].items())):
            raise ValueError("最終確認の照合が必要")
    return dict(time=time,stages=stages,pages=pages,selected=selected,special=special,decisions=decisions,share=share,
                transfer=transfer,audit=audit,
                sum=sum(r["stored"] for r in stages),verified=sum(r["verified"] for r in stages),
                status=status(),protocol=protocol[:12])


def render(data):
    src=TEMPLATE.read_text(encoding="utf8")
    if src.count("/*DATA*/")!=1:raise ValueError("template")
    encoded=json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":"))
    return src.replace("/*DATA*/",encoded.replace("<",r"\u003c").replace("&",r"\u0026"))


def main():
    snap=snapshot()
    out=plan.BASE/"overview.html"
    part=out.with_suffix(".pending")
    part.write_text(render(snap),encoding="utf8")
    part.replace(out)
    print(snap["time"],snap["sum"],snap["verified"],snap["status"],out)


if __name__=="__main__":
    main()
