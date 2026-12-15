"""Webで挑む32盤に、同じ相手に5手読みの側が指した手順を添える。"""
import argparse
from hashlib import sha256
import json

from .evidence import REPORT, ROOT

OUT = ROOT.parent/"apps/web/src/study/course.json"
WEB = ROOT.parent/"apps/web/src/game/portable"


def pack(turns):
    out=[]
    for token,to in turns:
        if token not in range(49153) or to not in (None,0,1,2):
            raise ValueError("手の範囲")
        out.append(token if to is None else token+((to+1)<<16))
    return out


def course(records,boards):
    if len(boards)!=64 or len({b["rank"] for b in boards})!=64:
        raise ValueError("序盤の重複")
    cases=[]
    for board in boards[32:]:
        if board["start"]!=2 or len(board["turns"])!=6:
            raise ValueError("リバーシの6手")
        cases.append(dict(start=pack(board["turns"]),games={}))
    for row in records:
        j=row["i"]
        if j<32:
            continue
        if (row["model"] not in ("A50","B40") or row["sims"] not in (64,256) or row["seat"] not in (0,1)
                or j>=64 or row["rank"]!=boards[j]["rank"]):
            raise ValueError("組み合わせ")
        label=f'{row["model"]}-{row["sims"]}-'+"BW"[row["seat"]]
        case=cases[j-32]["games"]
        if label in case:
            raise ValueError("同じ対戦条件")
        entry=row["entry"]
        case[label]=dict(line=pack(entry["line"]),**entry["finish"])
    return cases


def create():
    doc=json.loads((REPORT/"short-cross.json").read_text(encoding="utf8"))
    for name in ("A50","B40"):
        cfg=doc["conditions"][name]
        if cfg["depth"]!=5 or cfg["model"]!=name or cfg["edition"]["id"]!="frontier-b1":
            raise ValueError("試験版")
        for key,value in cfg["assets"].items():
            if sha256((WEB/key).read_bytes()).hexdigest()!=value:
                raise ValueError("配布するAIの重みが変わりました")
    data=course(doc["new"],doc["boards"])
    if any(len(v["games"])!=8 for v in data):
        raise ValueError("棋譜不足")
    return json.dumps(data,separators=(",",":"),sort_keys=True)+"\n"


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--write",action="store_true")
    args=p.parse_args()
    text=create()
    if args.write:
        OUT.write_text(text,encoding="utf8",newline="\n")
    if OUT.read_text(encoding="utf8")!=text:
        raise ValueError("試遊用の棋譜が一致しません")
    print("32 openings, 256 complete records",len(text))
