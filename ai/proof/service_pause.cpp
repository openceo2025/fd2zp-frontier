// GPU へ送った評価を取り込む直前の探索を、所有する対局の中でだけ受け渡す。
// 凍結した engine と同じヘッダーとランタイムを使う。アドレス・OS 資源は保存しない。
// 呼び出すのは fr_step が全スレッドの作業を終え、GPU の返答も揃った境界だけ。
#include "api.cpp"
#include <stdexcept>

namespace pause_search {
using Bytes = std::vector<unsigned char>;
thread_local Bytes output;
constexpr int version = 1;
#define CHECK_POINT(x) do { if (!(x)) throw __LINE__; } while (false)

struct IO {
  bool load;
  const unsigned char *in;
  size_t left;

  template<class T> void data(T* p, size_t n=1) {
    static_assert(std::is_arithmetic_v<T>);
    if (!n) return;
    const auto len = n * sizeof(T);
    if (load) {
      CHECK_POINT(left >= len);
      std::memcpy(p, in, len);
      left -= len;
      in += len;
    } else {
      const auto* a = reinterpret_cast<const unsigned char*>(p);
      output.insert(output.end(), a, a+len);
    }
  }
  template<class... A> void fields(A&... args) { (data(&args),...); }
  template<class T> void same(T value) {
    T x=value;
    fields(x);
    CHECK_POINT(x==value);
  }
  template<class T> void count(std::vector<T>& v, size_t limit) {
    uint32_t n=(uint32_t)v.size();
    fields(n);
    CHECK_POINT(n<=limit);
    if (load) v.resize(n);
  }
  template<class T> void vec(std::vector<T>& v,size_t limit) {
    count(v,limit);
    data(v.data(), v.size());
  }
  void mark(int id, std::vector<u8>& ids) {
    CHECK_POINT(id>=1 && id<=(int)ids.size() && !ids[id-1]);
    ids[id-1]=1;
  }
  void game(Mgr& m, Game& x, bool active, std::vector<u8>& ids) {
    fields(x.uid);
    mark(x.uid,ids);
    const auto& j=m.jobs[x.uid-1];
    vec(x.line,MAXPLY*2+2);
    if (load) {
      x.job=j;
      x.ru=j.ru;
      x.root.init(&x.ru,j.start);
      // 駒、局面反復、王の所有者、直前の王手などは保存した合法手から再現。
      for (u16 mv:x.line) {
        u16 mvlist[MAXMOVES];
        int n=x.root.moves(mvlist);
        CHECK_POINT(std::find(mvlist,mvlist+n,mv)!=mvlist+n);
        x.root.apply(mv);
      }
      x.live=active;
      x.cf=&m.cf;
      x.rep=&m.rep;
      x.desk=active ? &m.desk : nullptr;
    }
    CHECK_POINT(!std::memcmp(x.ru.v,j.ru.v,sizeof(j.ru.v)) && x.root.ru==&x.ru);
    CHECK_POINT(x.root.stage!=OVER && x.recs.empty() && !x.onlyAt && !x.yields);
    same(x.root.ply);
    same(x.root.phasePly);
    same(x.root.stage);
    same(x.root.mode);
    same(x.root.turn);
    same(x.root.occ[0]);
    same(x.root.occ[1]);
    for (auto v:x.root.kind) same(v);
    same(x.root.nh);
    for (int i=0;i<x.root.nh;i++) same(x.root.hist[i]);
    fields(x.sumLeg,x.sumEff,x.decisions,x.seen);
    data(x.modePly,3);
    for (auto& a:x.chg) data(a,3);
    for (auto& a:x.visits) data(a,3);
    count(x.trace,MAXPLY*2+2);
    for (auto& a:x.trace) fields(a.first,a.second);
    if (!active) {
      CHECK_POINT(x.seen && x.root.stage==MOVE && x.root.fixed());
      return;
    }
    fields(x.rng.x,x.waitRoot,x.nr,x.randLeft,x.side,x.calm);
    for (auto& a:x.offers) data(a,2);
    CHECK_POINT(x.nr>0 && x.nr<=MAXL && x.side>=0 && x.side<2);
    data(x.rm,x.nr);
    // 木は遅延初期化される。根の返答待ちでは古い葉や前の手の方策は読まない。
    count(x.nodes,1u<<20);
    CHECK_POINT(!x.nodes.empty());
    for (Node& a:x.nodes) fields(a.e0,a.n,a.w,a.raw,a.ne,a.nv,a.pl,a.term);
    count(x.edges,1u<<22);
    for (Edge& a:x.edges) fields(a.p,a.ch,a.mv);
    if (x.waitRoot) {
      CHECK_POINT(x.nodes.size()==1 && x.edges.empty());
      return;
    }
    fields(x.nl,x.done,x.sims,x.nc);
    CHECK_POINT(x.nl>0 && x.nl<=MAXL && x.nc>=1 && x.nc<=63 && x.nc<=x.nr);
    CHECK_POINT(x.done>=0 && x.done<x.sims && x.sims==m.cf.sims[x.side]);
    data(x.lm,x.nl);
    data(x.rl,x.nr);
    data(x.rg,x.nr);
    data(x.rp,x.nr);
    data(x.rch,x.nr);
    data(x.cons,x.nc);
    vec(x.seq,x.sims);
    vec(x.path,MAXPLY*2+4);
    CHECK_POINT(x.seq.size()==x.sims && x.path.size()>=2 && x.path[0]==0);
    for (auto p:x.path) CHECK_POINT(p>=0 && p<(int)x.nodes.size());
    for (int i=0;i<x.nr;i++) CHECK_POINT(x.rch[i]>=-1 && x.rch[i]<(int)x.nodes.size());
    for (int i=0;i<x.nc;i++) CHECK_POINT(x.cons[i]>=0 && x.cons[i]<x.nr);
    for (auto& a:x.nodes) CHECK_POINT(a.nv<=a.ne && a.e0>=0 && a.e0+a.ne<=x.edges.size());
    for (auto& a:x.edges) CHECK_POINT(a.ch>=-1 && a.ch<(int)x.nodes.size());
    // 返答は path.back() と lm で展開。次の descend の先頭で leaf=root から作り直す。
  }
  void apply(Mgr& m) {
    auto& c=m.cf;
    CHECK_POINT(!m.loop && m.batchSeed && c.deliberate && c.fullReads && c.keep && !c.record);
    CHECK_POINT((c.judge==3 || !c.judge) && !c.pro && !c.what && !c.randP && !c.maxPly);
    CHECK_POINT(m.desk.seen.empty() && m.desk.what.empty() && !m.desk.book);
    CHECK_POINT(m.g.size()==m.jobs.size() && m.g.size()==2*m.per && m.g.size()<=3072);
    CHECK_POINT(m.salts.size()==m.g.size() && m.prefixes.size()==m.g.size() && m.drop.size()==m.g.size());
    for (auto& f:c.focus) for (int i:f) CHECK_POINT(!i);
    same(version);
    same(m.batchSeed);
    same(m.per);
    same(c.sims[0]); same(c.sims[1]); same(c.m); same(c.judge); same(c.consult);
    std::vector<u8> ids(m.g.size(),0);
    u64 next=m.nextJob.load();
    fields(next);
    CHECK_POINT(next>=m.g.size());
    if (load) m.nextJob=next;
    for (size_t i=0;i<m.g.size();i++) {
      CHECK_POINT(m.prefixes[i].empty() && m.drop[i]==-1);
      same(m.salts[i]);
      auto& j=m.jobs[i];
      same(j.id); same(j.aFirst); same(j.start);
      same(j.policy[0]); same(j.policy[1]);
      for (float v:j.ru.v) same(v);
      fields(m.fed[i]);
      CHECK_POINT(m.fed[i]<=1);
      if (m.fed[i]) game(m,m.g[i],true,ids);
      CHECK_POINT(m.g[i].live==(m.fed[i]!=0));
    }
    count(m.res,m.g.size());
    if (load) m.lines.resize(m.res.size());
    CHECK_POINT(m.res.size()==m.lines.size());
    for (size_t i=0;i<m.res.size();i++) {
      auto& v=m.res[i].v;
      data(v,NREC);
      mark((int)v[25],ids);
      vec(m.lines[i],MAXPLY*2+2);
    }
    count(m.desk.late,m.g.size());
    for (auto& a:m.desk.late) {
      if (load) a=std::make_unique<Game>();
      game(m,*a,false,ids);
    }
    for (auto v:ids) CHECK_POINT(v);
    CHECK_POINT(!left);
  }
};
}

API int pause_export(Mgr* m, const unsigned char** buffer) {
  using namespace pause_search;
  try {
    output.clear();
    IO{false,nullptr,0}.apply(*m);
    *buffer=output.data();
    return (int)output.size();
  } catch(int line) { return -line; } catch(...) { return -1; }
}
API int pause_import(Mgr* m, const unsigned char* buffer, int size) {
  using namespace pause_search;
  try {
    CHECK_POINT(size>0 && !m->nextJob.load() && m->res.empty() && m->desk.late.empty());
    IO{true,buffer,(size_t)size}.apply(*m);
    return 0;
  } catch(int line) { return -line; } catch(...) { return -1; }
}
