"""王手を解いた応手での切り返しを追加する独立ビルド。通常と旧試験の DLL を保持。"""
import hashlib

from .build import ROOT, build as compile_dll
from .even_build import source as original, encode as first, decode as earlier
from .window_build import once


def encode(spec):
    if "check_reply" not in spec:
        return first(spec)
    s = spec.copy()
    if s.pop("check_reply") is not True or any(k in s for k in ("even_from","counter","quiet_king")):
        raise ValueError("王手応答の条件")
    required = dict(response=1, order=1, right1=2, right2=3, changes=2)
    if (any(s.get(k)!=v for k,v in required.items()) or s.get("spark",0)<=0 or
            any(s.get(k,0) for k in ("again","limit1","limit2","free2","hold1"))):
        raise ValueError("王手応答は正順・各1回・2番目の待ちと直後の応答でのみ使用")
    # 通常ライブラリは3を受け取らない。既存の窓は4以降で spark=0。
    return dict(s,response=3)


def decode(spec):
    if spec["response"] == 3:
        return dict(spec,response=1,check_reply=True)
    return earlier(spec)


def source():
    src = original()
    r = src["rules.hpp"].decode("utf8")
    r = once(r, "u8 reason, taken, priorTaken;", "u8 reason, taken, priorTaken, answeredCheck;")
    r = once(r, "  bool captureWindow() const {", """  // MOVE の時点で調べる。初期配置からの王手は対象外。
  bool checkReply() const {
    return ru->i(RESPONSE)==3 && mode==CHESS && phase==2 && phasePly>0
        && mayChange(turn,2) && inCheck(turn);
  }
  bool captureWindow() const {""")
    r = once(r, "return k && ((r!=1", """if (r==3) return answeredCheck || (k && priorTaken>=k);
    return k && ((r!=1""")
    r = once(r, "const u64 before=occ[turn^1];", """answeredCheck = (u8)checkReply();
    const u64 before=occ[turn^1];""")
    r = once(r, "passes = taken = priorTaken = 0;", "passes = taken = priorTaken = answeredCheck = 0;")
    # 検査は指す前、選択権の判定は従来どおり合法手かつ終局判定の後。
    src["rules.hpp"] = r.encode("utf8")
    f = src["search.hpp"].decode("utf8")
    # 既存モデルで未学習の ID を数値として入力しない。応答可能なら実際の残り手数は 0。
    f = once(f, "s.stage == CHANGE || (r.i(RESPONSE)", "s.stage == CHANGE || s.checkReply() || (r.i(RESPONSE)")
    f = once(f, "g[63]=-.5f*r.v[RESPONSE];", "g[63]=-.5f*(r.i(RESPONSE)==3 ? 1.f : r.v[RESPONSE]);")
    src["search.hpp"] = f.encode("utf8")
    return src


def headers():
    data = source()
    digest = hashlib.sha256(b"".join(data.values())).hexdigest()[:20]
    root = ROOT / "data" / "reply" / digest
    root.mkdir(parents=True, exist_ok=True)
    for name,raw in data.items():
        path = root/name
        if not path.exists():
            path.write_bytes(raw)
        if path.read_bytes()!=raw:
            raise ValueError("試験ソースが一致しません")
    return root


def build():
    return compile_dll(headers())
