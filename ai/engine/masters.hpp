// 本物のAI（Fairy-Stockfish・Edax・KataGo）に局面の答えを聞く。
// もうルールが変わらない局面は普通のチェス・囲碁・リバーシなので、この3つがそのまま正解を出せる。
#pragma once
#define NOMINMAX
#define NOGDI
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include "sense.hpp"
#include <memory>
#include <string>
#include <unordered_map>

namespace master {

inline std::string home; // ai フォルダの場所
inline std::atomic<u64> bad{0}, asked{0}; // おかしな答えの数、聞いた数
inline void oops(const char* who, const std::string& q, const std::string& a) {
  if (bad++ < 20) std::fprintf(stderr, "%s のおかしな答え: %s → %s\n", who, q.c_str(), a.c_str());
}

/** どれだけ深く考えてもらうか */
struct Effort {
  int nodes = 5000; // Fairy-Stockfish が読む局面数
  int depth = 8;    // Edax が読む手数（残りがこの2倍以下なら最後まで読み切る）
  int visits = 1;   // KataGo が読む局面数
};

/** 手番側から見た答え */
struct Answer {
  float v = 0, d = 0, score = 0; // 勝ち−負けの見込み、引き分けの見込み、点差
  float raw = 0;                 // エンジンが言った数字そのまま（チェスは100分の1ポーン、リバーシは石の差）
  int8_t has = 0, exact = 0;     // own が使えるか、読み切った答えか
  u64 own[2] = {0, 0};           // 終わったとき白・黒のものになる場所
  u16 best = 0;
  std::vector<std::pair<u16, float>> pol; // 良い手と、その割合
};

// ------------------------------------------------------------ 子プロセス
struct Proc {
  HANDLE in = nullptr, out = nullptr, h = nullptr;
  std::string buf;
  size_t at = 0;
  ~Proc() {
    if (h) TerminateProcess(h, 0);
    for (HANDLE x : {in, out, h})
      if (x) CloseHandle(x);
  }
  bool start(const std::string& exe, const std::string& args, const std::string& dir, const std::string& err = "", DWORD pri = IDLE_PRIORITY_CLASS) {
    static std::mutex mu;
    static HANDLE job = [] { // この本体が終わったら、子も必ず終わるようにする
      HANDLE j = CreateJobObjectA(nullptr, nullptr);
      JOBOBJECT_EXTENDED_LIMIT_INFORMATION i{};
      i.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
      SetInformationJobObject(j, JobObjectExtendedLimitInformation, &i, sizeof i);
      return j;
    }();
    std::lock_guard<std::mutex> l(mu);
    SECURITY_ATTRIBUTES sa{sizeof sa, nullptr, TRUE};
    HANDLE r1, w1, r2, w2;
    if (!CreatePipe(&r1, &w1, &sa, 1 << 16) || !CreatePipe(&r2, &w2, &sa, 1 << 16)) return false;
    SetHandleInformation(w1, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(r2, HANDLE_FLAG_INHERIT, 0);
    HANDLE e = CreateFileA(err.empty() ? "NUL" : err.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa,
                           err.empty() ? OPEN_EXISTING : CREATE_ALWAYS, 0, nullptr);
    STARTUPINFOA si{};
    si.cb = sizeof si;
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = r1;
    si.hStdOutput = w2;
    si.hStdError = e;
    PROCESS_INFORMATION pi{};
    std::string cmd = "\"" + exe + "\" " + args;
    BOOL ok = CreateProcessA(nullptr, cmd.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | pri, nullptr, dir.c_str(), &si, &pi);
    CloseHandle(r1);
    CloseHandle(w2);
    CloseHandle(e);
    in = w1;
    out = r2;
    if (!ok) return false;
    AssignProcessToJobObject(job, pi.hProcess);
    CloseHandle(pi.hThread);
    h = pi.hProcess;
    return true;
  }
  void send(const std::string& s) {
    DWORD n;
    for (size_t i = 0; i < s.size(); i += n)
      if (!WriteFile(in, s.data() + i, (DWORD)(s.size() - i), &n, nullptr)) return;
  }
  bool line(std::string& l) {
    for (;;) {
      size_t e = buf.find('\n', at);
      if (e != std::string::npos) {
        l.assign(buf, at, e - at);
        if (!l.empty() && l.back() == '\r') l.pop_back();
        at = e + 1;
        return true;
      }
      buf.erase(0, at);
      at = 0;
      char t[65536];
      DWORD n;
      if (!ReadFile(out, t, sizeof t, &n, nullptr) || !n) return false;
      buf.append(t, n);
    }
  }
};

inline float sigm(float x) { return 1 / (1 + std::exp(-x)); }
/** 100分の1ポーン単位の形勢を、勝ち・負けの見込みに直す（本物どうしの対局の結果に合わせた値。data/calibrate.py） */
inline void wdl(float cp, Answer& a) {
  float w = sigm((cp - 80) / 210), l = sigm((-cp - 80) / 210);
  a.v = w - l;
  a.d = 1 - w - l;
}

// ------------------------------------------------------------ チェス
struct Fish {
  Proc p;
  bool ok;
  explicit Fish(bool native) {
    std::string l;
    ok = p.start(home + "\\teachers\\stockfish\\fairy-stockfish.exe", "", home);
    p.send(std::string("setoption name VariantPath value engine/frontier.ini\nsetoption name UCI_Variant value ") + (native ? "chess" : "frontier") +
           "\nsetoption name Use NNUE value false\nsetoption name Hash value 16\nisready\n");
    while (ok && l != "readyok") ok = p.line(l);
  }
  void ask(const State& s, const Trail& t, int nodes, Answer& a) {
    p.send("position fen " + t.from + (t.mv.empty() ? "" : " moves" + t.mv) + "\ngo nodes " + std::to_string(nodes) + "\n");
    std::string l;
    int mate = 0, any = 0;
    while (p.line(l) && l.compare(0, 8, "bestmove")) {
      size_t k = l.find(" score ");
      if (k == std::string::npos || (any && l.find("bound") != std::string::npos)) continue;
      any = 1;
      if (l[k + 7] == 'c') a.raw = (float)std::atoi(l.c_str() + k + 10), mate = 0;
      else mate = std::atoi(l.c_str() + k + 12) > 0 ? 1 : -1;
    }
    if (mate) a.raw = mate * 20000.f, a.exact = 1, a.v = (float)mate, a.d = 0;
    else wdl(a.raw, a);
    u16 mv[MAXMOVES];
    int n = s.moves(mv);
    a.best = 0xFFFF;
    if (l.size() >= 13) {
      int f = (l[9] - 'a') + (l[10] - '1') * 8, to = (l[11] - 'a') + (l[12] - '1') * 8;
      const char* pr = l.size() > 13 && l[13] != ' ' ? std::strchr(" qrbn", l[13]) : nullptr;
      u16 m = (u16)(f | to << 6 | (pr ? pr - " qrbn" : 0) << 12);
      for (int i = 0; i < n; i++)
        if (mv[i] == m) a.best = m;
    }
    if (a.best == 0xFFFF) oops("Fairy-Stockfish", t.from + t.mv, l), a.best = mv[0];
    for (int i = 0; i < n; i++) a.pol.push_back({mv[i], mv[i] == a.best ? .92f : .08f / std::max(1, n - 1)});
  }
};

// ------------------------------------------------------------ リバーシ
struct Edax {
  Proc p;
  bool ok;
  bool ready() {
    std::string l;
    while (p.line(l))
      if (l == "ready.") return true;
    return false;
  }
  Edax() {
    std::string d = home + "\\teachers\\edax\\app";
    ok = p.start(d + "\\wEdax-x86-64-v3.exe", "-cassio -n-tasks 1 -eval-file data/eval.dat", d);
    p.send("ENGINE-PROTOCOL init\n");
    ok = ok && ready();
  }
  /** Edax は石が3個以下だと落ちる。そのときは1手ずつ進めた局面を聞き、いちばん良い手を選ぶ */
  bool few(const State& s, int depth, Answer& a) {
    u16 mv[MAXMOVES], only[MAXMOVES];
    int n = s.moves(mv);
    bool live = true;
    a.v = -2;
    for (int i = 0; i < n; i++) {
      State t = s;
      Answer b;
      t.apply(mv[i]);
      while (t.stage == MOVE && t.moves(only) == 1) t.apply(only[0]);
      if (t.stage == MOVE) live &= ask(t, depth, b);
      else b.v = t.winner == 2 ? 0.f : t.winner == t.turn ? 1.f : -1.f, b.d = t.winner == 2, b.exact = 1;
      float g = t.turn == s.turn ? 1.f : -1.f;
      if (b.v * g > a.v) a.v = b.v * g, a.score = b.score * g, a.raw = b.raw * g, a.d = b.d, a.exact = b.exact, a.best = mv[i];
    }
    for (int i = 0; i < n; i++) a.pol.push_back({mv[i], mv[i] == a.best ? .92f : .08f / std::max(1, n - 1)});
    return live;
  }
  /** 答えを a に入れる。Edax が落ちていたら false */
  bool ask(const State& s, int depth, Answer& a) {
    if (popc(s.all()) < 4) return few(s, depth, a);
    std::string b(65, '-'), l, r;
    for (int i = 0; i < 64; i++)
      if (s.all() >> i & 1) b[i] = s.occ[0] >> i & 1 ? 'O' : 'X';
    b[64] = s.turn ? 'X' : 'O';
    p.send("ENGINE-PROTOCOL midgame-search " + b + " -64 64 " + std::to_string(depth) + " 100\n");
    while (p.line(l) && l != "ready.")
      if (!l.compare(0, 65, b)) r = l;
    if (r.empty()) { // まれに合図だけが先に届く。別の局面を聞き、その答えが届くまで読めば、ずれが直る
      const std::string z = "---------------------------OX------XO---------------------------X";
      p.send("ENGINE-PROTOCOL midgame-search " + z + " -64 64 1 100\n");
      while (p.line(l) && l.compare(0, 65, z))
        if (!l.compare(0, 65, b)) r = l;
      ok = ready();
    }
    u16 mv[MAXMOVES];
    int n = s.moves(mv), at = -1, dep = 0;
    size_t k = r.find(", move "), q = r.find("@"), w = r.find(" <= v");
    if (k != std::string::npos && w != std::string::npos) {
      at = (std::toupper(r[k + 7]) - 'A') + (r[k + 8] - '1') * 8;
      dep = std::atoi(r.c_str() + r.find("depth ") + 6);
      size_t e = r.rfind(' ', w - 1);
      a.raw = (float)std::atof(r.c_str() + e + 2) * (r[e + 1] == (s.turn ? 'B' : 'W') ? 1 : -1);
    }
    a.exact = dep >= 64 - popc(s.all()) && r.compare(q, 5, "@100%") == 0;
    a.score = a.raw + (s.turn ? -1 : 1) * s.forWhite(s.ru->v[REVKOMI]);
    int e = 64 - popc(s.all());
    a.v = a.exact ? (float)((a.score > 0) - (a.score < 0)) : std::tanh(a.score / (e < 16 ? 2 : e < 22 ? 4 : 6.5f));
    a.d = a.exact && a.score == 0;
    a.best = 0xFFFF;
    for (int i = 0; i < n; i++)
      if (isPlace(mv[i]) && (mv[i] & 63) == at) a.best = mv[i];
    if (a.best == 0xFFFF) oops("Edax", b, r), a.best = mv[0];
    for (int i = 0; i < n; i++) a.pol.push_back({mv[i], mv[i] == a.best ? .92f : .08f / std::max(1, n - 1)});
    return ok;
  }
};

// ------------------------------------------------------------ 囲碁（1つのプロセスが、たくさんの局面をGPUでまとめて答える）
struct Kata {
  struct Req {
    const State* s;
    Answer* a;
    std::atomic<int>* left;
  };
  Proc p;
  bool ok;
  std::mutex m, pipe;
  std::condition_variable cv;
  std::unordered_map<u64, Req> wait;
  u64 id = 0;
  std::thread rd;
  Kata() {
    std::string k = home + "\\teachers\\katago\\";
    ok = p.start(k + "cuda\\katago.exe", "analysis -config engine/katago.cfg -model teachers/katago/net9x9.bin.gz", home,
                 home + "\\data\\katago-" + std::to_string(GetCurrentProcessId()) + ".log", BELOW_NORMAL_PRIORITY_CLASS);
    if (ok) rd = std::thread([this] { read(); });
  }
  static const char* skip(const char* t, const char* key) {
    const char* k = t ? std::strstr(t, key) : nullptr;
    return k ? k + std::strlen(key) : nullptr;
  }
  void read() {
    std::string l;
    while (p.line(l)) {
      const char* i = skip(l.c_str(), "\"id\":\"");
      if (!i || std::strstr(l.c_str(), "\"isDuringSearch\":true")) continue;
      u64 k = std::strtoull(i, nullptr, 10);
      Req r;
      {
        std::lock_guard<std::mutex> g(m);
        auto it = wait.find(k);
        if (it == wait.end()) continue;
        r = it->second;
        wait.erase(it);
      }
      parse(l, *r.s, *r.a);
      if (--*r.left == 0) {
        std::lock_guard<std::mutex> g(m);
        cv.notify_all();
      }
    }
    std::lock_guard<std::mutex> g(m); // KataGo が止まった
    ok = false;
    for (auto& w : wait) bad++, --*w.second.left;
    wait.clear();
    cv.notify_all();
  }
  static int at(int q) { return (7 - (q >> 3)) * 8 + (q & 7); } // KataGo は上の段から並べる
  void parse(const std::string& l, const State& s, Answer& a) {
    const char *t = l.c_str(), *root = skip(t, "\"rootInfo\":{"), *o = skip(t, "\"ownership\":["), *q = skip(t, "\"policy\":["), *w = skip(root, "\"winrate\":");
    u16 mv[MAXMOVES];
    int n = s.moves(mv);
    if (!w || !q) {
      oops("KataGo", fen(s), l.substr(0, 300));
      a.best = mv[0];
      return;
    }
    a.v = 2 * std::strtof(w, nullptr) - 1;
    a.raw = a.score = std::strtof(skip(root, "\"scoreLead\":"), nullptr);
    if (o) {
      a.has = 1;
      char* e = (char*)o;
      float x[64];
      for (int i = 0; i < 64; i++) x[i] = std::strtof(e, &e), e++;
      for (int i = 0; i < 64; i++)
        if (std::abs(x[at(i)]) > .35f) a.own[x[at(i)] > 0 ? s.turn : s.turn ^ 1] |= bit(i);
    }
    float x[65], sum = 0, top = -1;
    char* e = (char*)q;
    for (int i = 0; i < 65; i++) x[i] = std::strtof(e, &e), e++;
    for (int i = 0; i < n; i++) {
      float f = std::max(0.f, x[mv[i] == PASS ? 64 : at(mv[i] & 63)]);
      a.pol.push_back({mv[i], f});
      sum += f;
      if (f > top) top = f, a.best = mv[i];
    }
    for (auto& y : a.pol) y.second /= std::max(sum, 1e-9f);
    // 深く読んだときは、その結論を使う
    const char* b = skip(t, "\"moveInfos\":[{");
    if (b && b < root && std::strstr(b, "\"order\":1,")) {
      const char* z = skip(b, "\"move\":\"");
      int g = z[0] == 'p' ? -1 : (z[0] - 'A') + (z[1] - '1') * 8;
      for (int i = 0; i < n; i++)
        if (g < 0 ? mv[i] == PASS : isPlace(mv[i]) && (mv[i] & 63) == g) a.best = mv[i];
    }
    // このゲームでは死んだ石も数える。取り切る前にパスして負けないようにする
    float c[2];
    s.countGo(c);
    bool ahead = c[s.turn] > c[s.turn ^ 1];
    if (s.passes && ahead) a.best = PASS, a.v = 1, a.exact = 1;
    else if (a.best == PASS && !ahead && a.v > -.5f) {
      float f = -1;
      for (auto& y : a.pol)
        if (y.first != PASS && y.second > f) f = y.second, a.best = y.first;
    }
  }
  void ask(const State& s, const Trail& t, int visits, Answer& a, std::atomic<int>& left) {
    char k[64];
    std::string q;
    {
      std::lock_guard<std::mutex> g(m);
      if (!ok) {
        bad++;
        left--;
        return;
      }
      wait[++id] = {&s, &a, &left};
      std::snprintf(k, sizeof k, "%llu", (unsigned long long)id);
    }
    q = std::string("{\"id\":\"") + k + "\"," + t.from + ",\"moves\":[" + t.mv + "],\"komi\":";
    std::snprintf(k, sizeof k, "%g", s.forWhite(s.ru->v[KOMI]));
    q += k;
    q += ",\"rules\":{\"ko\":\"POSITIONAL\",\"scoring\":\"AREA\",\"tax\":\"NONE\",\"suicide\":false,\"hasButton\":false,\"whiteHandicapBonus\":\"0\",\"friendlyPassOk\":false},"
         "\"boardXSize\":8,\"boardYSize\":8,\"includePolicy\":true,\"includeOwnership\":true,\"maxVisits\":" + std::to_string(visits) + "}\n";
    std::lock_guard<std::mutex> g(pipe); // 送っている間も答えを受け取れるように、m とは別の鍵にする
    p.send(q);
  }
  void join(std::atomic<int>& left) {
    std::unique_lock<std::mutex> g(m);
    while (!cv.wait_for(g, std::chrono::seconds(5), [&] { return left <= 0; }))
      if (WaitForSingleObject(p.h, 0) == WAIT_OBJECT_0) { // KataGo が落ちた
        std::fprintf(stderr, "KataGo が止まりました。data/katago.log を見てください\n");
        std::fflush(stderr);
        std::_Exit(3);
      }
  }
};
inline Kata& kata() {
  static Kata* k = new Kata();
  return *k;
}

// ------------------------------------------------------------ 窓口
/** 王を取れる局面（本物のチェスではありえない形）は、こちらで答える */
inline bool kingShot(const State& s, Answer& a) {
  if (s.mode != CHESS) return false;
  u64 k = s.occ[s.turn ^ 1] & s.kind[pK];
  u16 mv[MAXMOVES];
  int n = s.moves(mv), hit = 0;
  for (int i = 0; i < n; i++) hit += k >> (mv[i] >> 6 & 63) & 1;
  if (!hit) return false;
  a.v = 1;
  a.raw = 20000;
  a.exact = 1;
  for (int i = 0; i < n; i++) {
    bool h = k >> (mv[i] >> 6 & 63) & 1;
    if (h) a.best = mv[i];
    a.pol.push_back({mv[i], h ? 1.f / hit : 0.f});
  }
  return true;
}

/** チェスとリバーシは、呼んだスレッドごとに専用のエンジンが答える */
inline void one(const State& s, const Trail& t, const Effort& e, Answer& a) {
  static thread_local std::unique_ptr<Fish> fish[2];
  static thread_local std::unique_ptr<Edax> edax;
  asked++;
  if (kingShot(s, a)) return;
  if (s.mode == CHESS) {
    auto& f = fish[s.native];
    if (!f) f = std::make_unique<Fish>(s.native);
    f->ask(s, t, e.nodes, a);
  } else if (s.mode == REV) {
    if (!edax) edax = std::make_unique<Edax>();
    if (!edax->ask(s, e.depth, a)) edax = nullptr; // 落ちていたら、次は新しく起動する
  } else {
    std::atomic<int> left{1};
    kata().ask(s, t, e.visits, a, left);
    kata().join(left);
  }
}

struct Ask : Spot {
  Ask() {}
  Ask(const Spot& s) : Spot(s) {}
  Trail t;
  Answer a;
  std::vector<Game::Rec> recs;
  Game* game = nullptr;
  Rng g;
  bool full = false;
};
typedef std::vector<std::unique_ptr<Ask>> Asks;

/** 指せる手が1つしかない間は進める。終わったら、その結果を答えにする */
inline void force(Ask& x) {
  u16 mv[MAXMOVES];
  while (x.s.stage == MOVE && x.s.moves(mv) == 1) {
    int c = x.s.turn;
    x.s.apply(mv[0]);
    x.t.push(x.s, mv[0], c);
  }
  if (x.s.stage != OVER) return;
  int w = x.s.winner;
  x.a.v = w == 2 ? 0.f : w == x.s.turn ? 1.f : -1.f;
  x.a.d = w == 2;
  x.a.exact = 1;
}

/** まとめて聞く */
inline void all(Pool& pool, Asks& q, const Effort& e) {
  pool.run((int)q.size(), [&](int i) { force(*q[i]); });
  std::vector<Ask*> rest;
  std::atomic<int> left{0};
  std::vector<Ask*> go;
  for (auto& x : q)
    if (x->s.stage == MOVE) (x->s.mode == GO ? go : rest).push_back(x.get());
  left = (int)go.size();
  for (Ask* x : go) kata().ask(x->s, x->t, e.visits, x->a, left);
  asked += go.size();
  pool.run((int)rest.size(), [&](int i) { one(rest[i]->s, rest[i]->t, e, rest[i]->a); }, 1);
  if (!go.empty()) kata().join(left);
}


// ------------------------------------------------------------ 手本づくり
/** 答えの付いた局面を、学習データの形にする */
inline Sample sample(const Ask& x) {
  Sample s;
  features(x.s, s.pl, s.gl);
  for (auto& p : x.a.pol) s.pol.push_back((u32)polIdx(p.first, x.s.turn) << 16 | (u32)(p.second * 65535 + .5f));
  s.v = s.z = x.a.v;
  s.d = x.a.d;
  s.score = x.a.score / 32;
  s.left = -1;
  s.hasOwn = x.s.mode == CHESS ? 0 : x.a.has ? 1 : 2;
  for (int i = 0; i < 2; i++) s.own[i] = x.s.turn ? flipv(x.a.own[i ^ 1]) : x.a.own[i];
  s.fin = (int8_t)x.s.mode;
  s.turnable = x.s.castle ? 0 : x.s.mode != CHESS ? 2 : 1;
  return s;
}
inline void record(const Ask& x, Replay& rep) {
  if (x.s.stage == MOVE) rep.add(sample(x));
}

/** q の局面から本物のAIどうしで続きを指し、各局面の答えを手本にする。
    more: 1手ごとに続ける確率、full: 最後まで本気で指す割合、slip: それ以外で、わざと別の手を指す確率 */
inline void lessons(Pool& pool, Replay& rep, Asks& q, const Effort& e, float more, float full, float slip, u64 seed) {
  for (size_t i = 0; i < q.size(); i++) {
    q[i]->g.x = (seed + i) * 0x9E3779B97F4A7C15ull;
    q[i]->full = q[i]->g.f() < full;
    q[i]->t.set(q[i]->s);
  }
  auto go = [](Ask& x, u16 m) {
    int c = x.s.turn;
    x.s.apply(m);
    x.t.push(x.s, m, c);
  };
  while (!q.empty()) {
    pool.run((int)q.size(), [&](int i) { force(*q[i]); });
    auto end = std::partition(q.begin(), q.end(), [](auto& x) { return x->s.stage == MOVE; });
    for (auto it = end; it != q.end(); ++it)
      for (auto& r : (*it)->recs) {
        if ((*it)->full) {
          int w = (*it)->s.winner;
          r.s.left = ((*it)->s.ply - r.ply) / 50.f;
          r.s.z = w == 2 ? 0.f : w == r.pl ? 1.f : -1.f;
          r.s.d = w == 2;
        }
        if (r.s.hasOwn == 2 && (*it)->s.reason == R_REV) {
          r.s.hasOwn = 1;
          for (int k = 0; k < 2; k++) r.s.own[k] = r.pl ? flipv((*it)->s.occ[k ^ 1]) : (*it)->s.occ[k];
        }
        rep.add(std::move(r.s));
      }
    q.erase(end, q.end());
    all(pool, q, e);
    pool.run((int)q.size(), [&](int i) {
      Ask& x = *q[i];
      x.recs.push_back({sample(x), x.s.turn, x.s.ply});
      u16 m = x.a.best;
      if (!x.full && x.g.f() < slip) m = x.a.pol[x.g.n((int)x.a.pol.size())].first;
      else if (x.s.mode == GO && m != PASS && x.g.f() < .3f) { // 囲碁は同じくらい良い手が多いので、その中から選ぶこともある
        float top = 0;
        for (auto& p : x.a.pol) top = std::max(top, p.second);
        std::vector<u16> good;
        for (auto& p : x.a.pol)
          if (p.first != PASS && p.second > .5f * top) good.push_back(p.first);
        if (!good.empty()) m = good[x.g.n((int)good.size())];
      }
      if (!x.full && x.g.f() >= more) x.s.stage = OVER;
      else go(x, m);
      x.a = Answer();
    });
  }
}
} // namespace master

inline float masterView(const State& s, const int* e, Replay* book) {
  master::Ask x(Spot(s, 0));
  x.t.set(x.s);
  master::force(x);
  if (x.s.stage == MOVE) {
    master::one(x.s, x.t, {e[0], e[1], e[2]}, x.a);
    if (book) master::record(x, *book);
  }
  return x.s.turn ? -x.a.v : x.a.v;
}

inline u16 masterMove(const State& s, const Trail& t, const int* e) {
  master::Answer a;
  master::one(s, t, {e[0], e[1], e[2]}, a);
  return a.best;
}
