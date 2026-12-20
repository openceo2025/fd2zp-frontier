"""第17手。確認戦の棋譜と、リバーシから切って詰ませる唯一の手を照合する。"""
import json

from .arena import STORE, read, sha
from .core import State, rules
from .evidence import REPORT, store
from .trump import F, fingerprint, probe


def extract():
    key="reply15f4"
    name="0-2-000.npz"
    path=STORE/"trial256"/name
    locked=json.loads((REPORT/"test-trial256.json").read_text(encoding="utf8"))
    cfg,x,lines=read(path)
    j=730
    row=x[j]
    line=lines[j].tolist()
    if (locked["files"][name]!=sha(path) or cfg["rules"]!=locked["edition"]
            or cfg["sims"]!=256 or cfg["noise_plies"]!=16 or not cfg["full_reads"]
            or row[25]!=1059 or row[1]!=2 or row[3]!=-1 or row[8]!=26):
        raise ValueError("指定した棋譜と違います")
    checks={}
    for delay in (15,23):
        ru=rules(**dict(cfg["rules"][key],hold2=delay))
        a,nodes=probe(ru,2,line[:16])
        now=a[a[:,F["a3"]]>0,F["move"]].tolist()
        wait=a[a[:,F["b3"]]>0,F["move"]].tolist()
        if len(a)!=48 or a[:,F["offer"]].sum()!=48 or now!=[32971] or wait:
            raise ValueError("3手詰みの検査に失敗")
        checks[str(delay)]=dict(actions=len(a),now=now,wait=wait,nodes=nodes)
    s=State(2,rules(**cfg["rules"][key]))
    for m in line:
        if m not in s.moves():
            raise ValueError("棋譜内の非合法手")
        s.apply(m)
    if len(s.moves()):
        raise ValueError("未完の棋譜")
    return dict(tag="trial256", file=name, digest=sha(path), proof=fingerprint(),
                row=j, uid=int(row[25]), sims=cfg["sims"], noise=cfg["noise_plies"],
                nets=cfg["nets"], start="reversi", actual=line, checks=checks)


if __name__=="__main__":
    store("knight-gift",extract())
