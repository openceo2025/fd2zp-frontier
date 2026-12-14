// Python から呼ぶ窓口
#include "masters.hpp"
#include <cstdio>

struct Box {
  Rules ru;
  State s;
};

struct Mgr {
  const volatile u8* duty = nullptr;
  void pauseForRendering() const {
    while (duty && *duty==100) std::this_thread::sleep_for(std::chrono::milliseconds(120));
  }
  Cfg cf;
  Replay rep;
  Pool pool;
  std::vector<Game> g;
  std::vector<u8> fed;
  int per;
  std::vector<Job> jobs;
  std::vector<std::vector<u16>> prefixes;
  std::vector<u64> salts;
  std::vector<int> drop;
  std::atomic<u64> nextJob{0}, seeds;
  u64 batchSeed = 0; // 比較試験だけ、対局番号ごとに同じ乱数列を割り当てる
  std::atomic<int> uid{0};
  Desk desk;
  bool loop = true;
  std::vector<Result> res;
  std::vector<std::vector<u16>> lines;
  std::mutex mu;
  Mgr(int games, int slots, int threads, u64 seed) : pool(threads), g(games), fed(games, 0), per(games / slots), seeds(seed) {
    for (auto& x : g) {
      x.cf = &cf;
      x.rep = &rep;
      x.desk = &desk;
    }
  }
  bool take(Game& x) {
    u64 n = nextJob.fetch_add(1);
    if (jobs.empty() || (!loop && n >= jobs.size())) return false;
    auto i = n % jobs.size();
    u64 seed = batchSeed ? batchSeed + 0x1234567ull * (salts.empty() ? n : salts[i]) : seeds.fetch_add(0x1234567);
    x.begin(jobs[i], seed * 0x9E3779B97F4A7C15ull);
    if (!prefixes.empty()) {
      for (auto mv : prefixes[i]) x.play(mv);
      if (drop[i]>=0) {
        if (x.root.phase == 1) x.ru.v[RIGHT1] = drop[i] == x.root.first ? 0.f : 1.f;
        x.ru.v[RIGHT2] = -1;
      }
    }
    x.uid = batchSeed && !loop ? (int)n+1 : ++uid;
    return true;
  }
  void emit(Game& x, const State& s, const u16* mv, int n, u64* pl, float* gl, u16* idx, u16* cnt, u8* net) {
    features(s, pl, gl);
    for (int i = 0; i < n; i++) idx[i] = (u16)polIdx(mv[i], s.turn);
    *cnt = (u16)n;
    *net = (u8)cf.net[x.side];
  }
  void advance(int i, float v, const float* lg, u64* pl, float* gl, u16* idx, u16* cnt, u8* net) {
    Game& x = g[i];
    bool root = !x.live;
    if (x.live && fed[i]) {
      if (x.waitRoot) {
        x.waitRoot = false;
        x.openRoot(lg, v);
        if (x.randLeft > 0) {
          x.randomMove();
          root = true;
        }
      } else {
        int id = x.path.back();
        x.expand(id, x.lm, x.nl, lg, v);
        x.backup(x.nodes[id].raw);
        x.done++;
      }
    }
    for (;;) {
      if (!root) {
        while (x.done < x.sims) {
          if (x.descend()) {
            fed[i] = 1;
            return emit(x, x.leaf, x.lm, x.nl, pl, gl, idx, cnt, net);
          }
          x.done++;
        }
        x.commit();
      }
      root = true;
      if (!x.live && !take(x)) {
        fed[i] = 0;
        *cnt = 0;
        return;
      }
      if (x.prepRoot()) {
        fed[i] = 1;
        return emit(x, x.root, x.rm, x.nr, pl, gl, idx, cnt, net);
      }
      if (x.live) x.finish(&res, &lines, &mu);
    }
  }
};

#define API extern "C" __declspec(dllexport)
#include "observer.hpp"
#include "endings.hpp"

