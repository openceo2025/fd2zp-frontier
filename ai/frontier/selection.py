"""切り札のスクリーニング。均衡や決着不足を面白さで相殺しない。公開・自動採用はしない。"""
import argparse
import json
from pathlib import Path

from .balance import FIRST_MIN, FIRST_MAX, GAP, FINAL_MIN, TOL

ROOT = Path(__file__).resolve().parents[1]
# 全て小さい方を好む。欠測は 0 点には変換しない。
AXES = ("blocked", "rushed", "dead", "thin", "miss", "squeeze", "transparent", "closing", "unavailable", "timing_gap")
# 切り替える利を5手後に見出す率は、実際の勝敗と食い違ったので診断用に残す。
RANKED = tuple(k for k in AXES if k!="transparent")


def gates(card):
    b=card["balance"]
    first=[r["value"] for r in b["first"]]
    finals=[r["value"] for r in b["finals"]]
    deficits=dict(first=max(FIRST_MIN-min(first),max(first)-FIRST_MAX),
                  gap=b["gap"]-GAP, finals=FINAL_MIN-min(finals))
    worst=max(deficits.values())
    return dict(first=first, finals=finals, gap=b["gap"], cut=b["cut"], excess=worst,
                deficits=deficits, point=worst<=TOL,
                interval=b["conditional_balance"] and b["conditional_finals"])


def axes(card,access):
    """優劣は各指標の向きだけで判定。各指標の値の大きさを足し合わせない。"""
    def lack(v):
        return None if v is None else 1-v
    t=card["turns"]
    a=access["starts"] if access else None
    # リバーシ→チェスの入口。リバーシ開始、囲碁開始後の両方を別々に検査。
    blocked=[a[2][0]["no_voluntary"],a[1][1]["no_voluntary"]] if a else []
    if None in blocked:
        blocked=[]
    behind=(access or {}).get("behind",{})
    return dict(blocked=max(blocked,default=None), rushed=card["early"],
                dead=card["tails"]["late20"], thin=lack(card["after_change"]["options"]),
                miss=lack(t["escape"]), squeeze=t["squeeze"], transparent=lack(t["retained"]),
                closing=lack(card["after_change"]["meaningful"]),
                unavailable=lack(behind.get("floor")),timing_gap=behind.get("difference"))


def dominates(a,b):
    """全軸で同等以上、少なくとも一つで勝る。欠測は比較保留。"""
    if any(a[k] is None or b[k] is None for k in RANKED):
        return False
    return all(a[k]<=b[k] for k in RANKED) and any(a[k]<b[k] for k in RANKED)


def screen(environment):
    """各条件を個別に通過した案同士だけで、最も不利だった値を比較する。"""
    names=set.intersection(*(set(cards) for cards,_ in environment.values()))
    if not names:
        raise ValueError("共通案なし")
    rows={}
    for key in sorted(names):
        results={}
        configs=[]
        for tag,(cards,access) in environment.items():
            card=cards[key]
            # 過去のカードでは後から追加した任意の条件を省略している。
            # 既存のコミ等の欠測まで0とみなさない。
            configs.append({"spark":0,"heirs":0,"response":0,**card["rule"]})
            item=access.get(key)
            if item and card["rule"].get("changes",2)>0 and item["overall"][0]["n"]!=card["n"]-card["balance"]["cut"]:
                raise ValueError(f"{tag} の access を更新してください")
            results[tag]=dict(n=card["n"],**gates(card),axes=axes(card,item))
        if not all(d==configs[0] for d in configs):
            raise ValueError(f"条件間で同名の案が異なります {key}")
        def worst(k):
            vals=[v["axes"][k] for v in results.values()]
            return None if None in vals else max(vals)
        rows[key]=dict(tests=results,point=all(r["point"] for r in results.values()),
                       interval=all(r["interval"] for r in results.values()),
                       excess=max(r["excess"] for r in results.values()),
                       axes={k:worst(k) for k in AXES})
    eligible=[k for k,v in rows.items() if v["point"] and all(v["axes"][j] is not None for j in RANKED)]
    for k,v in rows.items():
        v["front"]=k in eligible and not any(dominates(rows[j]["axes"],v["axes"]) for j in eligible)
    return rows


def load(tag,width):
    cache=ROOT/"data"/"insight"/f"card-{tag}-w{width}.json"
    file=ROOT/"data"/"access"/f"{tag}.json"
    return json.loads(cache.read_text(encoding="utf8"))["items"],json.loads(file.read_text(encoding="utf8")) if file.exists() else {}


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--width",type=int,default=2)
    p.add_argument("--show",type=int,default=10)
    a=p.parse_args()
    d=screen({tag:load(tag,a.width) for tag in a.tags})
    ordered=sorted(d, key=lambda k:(not d[k]["interval"],not d[k]["point"],not d[k]["front"],d[k]["excess"],k))
    out=ROOT/"data"/"insight"/("screen-"+"-".join(a.tags)+f"-w{a.width}.json")
    out.write_text(json.dumps({k:d[k] for k in ordered},ensure_ascii=False,allow_nan=False),encoding="utf8")
    print("共通案",len(d),"点で通過",sum(v["point"] for v in d.values()),"探索中の区間内",sum(v["interval"] for v in d.values()),
          "均衡を通った非劣案",[k for k in ordered if d[k]["front"]])
    def pp(p):
        return "-" if p is None else f"{100*p:.1f}"
    print("案 条件からの最大超過pt 各試験の開始得点率/差/決着率 最も悪い条件での各指標の不足率",*AXES)
    for k in ordered[:a.show]:
        v=d[k]
        print(k,pp(max(0,v["excess"])),
              *[",".join(map(pp,r["first"]))+"/"+pp(r["gap"])+"/"+",".join(map(pp,r["finals"])) for r in v["tests"].values()],
              *(pp(v["axes"][m]) for m in AXES))


if __name__=="__main__":
    main()
