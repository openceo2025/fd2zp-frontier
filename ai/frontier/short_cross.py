"""β1で6手目からリバーシの切り返しを試す。配布版・読みの設定・棋譜を照合。"""
import argparse
import json
import time

from .cold import SetPlayer, code, normalize, spec
from .core import ROOT, rules
from .edition import game_rules
from .evidence import REPORT
from .short_web import play
from .train import check_stop, low_priority
from .web_openings import build


DIR = ROOT/"data"/"browser"/"cross"
MODELS = ("A50","B40")
READS = (256,64)


def starts():
    doc = build("pure","wave","frontier-b1",extra_reversi=16)
    old = json.loads((REPORT/"web-starts-frontier-b1.json").read_text(encoding="utf8"))
    if old!=dict(doc,starts=doc["starts"][:96]):
        raise ValueError("旧試験の序盤と異なります")
    rows = doc["starts"][64:]
    if (len(rows)!=64 or any(r["start"]!=2 or len(r["turns"])!=6 for r in rows)
            or len({r["rank"] for r in rows})!=64):
        raise ValueError("比較する盤面数")
    return rows


def schedule():
    for i in range(32):
        for sims in READS:
            for j in (i+32,i):
                for seat in (0,1):
                    yield j,sims,seat


def compare(model,verify=False):
    boards = starts()
    DIR.mkdir(parents=True,exist_ok=True)
    pool = json.loads((REPORT/"short-web.json").read_text(encoding="utf8"))
    base = {(row["opening"]-67,row["seat"]):row for row in pool["lines"]
            if row["opening"]>=67 and row["depth"]==5}
    if len(base)!=64:
        raise ValueError("A50の基準64局")
    out = []
    begun = time.monotonic()
    with SetPlayer() as rival:
        info = dict(spec(rival),model=model,depth=5,openings=code(boards))
        if (info["reader"]!=pool["spec"]["reader"] or info["width"]!=pool["spec"]["width"]
                or pool["spec"]["sims"]!=64 or info["assets"]["a50.bin"]!=pool["spec"]["opponent"]["weights"]
                or info["assets"]["a50.wasm"]!=pool["spec"]["opponent"]["wasm"]):
            raise ValueError("読み手の条件")
        ru = rules(**game_rules(info["edition"]))
        key = code(info)
        for i,sims,seat in schedule():
            check_stop()
            rival.model,rival.sims = model,sims
            opening = boards[i]
            path = DIR/f"{model}-{key}-{i:02d}-{sims}-{seat}.json"
            prior = None
            ref = i<32 and model=="A50" and sims==64
            if ref:
                prior = normalize(base[i,seat]["entry"])
            elif path.exists():
                prior = json.loads(path.read_text(encoding="utf8"))["entry"]
            elif verify:
                raise ValueError(("未実施",path.name))
            game = normalize(play(rival,ru,opening,5,seat,prior))
            row = dict(key=key,model=model,sims=sims,i=i,seat=seat,rank=opening["rank"],entry=game)
            if ref and prior!=game:
                raise ValueError("元の64局")
            if not ref:
                if prior is None:
                    tmp = path.with_suffix(".pending")
                    tmp.write_text(json.dumps(row,separators=(",",":")),encoding="utf8")
                    tmp.replace(path)
                if json.loads(path.read_text(encoding="utf8"))!=row:
                    raise ValueError("版・対局条件・棋譜が一致しません")
            out.append(row)
            if not verify:
                print(model,len(out),i,sims,seat,game["score"],game["finish"]["ply"],
                      round(time.monotonic()-begun,1),flush=True)
    return dict(info=info,boards=boards,games=out)


if __name__=="__main__":
    p = argparse.ArgumentParser()
    p.add_argument("model",choices=MODELS)
    p.add_argument("--verify",action="store_true")
    a = p.parse_args()
    low_priority()
    result = compare(a.model,a.verify)
    print(a.model,len(result["games"]))