API Mgr* fr_new(int games, int slots, int threads, u64 seed) { return new Mgr(games, slots, threads, seed); }
API void fr_free(Mgr* m) { delete m; }
API void fr_duty(Mgr* m, const u8* duty) { m->duty = duty; }
API void fr_strategy(Mgr* m, int strategy) { m->cf.strategy=strategy; }
API void fr_full_reads(Mgr* m, int enabled) { m->cf.fullReads=enabled!=0; }
API void fr_research(Mgr* m, u64 seed) {
  m->batchSeed = seed;
  m->cf.deliberate = seed != 0;
}
API void fr_cfg(Mgr* m, const float* c) {
  Cfg& f = m->cf;
  f.sims[0] = (int)c[0];
  f.sims[1] = (int)c[1];
  f.net[0] = (int)c[2];
  f.net[1] = (int)c[3];
  f.m = (int)c[4];
  f.cvisit = c[5];
  f.cscale = c[6];
  f.noisePlies = (int)c[7];
  f.noise = c[8];
  f.record = (int)c[9];
  f.randP = c[10];
  f.randMax = (int)c[11];
  f.wild = c[12];
  f.keep = (int)c[13];
  f.maxPly = (int)c[14];
  f.judge = (int)c[15];
  f.what = c[16];
  f.pro = (int)c[17];
  for (int i = 0; i < 3; i++) f.effort[i] = (int)c[18 + i];
  f.consult = (int)c[21];
  for (int i = 0; i < 6; i++) f.focus[i / 3][i % 3] = (int)c[22 + i];
}
/** 対局の予約。loop=1 なら繰り返す */
API void fr_jobs(Mgr* m, int n, const float* rules, const int* id, const int* start, const int* aFirst, int loop) {
  m->prefixes.clear();
  m->salts.clear();
  m->drop.clear();
  m->jobs.resize(n);
  for (int i = 0; i < n; i++) {
    std::memcpy(m->jobs[i].ru.v, rules + i * NRULE, NRULE * 4);
    m->jobs[i].id = id[i];
    m->jobs[i].start = start[i];
    m->jobs[i].aFirst = aFirst[i];
    m->jobs[i].policy[0]=m->jobs[i].policy[1]=-1;
  }
  m->nextJob = 0;
  m->loop = loop;
}
/** 実験用。A と B の両者に作戦を指定できる。既存の学習・対局では使わない。 */
API int fr_policies(Mgr* m, int n, const int* pairs) {
  if (m->loop || n!=m->jobs.size() || m->nextJob!=0) return 0;
  for (int j=0;j<2*n;j++) if (pairs[j]<0 || pairs[j]>10) return 0;
  for (int j=0;j<n;j++) {
    m->jobs[j].policy[0]=pairs[j*2];
    m->jobs[j].policy[1]=pairs[j*2+1];
  }
  return 1;
}
/** 局面比較用。全棋譜を先に検証し、同じ試行を同じ乱数で再開する。 */
API int fr_prefix(Mgr* m, int n, const u64* offsets, const u16* line, const u64* salts, const int* drop) {
  if (n != m->jobs.size() || m->loop || offsets[0]) return -1;
  m->prefixes.resize(n);
  m->salts.assign(salts,salts+n);
  m->drop.assign(drop,drop+n);
  for (int i=0;i<n;i++) {
    State s;
    s.init(&m->jobs[i].ru,m->jobs[i].start);
    if (offsets[i+1] < offsets[i] || offsets[i+1]-offsets[i]>MAXPLY*2) return i+1;
    for (u64 k=offsets[i];k<offsets[i+1];k++) {
      u16 legal[MAXMOVES];
      int l=s.moves(legal);
      if (std::find(legal,legal+l,line[k])==legal+l) return i+1;
      s.apply(line[k]);
    }
    if (drop[i]>=0 && (s.stage!=MOVE || drop[i]>1 || !s.mayChange(drop[i],s.phase))) return i+1;
    m->prefixes[i].assign(line+offsets[i],line+offsets[i+1]);
  }
  return 0;
}
/** 途中の対局をすべて捨てる（ルールや設定を変えるとき） */
API void fr_reset(Mgr* m) {
  for (auto& x : m->g) x.live = false;
  std::fill(m->fed.begin(), m->fed.end(), (u8)0);
  m->res.clear();
  m->lines.clear();
}
/** 前回の評価結果を渡して、次に評価する局面を受け取る。戻り値は手の数の最大 */
API int fr_step(Mgr* m, int slot, const float* val, const float* lg, int stride, u64* pl, float* gl, u16* idx, u16* cnt, u8* net) {
  int b = slot * m->per;
  m->pool.run(m->per, [=](int i) {
    m->advance(b + i, val ? val[i] : 0, lg ? lg + (size_t)i * stride : nullptr, pl + (size_t)i * NPL, gl + (size_t)i * NGL,
               idx + (size_t)i * MAXL, cnt + i, net + i);
  });
  int mx = 0;
  for (int i = 0; i < m->per; i++) mx = std::max(mx, (int)cnt[i]);
  return mx;
}
API int fr_results(Mgr* m, float* out, int cap) {
  std::lock_guard<std::mutex> l(m->mu);
  int n = std::min(cap, (int)m->res.size());
  std::memcpy(out, m->res.data(), n * sizeof(Result));
  m->res.erase(m->res.begin(), m->res.begin() + n);
  return n;
}

