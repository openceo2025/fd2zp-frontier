"""決勝の結果（reports/final.json）を、読みやすいページにする。出力は reports/page.html（公開用）と reports/index.html（手元で開く用）

  python -m frontier.page
見出し・案の名前・並べる順番は report/notes.json に書く（なければ自動の文になる）。
"""
import json, sys

from .core import KEEP, ROOT, TO, State, rules
from .show import text

REP = ROOT / "report"


def hole():
    """v1.0 のルールにあった抜け穴: ポーンを1つ取ってからリバーシに変えると、その場で勝ち"""
    s, out = State(0, rules()), []
    for m in ("e2e4", "d7d5", "b1c3", "d5e4"):
        s.apply(next(x for x in s.moves() if text(x) == m))
        if s.info()["stage"] and m != "d5e4":
            s.apply(KEEP)
    out.append([s.board(), 0, 28, "黒がポーンを1つ取り、"])
    s.apply(TO + 2)
    b = s.board()
    while s.info()["stage"] != 2:
        l = s.moves()
        assert len(l) == 1  # どちらもパスしかできない
        s.apply(l[0])
    assert s.info()["winner"] == 1 and s.board() == b
    n = [sum(c.isupper() for c in b), sum(c.islower() for c in b)]
    out.append([b, 2, -1, f"リバーシに変えると、{n[1]}対{n[0]}でその場で勝ち。"])
    return out


def build(src):
    d = json.load(open(src, encoding="utf-8"))
    f = REP / "notes.json"
    notes = json.load(open(f, encoding="utf-8")) if f.exists() else {}
    items = d["items"]
    base = notes.get("base", ["今のルール"])  # 見比べるために先頭に並べるルールの名前。残りは新しい案
    # 並べる順番（先頭がおすすめ）。notes.json の order に項目の文を書いて決められる。なければ点数の順
    order = [next(i for i, e in enumerate(items) if "|".join(e["text"]) == t) for t in notes.get("order", [])]
    order = order or sorted(range(len(base), len(items)), key=lambda i: -items[i]["q"]["total"])[:3]
    out, games = [], []
    for n, i in enumerate([*range(len(base)), *order], -len(base)):
        e, s = items[i], items[i]["s"]
        m = notes.get("items", {}).get("|".join(e["text"]), {})
        out.append(dict(name=base[n] if n < 0 else m.get("name", f"案{n + 1}"), why=m.get("why", ""), lines=m.get("lines", e["text"]), card=n >= 0,
                        first=[round(p, 4) for p in s["first"]], **{k: round(s[k], 3) for k in ("plies", "all3", "abrupt")}))
        games.append(e["replays"])
    body = (REP / "body.html").read_text(encoding="utf-8")
    o, b = out[0], out[len(base)]
    auto = dict(
        TITLE=f"{b['name']}なら、先手の勝率は{min(b['first']):.0%}〜{max(b['first']):.0%}",
        PLANS_H="直し方の案",
        NOTE="",
        PLANS="<p>先手の勝率は、50%に近いほど公平です。</p>",
        HOW=f"<p>同じAIどうしを、1つの案につき開始ルールごとに{items[0]['s']['games'] // 3}局ずつ戦わせました。人間どうしの結果ではありません。</p>",
        LEAD=f"今のルールでは{min(o['first']):.0%}〜{max(o['first']):.0%}とかたよっています。AIどうしを何千局も戦わせて調べました。",
    )
    for k, v in {**auto, **notes.get("text", {})}.items():
        body = body.replace(f"[[{k}]]", v)
    data = dict(items=out, games=games, best=len(base), hole=hole())
    h = (REP / "page.html").read_text(encoding="utf-8")
    h = h.replace("__GLYPHS__", (REP / "glyphs.svg").read_text(encoding="utf-8")).replace("__BODY__", body)
    h = h.replace("__DATA__", json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c"))
    out = ROOT / "reports"
    (out / "page.html").write_text(h, encoding="utf-8")
    (out / "index.html").write_text('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>body{margin:0}</style>' + h, encoding="utf-8")
    print(out / "page.html", len(h))


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else ROOT / "reports" / "final.json")
