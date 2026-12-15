"""王の二択を対局で測る。FRONTIER_TWIN=1。実験版だけに宣言 TO+3 を足す。"""
import hashlib
import json

from .build import ROOT,build as compile_dll
from .one_build import plan as ordinary,source as original,encode as earlier,decode as backward
from .window_build import once


def encode(spec):
    v=dict(spec)
    extra=v.pop("quiet_king",False)
    if v.get("kpass",1) not in (0,1):raise ValueError("内部の数値は指定できません")
    if "counter" in v or "even_from" in v:v=earlier(v)
    elif v.get("response",0) not in (0,1,2):raise ValueError("試験版の符号")
    if extra:
        if (extra is not True or v.get("kpass")!=1 or v.get("order")!=1 or v.get("crown",0)<1 or
            v.get("changes")!=2 or v.get("right1")!=2 or v.get("right2")!=3 or
            any(v.get(k,0) for k in ("nocheck","heirs","free2","again","kingback","limit1","limit2"))):
            raise ValueError("王二択は正順・期限なし・継承ありのみ")
        v["kpass"]=2
    return v


def decode(spec):
    base=backward(spec)
    return dict(base,kpass=1,quiet_king=True) if base["kpass"]==2 else base


def source():
    src=original()
    r=src["rules.hpp"].decode("utf8")
    r=once(r,"bool crown(int c) {","bool crown(int c, bool alternate=false) {\n    bool skipFirst=alternate;")
    r=once(r,"if (chessOk(c)) {","if (!alternate && chessOk(c)) {")
    r=once(r,"if (!chessOk(c)) continue;", """if (!chessOk(c)) continue;
        // 最初の合法な自王を見つけたら、その自王を使う残りの全ての組を除く。
        if (skipFirst) {skipFirst=false; break;}
        if (alternate && inCheck(c^1)) return false;""")
    r=once(r,"doChange(int m, bool full) {", "doChange(int m, bool full, bool alternate=false) {")
    r=once(r,"      crown(c);","      crown(c,alternate);")
    r=once(r,"if (o >> m & 1) out[n++] = (u16)(TO + m);","""if (o >> m & 1) out[n++] = (u16)(TO + m);
      if (ru->i(KPASS)==2 && (o&1) && mode==REV && phase==2) {
        State other=*this;
        if (other.crown(turn,true)) out[n++]=(u16)(TO+3);
      }""")
    r=once(r,"doChange(m - TO, full);","doChange(m==TO+3?CHESS:m-TO, full, m==TO+3);")
    src["rules.hpp"]=r.encode("utf8")
    f=src["search.hpp"].decode("utf8")
    # この宣言と同時には決して選べない「リバーシに変更」の出力を使う。
    f=once(f,"if (m >= KEEP) return", "if (m==TO+3) m=TO+REV;\n  if (m >= KEEP) return")
    f=once(f,"if (lm[i] == TO + CHESS) {","if (lm[i] == TO + CHESS || lm[i] == TO+3) {")
    f=once(f,"g[59] = r.v[KPASS],", """g[59] = r.i(KPASS)==2 ?
      ((s.phase==1 && s.mode==GO) || (s.phase==2 && s.mode==REV) ? 2.f : 1.f) : r.v[KPASS],""")
    src["search.hpp"]=f.encode("utf8")
    return src


def headers():
    data=source()
    digest=hashlib.sha256(b"".join(data.values())).hexdigest()[:20]
    root=ROOT/"data"/"twin"/digest
    root.mkdir(parents=True,exist_ok=True)
    for name,raw in data.items():
        file=root/name
        if not file.exists():file.write_bytes(raw)
        if file.read_bytes()!=raw:raise ValueError("実験ソースの不一致")
    return root


def build():
    return compile_dll(headers())


def plan():
    base=ordinary()
    out={}
    for k in ("wave","even3","open3","one3","plus3"):
        out[k]=base[k]
        out[k+"-q"]=dict(base[k],quiet_king=True)
    return out


def export(name,spec):
    path=ROOT/"data"/"arena"/(name+".json")
    path.parent.mkdir(parents=True,exist_ok=True)
    text=json.dumps(spec,ensure_ascii=False,indent=2)+"\n"
    if not path.exists():path.write_text(text,encoding="utf8")
    if path.read_text(encoding="utf8")!=text:raise ValueError("異なる実験計画")
    print(path)


if __name__=="__main__":
    from .core import TWIN,rules,rules_dict
    if not TWIN:raise ValueError("FRONTIER_TWIN=1")
    for k,v in plan().items():
        a=rules(**v)
        if list(a)!=list(rules(**rules_dict(a))):raise ValueError(k)
    export("twins",plan())