/** i 番目の結果の棋譜。戻り値は長さ */
API int fr_line(Mgr* m, int i, u16* out) {
  auto& l = m->lines[i];
  std::memcpy(out, l.data(), l.size() * 2);
  return (int)l.size();
}

// ------------------------------------------------------------ 学習データ
API void fr_cap(Mgr* m, u64 cap) {
  m->rep.cap = cap;
  m->rep.buf.reserve(cap);
}
API u64 fr_total(Mgr* m) { return m->rep.total; }
API u64 fr_size(Mgr* m) { return m->rep.buf.size(); }
/** tgt: 探索の形勢, 勝敗, 点差, 残り手数, 地の有無, 終局ルール, 引き分けの見込み。recent>0 なら新しい方からその数だけを対象にする */
const int NTGT = 7;
API int fr_sample(Mgr* m, int B, u64 seed, u64 recent, u64* pl, float* gl, int* idx, float* pr, float* tgt, u64* own) {
  auto& r = m->rep;
  std::atomic<int> mx{0};
  m->pool.run(B, [&](int b) {
    Rng g{seed * 0x9E3779B97F4A7C15ull + (u64)b * 0xD1342543DE82EF95ull};
    g.next();
    size_t n = r.buf.size(), at = g.next() % (recent && recent < n ? recent : n);
    const Sample& s = r.buf[(r.head + n - 1 - at) % n];
    int k = s.turnable == 2 ? g.n(8) : s.turnable ? g.n(2) : 0;
    for (int i = 0; i < NPL; i++) pl[(size_t)b * NPL + i] = symBits(s.pl[i], k);
    std::memcpy(gl + (size_t)b * NGL, s.gl, sizeof s.gl);
    own[b * 2] = symBits(s.own[0], k);
    own[b * 2 + 1] = symBits(s.own[1], k);
    int c = std::min((int)s.pol.size(), MAXL);
    for (int i = 0; i < MAXL; i++) {
      idx[(size_t)b * MAXL + i] = i < c ? SYM.t[k][s.pol[i] >> 16] : -1;
      pr[(size_t)b * MAXL + i] = i < c ? (s.pol[i] & 65535) / 65535.f : 0;
    }
    float t[NTGT] = {s.v, s.z, s.score, s.left, (float)s.hasOwn, (float)s.fin, s.d};
    std::memcpy(tgt + b * NTGT, t, sizeof t);
    int o = mx;
    while (c > o && !mx.compare_exchange_weak(o, c)) {}
  });
  return mx;
}
/** b にたまった学習データを a に移す */
API u64 fr_move(Mgr* a, Mgr* b) {
  std::vector<Sample> t;
  {
    std::lock_guard<std::mutex> l(b->rep.m);
    t.swap(b->rep.buf);
    b->rep.head = 0;
  }
  for (auto& s : t) a->rep.add(std::move(s));
  return t.size();
}
static int saveReplay(Mgr* m, const char* path, bool chronological, size_t nSamples) {
  FILE* f = std::fopen(path, "wb");
  if (!f) return 0;
  std::lock_guard<std::mutex> l(m->rep.m);
  size_t count=m->rep.buf.size();
  size_t take=std::min(nSamples,count);
  size_t start=chronological ? (m->rep.head + count - take) : 0;
  for (size_t step=0;step<take;step++) {
    auto& s=m->rep.buf[(start+step)%count];
    u32 n = (u32)s.pol.size();
    std::fwrite(s.pl, 8, NPL, f);
    std::fwrite(s.own, 8, 2, f);
    std::fwrite(s.gl, 4, NGL, f);
    std::fwrite(&s.v, 4, 5, f);
    std::fwrite(&s.hasOwn, 1, 3, f);
    std::fwrite(&n, 4, 1, f);
    std::fwrite(s.pol.data(), 4, n, f);
  }
  int fail=std::ferror(f);
  if (std::fclose(f) || fail) return 0;
  return (int)take;
}
API int fr_save(Mgr* m,const char* path) { return saveReplay(m,path,false,SIZE_MAX); }
API int fr_save_recent(Mgr* m,const char* path,u64 n) { return saveReplay(m,path,true,n); }
static int loadReplay(Mgr* m, const char* path, int mode) {
  FILE* f = std::fopen(path, "rb");
  if (!f) return 0;
  int c = 0;
  for (Sample s; std::fread(s.pl, 8, NPL, f) == (size_t)NPL;) {
    u32 n;
    if (std::fread(s.own, 8, 2, f)!=2 || std::fread(s.gl, 4, NGL, f)!=NGL ||
        std::fread(&s.v, 4, 5, f)!=5 || std::fread(&s.hasOwn, 1, 3, f)!=3 ||
        std::fread(&n, 4, 1, f)!=1 || n>MAXMOVES) {
      std::fclose(f);
      return 0;
    }
    s.pol.resize(n);
    if (std::fread(s.pol.data(), 4, n, f)!=n) {
      std::fclose(f);
      return 0;
    }
    if (mode>=0 && s.gl[mode]<.5f) continue;
    Sample t = s;
    m->rep.add(std::move(t));
    c++;
  }
  std::fclose(f);
  return c;
}
API int fr_load(Mgr* m,const char* path) { return loadReplay(m,path,-1); }
API int fr_load_mode(Mgr* m,const char* path,int mode) {
  return mode>=0 && mode<3 ? loadReplay(m,path,mode) : 0;
}

