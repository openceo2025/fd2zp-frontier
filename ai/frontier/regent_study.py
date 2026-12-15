"""王を指定する研究問題。第132節のTypeScript検証済みの枝だけを使う。"""
from collections import Counter
import hashlib
import json

from .core import ROOT
from .evidence import store
from .regent_cases import DIR

EXAMPLES=(("pure",2522,(33120,33112,33118)),("pure",55,(33099,33100,33106)),
          ("pure",219,(33125,33112,33113)),("pure",475,(32812,32813,33121)))


def outcome(a,b):
    quiet="second" if b["wins"] else "first"
    if a["wins"] or b["wins"]:
        return ("reversal-" if a["lose"] or b["lose"] else "mate-")+quiet
    return "avoid-"+("second" if a["lose"] else "first")


def rows():
    report=json.loads((ROOT/"reports/frontier-next/regent-checked.json").read_text(encoding="utf8"))
    def read(path,key):
        text=path.read_text(encoding="utf8").strip()
        if hashlib.sha256(text.encode()).hexdigest()!=report[key]:raise ValueError("Web検証ファイルの照合")
        return json.loads(text)
    checked=read(DIR/"checked.json","output")
    items=read(DIR/"guard-both.json","input")
    totals=Counter()
    source={}
    samples={}
    for doc,row in zip(checked,items,strict=True):
        index=doc["index"]
        tag=doc["tag"]
        if (tag,index)!=(row["tag"],row["index"]):raise ValueError("棋譜")
        for z in doc["choices"]:
            a,b=z["normal"],z["second"]
            if b["check"] or a["k"][doc["actor"]]==b["k"][doc["actor"]]:raise ValueError("王の位置")
            group=outcome(a,b)
            totals[group]+=1
            source.setdefault(group,set()).add((tag,index))
            key=(tag,index,tuple(z["moves"]))
            if key in EXAMPLES:
                if key in samples:raise ValueError("重複")
                samples[key]=dict(tag=tag,index=index,prefix=row["prefix"],**z)
    if len(samples)!=len(EXAMPLES):raise ValueError("選んだ問題")
    return [samples[z] for z in EXAMPLES],dict(checked=report["output"],totals=totals,
                        entries={k:len(v) for k,v in source.items()},selected=EXAMPLES)


if __name__=="__main__":
    puzzles,report=rows()
    path=ROOT.parent/"apps/web/src/study/choose-king.json"
    text=json.dumps(puzzles,separators=(",",":"))+"\n"
    if not path.exists():path.write_text(text,encoding="utf8")
    if text!=path.read_text(encoding="utf8"):raise ValueError("別の問題があります")
    store("regent-selected",report)
