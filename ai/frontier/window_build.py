"""初手の切り返しだけを変える試験用エンジン。旧判定・進行中の学習とは別にビルドする。"""
import hashlib
from .build import ROOT,build as compile_dll


def encode(spec):
    """24項目の既存入出力を変えず、同時使用しない早期解禁欄に格納する。"""
    s=spec.copy()
    k=s.pop("counter")
    if k not in (1,2,3,4) or s.get("response",0) or s.get("spark",0):
        raise ValueError("切り返しの指定か、早期解禁との併用")
    need=dict(order=1,changes=2,right1=2,right2=3)
    if (any(s.get(name)!=val for name,val in need.items()) or s.get("crown",0)<=0 or
            any(s.get(k,0) for k in ("heirs","kingback","free2","again","limit1","limit2"))):
        raise ValueError("正順・両者1回・継承あり・期限なしに限る")
    s["response"]=k+3
    return s


def decode(spec):
    v=spec["response"]
    if v<=2:return spec
    if v not in (4,5,6,7):raise ValueError("切り返しの数値")
    return dict(spec,response=0,counter=int(v)-3)


def once(data,old,new):
    if data.count(old)!=1:raise ValueError("基準の探索エンジンを確認してください "+old)
    return data.replace(old,new)


def source():
    """原本は変更しない。生成先の版はソース一式から決める。"""
    sources={p.name:p.read_bytes() for p in sorted((ROOT/"engine").glob("*.?pp"))}
    extra=(ROOT/"experiments"/"window.inc").read_text(encoding="utf8")
    r=sources["rules.hpp"].decode("utf8")
    start="  bool crown(int c) {"
    r=once(r,start,extra+"\n"+start)
    r=once(r,"const int min = ru->i(CROWN);",
            "const int min = mayReplyNow() && mode==REV && c==turn ? 1 : ru->i(CROWN);")
    r=once(r,"if (!captureWindow()) return 0;","if (!mayReplyNow() && !captureWindow()) return 0;")
    r=once(r,"if (canEnter(m, c)) o |=","if (canEnter(m, c) && givesReply(m,c)) o |=")
    sources["rules.hpp"]=r.encode("utf8")
    f=sources["search.hpp"].decode("utf8")
    # 変則の1手だけ待ち手数と最低枚数を実際の条件にする。直後に見送れば従来の値に戻す。
    f=once(f,"if (s.phase==2) hold=later;",r"""const bool freeReply = s.phase==2 && s.special(s.mode) &&
        (!s.phasePly || (s.stage==CHANGE && s.phasePly==1));
  if (s.phase==2) hold=freeReply ? 0 : later;""")
    f=once(f,"g[46] = -.5f - std::abs(r.v[CROWN])",
            "g[46] = -.5f - (freeReply && s.mode==REV ? 1.f : std::abs(r.v[CROWN]))")
    f=once(f,"g[42] = std::abs(r.v[LIMIT2]) / 40;",
            """g[42] = std::abs(r.v[LIMIT2]) / 40;
    // 待ち時間のある規則での初手の特例を示す。固定局面では従来どおり消去。
    if (s.special((s.mode+1)%3)) {
      g[41] = -.0625f;
      if (s.window()==3 || (s.mode==GO && s.window()!=4))g[42] = -.05f;
    }""")
    sources["search.hpp"]=f.encode("utf8")
    return sources


def build():
    data=source()
    digest=hashlib.sha256(b"".join(data.values())).hexdigest()[:20]
    root=ROOT/"data"/"window"/digest
    root.mkdir(parents=True,exist_ok=True)
    for name,raw in data.items():
        p=root/name
        if not p.exists():p.write_bytes(raw)
        if p.read_bytes()!=raw:raise ValueError("試験版の不一致")
    return compile_dll(root)