// ------------------------------------------------------------ 1局面を直接あつかう
API Box* st_new() { return new Box(); }
API void st_free(Box* b) { delete b; }
API void st_init(Box* b, const float* rules, int start) {
  if (rules) std::memcpy(b->ru.v, rules, sizeof b->ru.v);
  b->s.init(&b->ru, start);
}
API void st_copy(Box* a, const Box* b) {
  a->ru = b->ru;
  a->s = b->s;
  a->s.ru = &a->ru;
}
API int st_moves(const Box* b, u16* out) { return b->s.moves(out); }
API void st_apply(Box* b, u16 m) { b->s.apply(m); }
API int st_drop(Box* b, int c) {
  if (c<0 || c>1 || b->s.stage!=MOVE || !b->s.mayChange(c,b->s.phase)) return 0;
  observer::removeOption(b->s,b->ru,c);
  return 1;
}
/** 手番 段階 フェーズ モード 勝者 理由 手数 先手 フェーズ手数 パス数 キャスリング EP 半手数 */
API void st_info(const Box* b, int* o) {
  const State& s = b->s;
  int v[13] = {s.turn, s.stage, s.phase, s.mode, s.winner, s.reason, s.ply, s.first, s.phasePly, s.passes, s.castle, s.ep, s.half};
  std::memcpy(o, v, sizeof v);
}
API float st_score(const Box* b) { return b->s.score; }
API void st_board(const Box* b, char* o) {
  for (int s = 0; s < 64; s++) {
    int k = b->s.kindAt(s);
    o[s] = k < 0 ? '.' : (b->s.occ[0] >> s & 1 ? "KQRBNP" : "kqrbnp")[k];
  }
  o[64] = 0;
}
API void st_feat(const Box* b, u64* pl, float* gl) { features(b->s, pl, gl); }
API int st_pol(const Box* b, u16 m) { return polIdx(m, b->s.turn); }

