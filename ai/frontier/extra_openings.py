"""端末の応答15と23を、初回96序盤・リバーシ追加32序盤とは違う盤で比べる。"""
import hashlib
import json

from .web_openings import build, first_six
from .arena import STORE, read, sha
from .core import State, rules, KEEP, TO
from .edition import game_rules
from .evidence import store


def after(start, turns, ru):
    s = State(start, ru)
    for move, target in turns:
        if move not in s.moves():
            raise ValueError("合法でない序盤")
        s.apply(move)
        if s.info()["stage"] == 1:
            action = KEEP if target is None else TO + target
            if action not in s.moves():
                raise ValueError("合法でない変更")
            s.apply(action)
        elif target is not None:
            raise ValueError("変更機会がない")
    if s.info()["ply"] != 6 or s.info()["stage"] != 0:
        raise ValueError("続行不能")
    return s.board()


def collect():
    old = build("pure", "wave", "frontier-b1", extra_reversi=16)
    ru = rules(**game_rules(old["trial"]))
    seen = {(s["start"], after(s["start"], s["turns"], ru)) for s in old["starts"]}
    groups = {(m, seat): {} for m in range(3) for seat in (0, 1)}
    sources = {}
    for f in sorted((STORE/"pure").glob("0-1-*.npz")):
        cfg, rows, lines = read(f)
        if (cfg["nets"] != ["lab/succession-a/s024","lab/seed-b/s040"]
                or rules(**cfg["rules"]["wave"]).tolist() != ru.tolist()):
            raise ValueError("序盤の条件が異なる")
        sources[f.name] = sha(f)
        for row, line in zip(rows, lines, strict=True):
            if row[0] != list(cfg["rules"]).index("wave"):
                continue
            turns = first_six(line)
            if turns is None:
                continue
            m, seat = int(row[1]), int(row[2])
            token = json.dumps(["frontier-b1", m, turns], separators=(",",":"))
            rank = hashlib.sha256(token.encode()).hexdigest()
            groups[m, seat][rank] = turns
    result = []
    for m in range(3):
        pools = [iter(sorted(groups[m, seat].items())) for seat in (1, 0)]
        for _ in range(16):
            for i, pool in enumerate(pools):
                for rank, turns in pool:
                    pos = (m, after(m, turns, ru))
                    if pos in seen:
                        continue
                    seen.add(pos)
                    result.append(dict(start=m, firstNet=i, rank=rank, turns=turns))
                    break
                else:
                    raise ValueError("未使用の序盤が不足")
    return dict(trial=old["trial"], inputs=sources, exclude=old["inputs"], starts=result)


if __name__ == "__main__":
    store("web-starts-frontier-b1-fresh", collect())
