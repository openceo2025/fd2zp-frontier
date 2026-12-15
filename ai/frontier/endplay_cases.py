"""端末で動かせるリバーシの読み切り問題。盤面の作成には全着手履歴を使う。"""
import argparse
import json

from .arena import prepare
from .core import State, rules
from .edition import game_rules
from .endings import squares
from .evidence import REPORT, ROOT
from .short_course import pack
from .short_web import move

OUT = ROOT.parent/"apps/web/src/study/discs.json"


def candidate(ru,index,row):
    trap = row["kind"]=="reply"
    history = row["turns"][:-1] if trap else row["turns"]
    s = State(0,ru)
    seq=[]
    for t in history:
        move(s,seq,t)
    if s.board()!=row["layout"]:
        raise ValueError("開始図")
    pts=squares(s)
    # 全候補に見落としの余地がある場合は、相手の勝てる手を1か所に絞る応用問題。
    only=trap and all(x[2]>0 for x in pts.values())
    mask=[at for at,(v,n,a,b) in pts.items() if (n-a==1 if only else a>0 if trap else v>=0)]
    if len(pts)<3 or not mask or len(mask)==len(pts):
        return
    if trap and any(x[0]>=0 for x in pts.values()):
        raise ValueError("受けの問題に安全な手が含まれています")
    if trap:
        move(s,seq,row["turns"][-1])
        if row["attack"][0]!=row["turns"][-1][0]:
            raise ValueError("誘う手")
    other={str(x):a[0] for x,a in squares(s).items()}
    if row["options"]!=other or s.info()["turn"]!=row["side"]:
        raise ValueError("応手")
    values={k:other[str(token&63)] for k,token in row["answers"].items()}
    item=dict(number=index,only=only,position=pack(history),answers=row["answers"],
              attack=row["attack"][0] if trap else None)
    return dict(game=tuple(row["record"]),shape=(s.info()["turn"],"".join("." if c=="." else "+" if c.isupper() else "-" for c in row["layout"])),item=item,kind=row["kind"],actor=1-row["side"] if trap else row["side"],
                left=row["layout"].count("."),n=len(pts),count=len(mask),behind=row["behind"],
                draw=max(v[0] for v in pts.values())==0,loss=values["A50-256"]<0,
                tied=values["A50-256"]==0,reader=values["depth5"]>=0,
                marks=sorted(mask),index=index)


def select(candidates):
    chosen=[]
    # 複数の答えや引き分け、短い読みが勝ったときも負けたときも含める。
    # 対局の実績の推定はこの出題例で行わない。
    def find(kind,test,score):
        pool=[a for a in candidates if a["kind"]==kind and not any(a["shape"]==c["shape"] or a["game"]==c["game"] for c in chosen)]
        if not pool:
            raise ValueError("候補の不足")
        fit=[a for a in pool if test(a)]
        chosen.append(min(fit or pool,key=lambda r:(score(r),r["index"])))
    for kind in ("play","reply"):
        find(kind,lambda a:a["count"]==2,lambda a:(a["left"],a["n"]))
        # 配布256探索が落とした白黒の実例。最善時の反例として選ぶ。結果は全体集計に戻さない。
        find(kind,lambda a:a["index"]==(111 if kind=="reply" else 124),lambda a:a["n"])
        find(kind,lambda a:a["draw"] if kind=="play" else a["tied"],lambda a:(a["n"],a["left"]))
        find(kind,lambda a:a["count"]==1 and a["behind"],lambda a:(-a["n"],a["left"]))
        find(kind,lambda a:not a["loss"] and not a["reader"],lambda a:(a["left"],-a["n"]))
        find(kind,lambda a:a["count"]>=3,lambda a:(-a["count"],-a["n"]))
        find(kind,lambda a:a["actor"]==1 and not a["item"]["only"],lambda a:(-a["n"],a["left"]))
        find(kind,lambda a:a["index"]==(701 if kind=="reply" else 518),lambda a:a["n"])
    return chosen


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--write",action="store_true")
    args=p.parse_args()
    data=json.loads((REPORT/"endplay.json").read_text(encoding="utf8"))
    prepare(1)
    ru=rules(**game_rules(data["meta"]["spec"]["edition"]))
    opts=[candidate(ru,i,r) for i,r in enumerate(data["questions"])]
    final=select([r for r in opts if r is not None])
    for r in final:
        print(r["kind"],r["index"],r["actor"],r["left"],r["n"],r["marks"],
              r["loss"],r["tied"],r["reader"],r["item"]["attack"])
    text=json.dumps([r["item"] for r in final],separators=(",",":"),allow_nan=False)+"\n"
    if args.write:
        OUT.write_text(text,encoding="utf8",newline="\n")
    if OUT.read_text(encoding="utf8")!=text:
        raise ValueError("配布データの不一致")


if __name__=="__main__":
    main()