// 手元で人間と対局する1手分。自己対局と同じ Game の探索を使い、固定後も同じネットで指す。
// 呼び出し側の局面、棋譜には触らない。評価が失敗した場合は代わりの手を勝手に選ばない。
using LocalEval = int (*)(const u64*, const float*, const int*, int, float*);
API int st_think(const Box* b, int sims, LocalEval eval) {
  if (!eval || sims<1 || sims>512 || b->s.stage==OVER) return -1;
  Cfg cfg;
  cfg.noisePlies=cfg.record=0;
  cfg.randP=0;
  cfg.sims[0]=cfg.sims[1]=sims;
  Game x;
  x.cf=&cfg;
  x.begin({b->ru,0,b->s.order[0],1},73);
  x.root=b->s;
  x.root.ru=&x.ru;
  x.nr=std::min(x.root.moves(x.rm),MAXL);
  if (x.nr==0) return -1;
  if (x.nr==1) return x.rm[0];
  x.newNode(x.root.turn);
  float pred[MAXL+1];
  auto ask=[&](const State& t,u16* moves,int n) {
    u64 pl[NPL];
    float gl[NGL];
    int ids[MAXL];
    features(t,pl,gl);
    for (int i=0;i<n;i++) ids[i]=polIdx(moves[i],t.turn);
    if (!eval(pl,gl,ids,n,pred)) return false;
    for (int i=0;i<=n;i++) if (!std::isfinite(pred[i])) return false;
    return true;
  };
  if (!ask(x.root,x.rm,x.nr)) return -1;
  x.openRoot(pred+1,pred[0]);
  for (; x.done<x.sims; x.done++) {
    if (!x.descend()) continue;
    int id=x.path.back();
    if (!ask(x.leaf,x.lm,x.nl)) return -1;
    x.expand(id,x.lm,x.nl,pred+1,pred[0]);
    x.backup(x.nodes[id].raw);
  }
  int i=x.finalMove();
  return i>=0 && i<x.nr ? x.rm[i] : -1;
}
/** 盤面を文字列から作る（大文字=白）。ほかの項目は今のまま */
API void st_set(Box* b, const char* board, int turn) {
  State& s = b->s;
  std::memset(s.occ, 0, sizeof s.occ);
  std::memset(s.kind, 0, sizeof s.kind);
  s.ghash = 0;
  for (int i = 0; i < 64; i++) {
    const char* ks = "KQRBNPkqrbnp";
    const char* p = board[i] == '.' ? nullptr : std::strchr(ks, board[i]);
    if (p) s.put((int)(p - ks) / 6, (int)(p - ks) % 6, i);
  }
  s.turn = (u8)turn;
  s.startPhase();
}
API int st_fixed(const Box* b) { return b->s.fixed(); }
/** もうルールが変わらない局面を、でたらめに進めた対局から作る */
API int st_setup(Box* b, int mode, u64 seed) {
  Rng g{seed};
  return sense::setup(b->s, b->ru, mode, g);
}
API int st_fen(const Box* b, char* o) {
  std::string f = fen(b->s);
  std::memcpy(o, f.c_str(), f.size() + 1);
  return (int)f.size();
}

