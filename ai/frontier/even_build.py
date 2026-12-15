"""駒の枚数で2回目の待ちを例外にする独立ビルド。旧版の再生用DLLを保持する。"""
import hashlib

from .build import ROOT,build as compile_dll
from .window_build import source as original,encode as first,decode as earlier,once


def encode(spec):
    if "even_from" not in spec:return first(spec)
    if "counter" in spec:raise ValueError("異なる切り返し機構の併用")
    s=spec.copy()
    start=s.pop("even_from")
    test=s.pop("count_test",0)
    if start not in range(1,32,2) or test not in (0,1,2,3):
        raise ValueError("枚数条件の範囲")
    s=first(dict(s,counter=4))  # 1人1回・期限なし・正順等の前提を確認。
    s["response"]=-(100*int(test)+int(start))
    return s


def decode(spec):
    if spec["response"]>=0:return earlier(spec)
    test,ply=divmod(-int(spec["response"]),100)
    return dict(spec,response=0,even_from=ply,count_test=test)


def source():
    src=original()
    extra=(ROOT/"experiments"/"even.inc").read_text(encoding="utf8")
    r=src["rules.hpp"].decode("utf8")
    mark="  bool crown(int c) {"
    r=once(r,mark,extra+"\n"+mark)
    r=once(r,"mayReplyNow() && mode==REV && c==turn ? 1",
             "(mayReplyNow() || evenNow(c)) && mode==REV && c==turn ? 1")
    r=once(r,"if (!mayReplyNow() && !captureWindow())",
             "if (!mayReplyNow() && !evenNow(c) && !captureWindow())")
    src["rules.hpp"]=r.encode("utf8")
    f=src["search.hpp"].decode("utf8")
    f=once(f,"if (s.phase==2) hold=freeReply ? 0 : later;",
             """const bool less = s.stage==CHANGE && s.evenNow(s.turn);
  if (s.phase==2) hold=(freeReply || less) ? 0 : later;""")
    f=once(f,"freeReply && s.mode==REV ? 1.f","(freeReply || less) && s.mode==REV ? 1.f")
    f=once(f,"if (r.i(CROWN) && s.chessAhead()) {",
             """if (s.rescue() && (s.phase==1 || (s.phase==2 && (s.mode==REV || s.phasePly<later)))) {
      int off=s.phase==1?41:38;
      g[off]=-.125f*(1+s.rescue()/100);
      g[off+1]=std::max(0,s.rescue()%100-(s.phase==1?0:s.phasePly))/40.f;
    }
    if (r.i(CROWN) && s.chessAhead()) {""")
    src["search.hpp"]=f.encode("utf8")
    # 着手前の全手検査。実際には選ばなかった早期宣言や、初手のみの例外を拾う。
    for key,old,new in [
        ("observer","HOLD1:HOLD2) || s.captureThreshold();","HOLD1:HOLD2) || s.captureThreshold() || s.earlyPossible();"),
        ("five","&& !s.captureThreshold())return 0;","&& !s.captureThreshold() && !s.earlyPossible())return 0;"),
        ("door","if (!s.captureThreshold() && s.phasePly","if (!s.captureThreshold() && !s.earlyPossible() && !s.rescue() && s.phasePly"),
        ("door","if (!s.ru->i(HEIRS) && 2*","if (!s.earlyPossible() && !s.rescue() && !s.ru->i(HEIRS) && 2*"),
        ("door","s.ru->i(HOLD2) || s.captureThreshold()))","s.ru->i(HOLD2) || s.captureThreshold() || s.earlyPossible()))")]:
        name=key+".hpp"
        src[name]=once(src[name].decode("utf8"),old,new).encode("utf8")
    return src


def headers():
    data=source()
    digest=hashlib.sha256(b"".join(data.values())).hexdigest()[:20]
    root=ROOT/"data"/"even"/digest
    root.mkdir(parents=True,exist_ok=True)
    for name,raw in data.items():
        p=root/name
        if not p.exists():p.write_bytes(raw)
        if p.read_bytes()!=raw:raise ValueError("実験ソースが不一致")
    return root


def build():
    return compile_dll(headers())
