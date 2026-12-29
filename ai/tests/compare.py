"""公式エンジン（packages/engine）にでたらめな対局をさせ、C++ 版で再現して、合法手・盤面・結果が同じか確かめる。

  python tests/compare.py 1500      正式ルール v1.0 の1500局ぶん
  python tests/compare.py 1500 --archive-13     旧棋譜の再現
  python tests/compare.py 1500 --beta     試験版を同じ方法で照合
  python tests/compare.py 1500 --edition frontier-b1     旧版も指定できる
"""
import json, os, pathlib, subprocess, sys

if "--archive-13" not in sys.argv and "--beta" not in sys.argv and ("--edition" not in sys.argv or "frontier-v1" in sys.argv):
    os.environ.setdefault("FRONTIER_REPLY", "1")

AI = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(AI))
from frontier.core import *
from frontier.edition import game_rules

count = next((int(a) for a in sys.argv[1:] if a.isdigit()),1500)
name=sys.argv[sys.argv.index("--edition")+1] if "--edition" in sys.argv else None
args=["--edition", name] if name else ["--beta"] if "--beta" in sys.argv else ["--archive-13"] if "--archive-13" in sys.argv else []
cmd = ["node", "ai/tests/compare.mjs", str(count), "-"] + args
worker = subprocess.Popen(cmd,cwd=AI.parent,stdout=subprocess.PIPE,encoding="utf-8")
version = json.loads(worker.stdout.readline())
rule = game_rules(version)
assert bool(version)==("--archive-13" not in args) and (not name or version["id"]==name)
print(version or "v1.3",flush=True)
games = (json.loads(line) for line in worker.stdout)
n = ends = 0
by = {}
for gi, g in enumerate(games):
    s = State(g["start"], rules(**rule))
    for si, st in enumerate(g["steps"]):
        i = s.info()
        assert s.board() == st[0], (gi, si, "盤面", s.board(), st[0])
        assert i["stage"] == st[1], (gi, si, "段階", i, st[1])
        mine, want = set(s.moves().tolist()), set(st[2])
        if not st[1]:
            assert (i["turn"], i["mode"]) == (st[4], st[5]), (gi, si, "手番", i)
        pts = lambda ms: {m & ~0x1C0 if (m & 0xC000) == 0x8000 else m for m in ms}
        if mine != want:  # チェスが残っていないときは駒種をまとめている
            assert pts(mine) == pts(want) and len(mine) == len(pts(want)), (gi, si, "合法手", i, sorted(mine ^ want)[:20], st[0])
        s.apply(st[3])
        n += 1
    assert s.board() == g["board"], (gi, "最後の盤面")
    i = s.info()
    if g["end"]:
        w, why, sc = g["end"]
        assert (i["winner"], REASONS[i["reason"]]) == (w, why), (gi, "結果", i, g["end"])
        if sc:
            assert abs(s.score() - (sc["W"] - sc["B"])) < 1e-3, (gi, "点数", s.score(), sc)
        by[why] = by.get(why, 0) + 1
        ends += 1
assert worker.wait()==0 and gi+1==count
print(f"{count}局 {n}局面 すべて一致。終局{ends}局 {by}")