// ------------------------------------------------------------ 本物のAI
static master::Effort effort(const float* e) { return {(int)e[0], (int)e[1], (int)e[2]}; }
static Pool& crew() { // 本物のAIを動かすスレッド（1つにつきエンジン1つ）
  static Pool* p = [] {
    char setting[16]{};
    DWORD n = GetEnvironmentVariableA("FRONTIER_THREADS", setting, sizeof setting);
    return new Pool(n && n < sizeof setting ? std::clamp(std::atoi(setting), 1, 20) : 20);
  }();
  return *p;
}
/** m の対局中に聞いた答えを、手本として tc に残す */
API void ma_book(Mgr* m, Mgr* tc) { m->desk.book = &tc->rep; }
API void ma_home(const char* dir) { master::home = dir; }
API void ma_count(u64* o) {
  o[0] = master::asked;
  o[1] = master::bad;
}
/** n 個の局面をまとめて聞く。out: 形勢 引き分け 点差 生の数字 読み切ったか */
API void ma_ask(Box** b, int n, const float* e, float* out, u16* best, u64* own) {
  master::Asks q;
  for (int i = 0; i < n; i++) {
    q.push_back(std::make_unique<master::Ask>());
    q[i]->ru = b[i]->ru;
    q[i]->s = b[i]->s;
    q[i]->s.ru = &q[i]->ru;
    q[i]->t.set(q[i]->s);
  }
  master::all(crew(), q, effort(e));
  for (int i = 0; i < n; i++) {
    const auto& a = q[i]->a;
    float x[5] = {a.v, a.d, a.score, a.raw, (float)a.exact};
    std::memcpy(out + i * 5, x, sizeof x);
    best[i] = a.best;
    own[i * 2] = a.own[0];
    own[i * 2 + 1] = a.own[1];
  }
}
/** でたらめに作った局面から、本物のAIどうしで続きを指して手本を作る。p: 考える深さ3つ、続ける確率、最後まで指す割合、わざと外す確率 */
API void ma_teach(Mgr* m, int mode, int n, const float* p, u64 seed) {
  master::Asks q;
  Rng g{seed * 0x9E3779B97F4A7C15ull};
  while ((int)q.size() < n) {
    auto a = std::make_unique<master::Ask>();
    if (sense::setup(a->s, a->ru, mode, g)) q.push_back(std::move(a));
  }
  master::lessons(crew(), m->rep, q, effort(p), p[3], p[4], p[5], g.next());
}
/** 「もし今変えたら」の局面を新しい方から n 個取り、そこから手本を作る（tc へ）。足りなければ 0 を返して何もしない */
API int ma_study(Mgr* m, Mgr* tc, int n, const float* p, u64 seed) {
  master::Asks q;
  {
    std::lock_guard<std::mutex> l(m->desk.m);
    auto& w = m->desk.what;
    if (w.size() > 30000) w.erase(w.begin(), w.end() - 20000);
    if ((int)w.size() < n) return 0;
    for (int i = 0; i < n; i++) {
      q.push_back(std::make_unique<master::Ask>(*w.back()));
      w.pop_back();
    }
  }
  master::lessons(crew(), tc->rep, q, effort(p), p[3], p[4], p[5], seed);
  return n;
}
/** 決着待ちの対局に本物のAIの判定を付ける（データは rl へ、判定した局面の手本は tc へ）。e は判定の深さ */
API int ma_settle(Mgr* m, Mgr* rl, Mgr* tc, const float* e) {
  m->pauseForRendering();
  std::vector<std::unique_ptr<Game>> late;
  {
    std::lock_guard<std::mutex> l(m->desk.m);
    late.swap(m->desk.late);
  }
  master::Asks q;
  for (auto& g : late) {
    q.push_back(std::make_unique<master::Ask>(Spot(g->root, 0)));
    q.back()->t.set(q.back()->s);
  }
  master::all(crew(), q, effort(e));
  crew().run((int)late.size(), [&](int i) {
    auto& x = *q[i];
    float sg = x.s.turn ? -1.f : 1.f;
    Verdict v{sg * x.a.v, x.a.d, sg * x.a.score, x.a.has, {x.a.own[0], x.a.own[1]}};
    late[i]->rep = &rl->rep;
    master::record(x, tc->rep);
    late[i]->finish(&m->res, &m->lines, &m->mu, &v);
  });
  return (int)late.size();
}
/** ルールがもう変わらない対局の残りを、本物のAIどうしで最後まで指す。deep: 最初の局面の判定の深さ、e: そのあと1手ごとの深さ。
    out には判定が入る（ma_verdicts と同じ形） */
