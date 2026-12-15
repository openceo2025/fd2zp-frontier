"""比較に使う2つの局面と、配信と同じ重みの試行結果だけを抽出する。"""
import json
from .fifth_reader import source,REPORT,ROOT,summarize


def make():
    digest,proof=source()
    result=[]
    players={}
    for name in ("reader","b40","a50"):
        item=json.loads((REPORT/f"fifth-{name}.json").read_text(encoding="utf8"))
        if item["source"]["proof"]!=digest:raise ValueError("別の問題集")
        rows=item["trials"]
        players[name]=rows
        print(name,summarize(rows))
    for idx,j in [(2434,1),(2459,0)]:
        r=next(x for x in proof if x["tag"]=="pure" and x["index"]==idx)
        t=r["answer"][j]
        a,=[p for p in t if p["flags"][0]]
        if (not a["flags"][1] or any(q["flags"][0] for q in r["answer"][1-j])
                or r["actor"]!="W" or r["key"]!="wave"):
            raise ValueError("唯一の5手詰め")
        # C++ の番号から論理和を取らず、3手目を選んでからその後の全ての応手を詰める。
        replies=[]
        for b,opts in a["line"]:
            if not opts or any(not defense for _,defense in opts):raise ValueError("石数勝ち")
            third=[dict(put=c,mates=[dict(reply=d,ends=e) for d,*e in defense]) for c,defense in opts]
            replies.append(dict(answer=b,attacks=third))
        wrong=[[p["a"],p["stop"][0]] for p in t if not p["flags"][0]]
        trials=[]
        for name,rows in players.items():
            group=[r for r in rows if r["tag"]=="pure" and r["index"]==idx]
            if len(group)!=3:raise ValueError("解答数")
            for g in group:
                if g["correct"]!=(g["first"]==a["a"]):raise ValueError("初手")
                trials.append([name,g["n"],g["first"],g["success"]])
        result.append(dict(index=idx,prefix=r["prefix"],first=a["a"],wrong=wrong,replies=replies,ai=trials))
        if idx==2434:
            test,=[z for z in players["a50"] if z["index"]==idx and z["n"]==256]
            b,c,mode,end=test["steps"][0]
            d,e=end[0]
            if not test["correct"] or test["success"] or mode!=0:raise ValueError("5手目の試行")
            result[-1]["miss"]=[test["first"],b,c,d,e]
    return result


if __name__=="__main__":
    booklet=make()
    dest=ROOT.parent/"apps/web/src/study/turning.json"
    body="[\n"+",\n".join(json.dumps(p,separators=(",",":")) for p in booklet)+"\n]\n"
    if not dest.exists():dest.write_text(body,encoding="utf8")
    if dest.read_text(encoding="utf8")!=body:raise ValueError("変更があります")
    print(dest)