API int ma_playout(Mgr* m, const float* deep, const float* e, float* out, int cap) {
  std::vector<std::unique_ptr<Game>> late;
  {
    std::lock_guard<std::mutex> l(m->desk.m);
    late.swap(m->desk.late);
  }
  master::Asks q;
  for (auto& g : late) {
    q.push_back(std::make_unique<master::Ask>(Spot(g->root, g->uid)));
    q.back()->t.set(q.back()->s);
    q.back()->game = g.get();
  }
  auto go = [](master::Ask& x, u16 mv) {
    int c = x.s.turn;
    x.game->play(mv);
    x.game->cut();
    x.s.apply(mv);
    x.t.push(x.s, mv, c);
    if (x.game->root.stage == OVER) x.s.stage = OVER;
  };
  for (int n = -1;;) {
    m->pauseForRendering();
    crew().run((int)q.size(), [&](int i) {
      u16 mv[MAXMOVES];
      while (q[i]->s.stage == MOVE && q[i]->s.moves(mv) == 1) go(*q[i], mv[0]);
    });
    auto end = std::partition(q.begin(), q.end(), [](auto& x) { return x->s.stage == MOVE; });
    for (auto it = end; it != q.end(); ++it) (*it)->game->finish(&m->res, &m->lines, &m->mu);
    q.erase(end, q.end());
    bool first = n < 0;
    if (first) n = std::min(cap, (int)q.size());
    if (q.empty()) return n;
    master::all(crew(), q, effort(first ? deep : e));
    crew().run((int)q.size(), [&](int i) {
      auto& x = *q[i];
      Game& g = *x.game;
      u16 mv[MAXMOVES];
      float v = x.s.turn == x.s.first ? x.a.v : -x.a.v;
      if (first && i < n) {
        float o[4] = {(float)x.id, v, x.a.d, (float)x.s.mode};
        std::memcpy(out + i * 4, o, sizeof o);
      }
      g.trace.push_back({g.root.ply, v});
      g.sumLeg += std::log((double)x.s.moves(mv));
      g.decisions++;
      go(x, x.a.best);
      x.a = master::Answer();
    });
  }
}
/** 判定だけほしい局面をまとめて聞く。out: 対局の番号、先手から見た形勢、引き分け、そのルール。戻り値は数 */
API int ma_verdicts(Mgr* m, const float* e, float* out, int cap) {
  std::vector<std::unique_ptr<Spot>> seen;
  {
    std::lock_guard<std::mutex> l(m->desk.m);
    seen.swap(m->desk.seen);
  }
  master::Asks q;
  for (auto& s : seen) {
    q.push_back(std::make_unique<master::Ask>(*s));
    q.back()->t.set(q.back()->s);
  }
  master::all(crew(), q, effort(e));
  int n = std::min(cap, (int)q.size());
  for (int i = 0; i < n; i++) {
    auto& x = *q[i];
    float o[4] = {(float)x.id, x.s.turn == x.s.first ? x.a.v : -x.a.v, x.a.d, (float)x.s.mode};
    std::memcpy(out + i * 4, o, sizeof o);
  }
  return n;
}
