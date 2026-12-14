// 局面の数値化、木探索（Gumbel AlphaZero 方式）、自己対局、学習データ置き場
#pragma once
#include "text.hpp"
#include <algorithm>
#ifndef FRONTIER_SINGLE
#include <atomic>
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <thread>
#endif
#include <vector>

const int NPL = 24, NGL = 64;             // 盤面の面の数、盤面以外の数値の数
const int NPOL = 79 * 64 + 5, MAXL = 448; // 手の番号の総数、1局面で扱う手の上限
const int NREC = 40;                      // 1局の記録の項目数

#ifdef _MSC_VER
inline u64 flipv(u64 x) { return _byteswap_uint64(x); }
#else
inline u64 flipv(u64 x) { return __builtin_bswap64(x); }
#endif

// ------------------------------------------------------------ 手の番号（指す側から見た向き）
inline int polIdx(u16 m, int c) {
  if (m == PASS) return 79 * 64;
  if (m >= KEEP) return 79 * 64 + 1 + (m - KEEP);
  int x = c ? 56 : 0;
  if (isPlace(m)) return (73 + (m >> 6 & 7)) * 64 + ((m & 63) ^ x);
  int f = (m & 63) ^ x, t = (m >> 6 & 63) ^ x, pr = m >> 12 & 7;
  int df = (t & 7) - (f & 7), dr = (t >> 3) - (f >> 3), pl;
  if (pr > 1) pl = 64 + (df + 1) * 3 + pr - 2;
  else if (df && dr && std::abs(df) != std::abs(dr)) {
    pl = 56 + (df > 0) * 4 + (dr > 0) * 2 + (std::abs(df) == 2);
  } else {
    int sx = (df > 0) - (df < 0), sy = (dr > 0) - (dr < 0);
    static const int dir[3][3] = {{5, 6, 7}, {4, -1, 0}, {3, 2, 1}}; // [sx+1][sy+1]
    pl = dir[sx + 1][sy + 1] * 7 + std::max(std::abs(df), std::abs(dr)) - 1;
  }
  return pl * 64 + f;
}

inline u64 attacks(const State& s, int c) {
  u64 me = s.occ[c], a = s.all(), out = 0, p = me & s.kind[pP];
  out |= c ? ((p >> 9) & ~FH) | ((p >> 7) & ~FA) : ((p << 7) & ~FH) | ((p << 9) & ~FA);
  for (u64 b = me & s.kind[pN]; b;) out |= T.knight[pop(b)];
  for (u64 b = me & s.kind[pK]; b;) out |= T.king[pop(b)];
  for (u64 b = me & (s.kind[pR] | s.kind[pQ]); b;) out |= rookAtt(pop(b), a);
  for (u64 b = me & (s.kind[pB] | s.kind[pQ]); b;) out |= bishAtt(pop(b), a);
  return out;
}

/** 駒の取り合いを読み切ったときのチェスの形勢（sense.hpp）。o[0]=手番側が指す場合 o[1]=相手が指す場合 */
void chessSense(const State& s, float* o);

/** 手番側から見た局面を数値にする */
inline void features(const State& s, u64* p, float* g) {
  int c = s.turn, o = c ^ 1;
  const Rules& r = *s.ru;
  // 規則が違って見えても同じゲームになる条件を同じ入力にする。
  // 採点するルール、合法手、学習済みの重みは変更しない。旧評価の再開は別扱い。
  const bool cycle = r.i(LEGACY_INPUT)!=1 && r.i(ORDER)==1 && !r.i(FREE2) && !r.i(AGAIN)
    && r.i(CHANGES)==2 && r.i(RIGHT2)==3 && !r.i(LIMIT1) && !r.i(LIMIT2);
  const bool logicalLimits = cycle && r.i(LEGACY_INPUT)==2;
  u64 me = s.occ[c], op = s.occ[o], e = ~(me | op);
  std::memset(p, 0, NPL * 8);
  for (int k = 0; k < 6; k++) {
    p[k] = me & s.kind[k];
    p[6 + k] = op & s.kind[k];
  }
  if (s.stage == MOVE && s.mode != CHESS) p[12] = s.legalPoints(c);
  p[13] = revMoves(me, op);
  p[14] = revMoves(op, me);
  for (int k = 0; k < 2; k++)
    for (u64 q = s.occ[k]; q;) {
      u64 gr = flood(q & -q, s.occ[k]);
      q &= ~gr;
      int l = popc(nb4(gr) & e);
      if (l < 3) p[15 + l] |= gr;
    }
  p[18] = attacks(s, c);
  p[19] = attacks(s, o);
  if (s.ep < 64) p[20] = bit(s.ep);
  if (s.last < 64) p[21] = bit(s.last);
  if (c)
    for (int i = 0; i < NPL; i++) p[i] = flipv(p[i]);

  std::memset(g, 0, NGL * 4);
  bool fst = c == s.first;
  g[s.mode] = 1;
  g[3] = s.stage == CHANGE;
  g[3 + s.phase] = 1;
  if (s.phase <= r.i(CHANGES))
    for (int m = 0; m < 3; m++) g[7 + m] = !(s.used >> m & 1) && s.follows(s.mode, m, s.phase);
  g[10] = s.mayChange(c, s.phase);
  g[11] = s.mayChange(o, s.phase);
  g[12] = s.phase == 1 && s.mayChange(c, 2);
  g[13] = s.phase == 1 && s.mayChange(o, 2);
  g[14] = fst;
  for (int i = 0; i < 4; i++) g[15 + i] = s.castle >> (c ? (i ^ 2) : i) & 1;
  g[19] = s.native;
  g[20] = s.half / 50.f;
  if (s.mode == CHESS) {
    int n = 0;
    for (int i = s.nh - 1; i >= 0; i -= 2) n += s.hist[i] == s.hist[s.nh - 1];
    g[21] = n > 1;
  }
  g[22] = s.passes;
  static const float per[5] = {1, 1, .5f, .5f, .5f};
  for (int k = 0; k < 5; k++) {
    g[23 + k] = s.res[c][k] * per[k];
    g[28 + k] = s.res[o][k] * per[k];
  }
  g[33] = s.res[c][pP] / 56.f;
  g[34] = s.res[o][pP] / 56.f;
  float sg = c ? -1.f : 1.f;
  g[35] = sg * s.forWhite(r.v[KOMI]) / 10;
  g[36] = sg * s.forWhite(r.v[REVKOMI]) / 10;
  int hold = r.i(s.phase == 1 ? HOLD1 : HOLD2), lim = r.i(s.phase == 1 ? LIMIT1 : LIMIT2);
  // 2番目の唯一の権利者は1,3,5...手目に指す（パスも1手）。
  int later = r.i(HOLD2);
  if (cycle && later>0 && !(later&1)) ++later;
  if (logicalLimits) {
    // 着手後に宣言するので、初手からの解禁は無条件と同じ。
    if (later==1) later=0;
    if (hold==1) hold=0;
    // 初期4枚から、パスなしでも1手につき1枚しか増えない。
    // 各色の必要枚数を揃える前に明ける手数制限は、取りの例外も含めて効かない。
    // 既存の王なら免除する規則ではこの置き換えをしない。
    if (s.phase==1 && s.mode==REV && !r.i(HEIRS) && r.i(CROWN)>0
        && hold<=2*r.i(CROWN)-4) hold=0;
  }
  if (s.phase==2) hold=later;
  if (s.phase > 2) hold = lim = 0;
  g[37] = std::max(0, hold - s.phasePly) / 20.f;
  g[38] = (lim > 0) - (lim < 0);
  g[39] = lim ? std::max(0, std::abs(lim) - s.phasePly) / 40.f : 0;
  if (!lim && s.phasePly < hold && s.captureThreshold()) {
    g[38] = -.125f * s.captureThreshold();
    if (s.stage == CHANGE || (r.i(RESPONSE) && s.taken>=s.captureThreshold())) g[37] = 0;
  }
  if (s.phase == 1) {
    g[40] = later / 20.f;
    g[41] = (r.v[LIMIT2] > 0) - (r.v[LIMIT2] < 0);
    g[42] = std::abs(r.v[LIMIT2]) / 40;
    if (!r.i(LIMIT2) && later && r.i(SPARK))
      g[41] = -.125f * (cycle && s.mode!=GO ? 1.f : std::abs(r.v[SPARK]));
  }
  g[43] = s.again() ? (r.i(AGAIN) == 2 ? .75f : 1.f) : 0.f;
  g[44] = r.v[KINGP] / 8;
  g[45] = r.v[NOCHECK];
  g[46] = r.v[CDRAW] == 1 ? 1.f : r.v[CDRAW] == 2 ? (fst ? -.5f : .5f) : 0.f; // 探す範囲に入れていないので1つにまとめた（47 は KINGBACK に使う）
  g[47] = r.v[KINGBACK];
  g[48] = s.phasePly / 40.f;
  g[49] = s.ply / 100.f;
  g[50] = r.v[RIGHT2] == 3;
  g[51] = r.v[SAFE] > 0;
  g[52] = std::max(0.f, r.v[SAFE] - 1) / 2;
  int ord = r.i(ORDER);
  if (ord >= 1 && ord <= 3) g[52 + ord] = 1;
  if (cycle) {
    // 既に通った種目の入口や、二度と使わないコミは先の判断に影響しない。
    if (s.used & (1<<CHESS)) g[45]=0;
    if ((s.used & (1<<REV)) && r.i(SAFE)>0) g[52]=2.5f;
    if ((s.used & (1<<GO)) && s.mode!=GO) g[35]=sg*.25f;
  }
  if (s.fixed()) { // もうルールが変わらないなら、変え方の決まりは関係ない。どのルール案でも同じ入力にする
    int left[2] = {0, 0};
    for (int k = 0; k < 6; k++) left[0] += s.res[c][k], left[1] += s.res[o][k];
    std::memset(g + 3, 0, 12 * 4);
    if (left[0] > 24 && left[1] > 24) std::memset(g + 23, 0, 12 * 4);
    std::memset(g + 37, 0, 9 * 4);
    std::memset(g + 48, 0, 8 * 4);
    g[47] = 0;
    g[6] = 1;
  } else {
    g[59] = r.v[KPASS], g[60] = ord == 4, g[61] = ord == 5, g[62] = ord == 6, g[63] = r.v[FREE2];
    if (r.i(SPARK) && r.i(RESPONSE) && !r.i(FREE2) &&
        (!logicalLimits || (s.phasePly<hold && s.captureThreshold()) || (s.phase==1 && later)))
      g[63]=-.5f*r.v[RESPONSE];
    if (r.i(CROWN) && s.chessAhead()) {
      g[46] = -.5f - std::abs(r.v[CROWN]) / (r.v[CROWN] < 0 ? 24.f : 12.f);
      if (r.v[CROWN] < 0) g[47] = -1.f;
      else if (r.i(HEIRS)) g[47] = -.5f;
      State t = s;
      if (t.crown(s.stage == CHANGE ? c : o)) {
        p[22] = c ? flipv(t.kingOf[c]) : t.kingOf[c];
        p[23] = c ? flipv(t.kingOf[o]) : t.kingOf[o];
        chessSense(t, g + 56);
      }
      return;
    }
    if (r.i(KINGBACK)) p[22] = s.kingOf[c], p[23] = s.kingOf[o]; // だれが置いたキングか（チェスに変えると、その色に戻る）
    if (c && r.i(KINGBACK)) p[22] = flipv(p[22]), p[23] = flipv(p[23]);
  }
  chessSense(s, g + 56); // 56〜58
}

// ------------------------------------------------------------ 学習データ
struct Sample {
  u64 pl[NPL], own[2]; // own: 終局時の自分／相手の地（囲碁・リバーシ）
  float gl[NGL];
  std::vector<u32> pol; // 手の番号<<16 | 確率
  float v, z, score, left, d;   // 形勢、勝敗、点差、残り手数（負なら不明）、引き分けの見込み
  int8_t hasOwn, fin, turnable; // hasOwn: 0=なし 1=地と点差 2=点差だけ。turnable: 向きを変えても同じ局面か 0=不可 1=左右 2=8方向
};

#ifndef FRONTIER_SINGLE
inline u64 symBits(u64 x, int k) { // k: 1=左右 2=上下 4=転置
  if (k & 1) {
    x = (x >> 1 & 0x5555555555555555ull) | (x & 0x5555555555555555ull) << 1;
    x = (x >> 2 & 0x3333333333333333ull) | (x & 0x3333333333333333ull) << 2;
    x = (x >> 4 & 0x0F0F0F0F0F0F0F0Full) | (x & 0x0F0F0F0F0F0F0F0Full) << 4;
  }
  if (k & 2) x = flipv(x);
  if (k & 4) {
    u64 t = 0x0F0F0F0F00000000ull & (x ^ (x << 28));
    x ^= t ^ (t >> 28);
    t = 0x3333000033330000ull & (x ^ (x << 14));
    x ^= t ^ (t >> 14);
    t = 0x5500550055005500ull & (x ^ (x << 7));
    x ^= t ^ (t >> 7);
  }
  return x;
}
inline int symSq(int s, int k) { return lsb(symBits(bit(s), k)); }
/** 手の番号を左右反転などに合わせて変える（チェスの手は左右反転だけ） */
struct SymTable {
  u16 t[8][NPOL];
  SymTable() {
    for (int k = 0; k < 8; k++)
      for (int i = 0; i < NPOL; i++) {
        int pl = i / 64, s = i & 63, q = pl;
        if (i >= 79 * 64) {
          t[k][i] = (u16)i;
          continue;
        }
        if (k == 1) {
          static const int dir[8] = {0, 7, 6, 5, 4, 3, 2, 1};
          if (pl < 56) q = dir[pl / 7] * 7 + pl % 7;
          else if (pl < 64) q = 56 + ((pl - 56) ^ 4);
          else if (pl < 73) q = 64 + (2 - (pl - 64) / 3) * 3 + (pl - 64) % 3;
        }
        t[k][i] = (u16)(q * 64 + symSq(s, k));
      }
  }
};
inline const SymTable SYM;

struct Replay {
  std::vector<Sample> buf;
  size_t cap = 0, head = 0;
  u64 total = 0;
  std::mutex m;
  void add(Sample&& s) {
    std::lock_guard<std::mutex> l(m);
    if (!cap) return;
    if (buf.size() < cap) buf.push_back(std::move(s));
    else {
      buf[head] = std::move(s);
      head = (head + 1) % cap;
    }
    total++;
  }
};
#else
struct Replay;
#endif

// ------------------------------------------------------------ 補助
struct Rng {
  u64 x;
  u64 next() {
    x += 0x9E3779B97F4A7C15ull;
    u64 z = x;
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
  }
  float f() { return (next() >> 40) * (1.f / (1 << 24)); }
  int n(int k) { return (int)(next() >> 33) % k; }
};

#ifndef FRONTIER_SINGLE
class Pool {
  std::vector<std::thread> th;
  std::mutex m;
  std::condition_variable cv, done;
  std::function<void(int)> fn;
  std::atomic<int> next{0};
  int n = 0, gen = 0, busy = 0, step = 8;
  std::mutex turn;
  bool stop = false;
  void work() {
    for (int i; (i = next.fetch_add(step)) < n;)
      for (int j = i; j < std::min(n, i + step); j++) fn(j);
  }

public:
  explicit Pool(int k) {
    for (int t = 0; t < k - 1; t++)
      th.emplace_back([this] {
        int g = 0;
        for (;;) {
          {
            std::unique_lock<std::mutex> l(m);
            cv.wait(l, [&] { return stop || gen != g; });
            if (stop) return;
            g = gen;
          }
          work();
          std::lock_guard<std::mutex> l(m);
          if (--busy == 0) done.notify_one();
        }
      });
  }
  ~Pool() {
    {
      std::lock_guard<std::mutex> l(m);
      stop = true;
    }
    cv.notify_all();
    for (auto& t : th) t.join();
  }
  /** chunk: 1つのスレッドが一度に受け持つ数 */
  void run(int k, std::function<void(int)> f, int chunk = 8) {
    std::lock_guard<std::mutex> one(turn); // 2か所から同時に頼まれたら、順番に進める
    {
      std::lock_guard<std::mutex> l(m);
      fn = std::move(f);
      n = k;
      step = chunk;
      next = 0;
      busy = (int)th.size();
      gen++;
    }
    cv.notify_all();
    work();
    std::unique_lock<std::mutex> l(m);
    done.wait(l, [&] { return busy == 0; });
  }
};
#endif

// ------------------------------------------------------------ 探索
struct Cfg {
  int sims[2] = {32, 32}; // 1手あたりの読みの回数（A側, B側）
  int net[2] = {0, 0};    // 使うネットの番号
  int m = 16;             // 最初に候補にする手の数
  float cvisit = 50, cscale = .5f;
  int noisePlies = 999;   // 何手目まで手にばらつきを入れるか
  float noise = 1;
  bool deliberate = false; // 測定用。ルールを変えるかどうかは毎回読む
  // 研究専用。1〜4はA側の宣言のみ。5〜7はA側の着手候補も絞る。相手の方策は共通。
  int strategy = 0; // 1=即使用 2=初回を見送る 3=31手まで待つ 4=常に見送る 5=隣接K 6=変更を作り即使用 7=期限回避
  bool fullReads = false;
  int record = 1;         // 学習データを残すか
  float randP = .2f;      // 序盤をでたらめに進める対局の割合
  int randMax = 12;
  float wild = .25f;      // でたらめの中でさらに一様に選ぶ割合
  int keep = 0;           // 棋譜を残すか
  int maxPly = 0;         // この手数で打ち切り、形勢で勝敗を決める（採点用。0=なし）
  int judge = 0;          // もうルールが変わらなくなったら 1=そこで打ち切り、本物のAIの判定で決着 2=続けるが、判定も聞く 3=残りは本物のAIどうしが指す
  float what = 0;         // 「もし今ルールを変えたら」の局面を、先生に聞く候補として残す割合
  int pro = 0;            // 本物のAIが指すところ 1=B側のすべて 2=もうルールが変わらなくなってから
  int effort[3] = {5000, 8, 1}; // そのときの考える深さ（チェスの読む数、リバーシの読む手数、囲碁の読む数）
  int consult = 0;        // 「今ルールを変えたらどうなるか」を本物のAIに聞いてから決める側 1=A 2=B 3=両方
  int focus[2][3] = {{0, 0, 0}, {0, 0, 0}}; // 得意なルール: そのルールの局面では、この回数だけ読む（A側, B側。0 なら sims のまま）
};

/** 本物のAIに1手選んでもらう（masters.hpp） */
inline u16 masterMove(const State& s, const Trail& t, const int* effort);
/** 本物のAIから見た形勢（白から見た値）。答えは手本として book にも残す */
inline float masterView(const State& s, const int* effort, struct Replay* book);
// 研究対局だけで使う。候補2本の静的な読みで、切るかどうかを選ぶ。
namespace observer { inline int decide(const State&, const u16*, int, int); }

struct Job {
  Rules ru;
  int id, start, aFirst;
  int policy[2] = {-1,-1};
};

struct Edge {
  float p;
  int ch;
  u16 mv;
};
struct Node {
  int e0, n;
  float w, raw; // 白から見た値
  u16 ne, nv;
  u8 pl, term;
};

/** m 個の候補に n 回の読みを割り振る順（半分ずつ絞る） */
struct Schedule {
  std::vector<u16> t[33][2];
  static std::vector<u16> make(int m, int n) {
    std::vector<u16> s;
    if (m <= 1) {
      for (int i = 0; i < n; i++) s.push_back((u16)i);
      return s;
    }
    int lg = 0, k = m;
    while ((1 << lg) < m) lg++;
    std::vector<int> v(m, 0);
    while ((int)s.size() < n) {
      int ex = std::max(1, n / (lg * k));
      for (int e = 0; e < ex; e++)
        for (int i = 0; i < k; i++) s.push_back((u16)v[i]++);
      k = std::max(2, k / 2);
    }
    s.resize(n);
    return s;
  }
};

/** 1手で勝てるか（詰み・王取り）。終局はルールチェンジより先に決まるので、どのフェーズでも正しい */
inline bool mateNow(const State& s, const u16* mv, int n) {
  int o = s.turn ^ 1;
  u64 ok = s.occ[o] & s.kind[pK];
  for (int i = 0; i < n; i++)
    if (ok >> (mv[i] >> 6 & 63) & 1) return true;
  State t;
  u16 tmp[MAXMOVES];
  for (int i = 0; i < n; i++) {
    t = s;
    t.doChess(mv[i], false);
    if (t.inCheck(o) && !t.genChess(o, tmp, true)) return true;
  }
  return false;
}

struct Result {
  float v[NREC];
};

/** 本物のAIに見てもらう局面 */
struct Spot {
  Rules ru;
  State s;
  int id = 0;
  Spot() {}
  Spot(const State& t, int i) : ru(*t.ru), s(t), id(i) { s.ru = &ru; }
  Spot(const Spot& o) : ru(o.ru), s(o.s), id(o.id) { s.ru = &ru; }
};
/** 本物のAIの判定（白から見た値） */
struct Verdict {
  float v, d, score;
  int8_t has;
  u64 own[2];
};
struct Game;
/** 本物のAIに聞く順番待ちの置き場 */
#ifndef FRONTIER_SINGLE
// 手を選ぶ前からの局面比較。正ならその手で変更、負ならその手では見送る。
// 一つ先の節でも同じ制約を守り、その後は解除する。通常の対局では一度も使わない。
inline int trialMoves(const State& s,u16* a,int n,int onlyAt) {
  const int at=std::abs(onlyAt);
  if (!at || (s.stage==MOVE ? s.ply+1 : s.ply)!=at) return n;
  if (s.stage==CHANGE) {
    int k=0;
    for (int i=0;i<n;i++) if ((a[i]!=KEEP)==(onlyAt>0)) a[k++]=a[i];
    return k;
  }
  if (s.stage!=MOVE) return n;
  int lim=s.ru->i(s.phase==1 ? LIMIT1 : LIMIT2);
  if (onlyAt<0 && (lim<=0 || s.phasePly+1<lim)) return n;
  int k=0;
  for (int i=0;i<n;i++) {
    State t=s;
    t.apply(a[i]);
    // 期限後の延期は終局する手を含めない。「今使う」も実際に宣言できる手だけ。
    if (t.stage==(onlyAt>0?CHANGE:MOVE)) a[k++]=a[i];
  }
  return k;
}

struct Desk {
  std::mutex m;
  std::vector<std::unique_ptr<Game>> late;       // 決着だけが残っている対局
  std::vector<std::unique_ptr<Spot>> what, seen; // もし今変えたら／判定だけほしい局面
  Replay* book = nullptr;                        // 手本の置き場
};
#else
struct Desk;
#endif

struct Game {
  Rules ru;
  State root, leaf;
  Rng rng;
  Job job;
  bool live = false, waitRoot = false;
  std::vector<Node> nodes;
  std::vector<Edge> edges;
  std::vector<int> path;
  u16 rm[MAXMOVES], lm[MAXMOVES];
  int nr = 0, nl = 0, done = 0, sims = 0, randLeft = 0, side = 0;
  int calm = 0; // 勝負がほぼ決まった局面が何手続いているか
  float rl[MAXMOVES], rg[MAXMOVES], rp[MAXMOVES];
  int rch[MAXMOVES], cons[64], nc = 0;
  std::vector<u16> seq;
  struct Rec {
    Sample s;
    int pl, ply;
  };
  std::vector<Rec> recs;
  // 1局の記録
  std::vector<std::pair<int, float>> trace; // 手数と、先手から見た形勢
  double sumLeg = 0, sumEff = 0;
  int decisions = 0, modePly[3];
  int visits[2][3]{}; // 研究用。双方が各ルールで実際に割り当てた探索回数。宣言の判断を含む。
#ifndef FRONTIER_SINGLE
  int onlyAt=0;
#endif
  int offers[2][2]{};
  std::vector<u16> line; // 棋譜（ルールチェンジの判断も1手として入る）
  Trail trail;           // 本物のAIに伝える、ここまでの手順
  int uid = 0;
  float chg[2][3];       // ルールチェンジごとの記録: 変えた側（先手=1 後手=-1）、変えなかった場合の形勢、変えた場合の形勢（どちらも変えた側から見た値）
  bool seen = false;     // もうルールが変わらない局面に入った
  bool yields = false;   // 勝負が決まったら投了する（学習用の対局だけ。少しは最後まで指す）

  const Cfg* cf = nullptr;
  Replay* rep = nullptr;
  Desk* desk = nullptr;

  int newNode(int pl) {
    nodes.push_back({0, 0, 0, 0, 0, 0, (u8)pl, 0});
    return (int)nodes.size() - 1;
  }
  void backup(float vw) {
    for (int i : path) {
      nodes[i].n++;
      nodes[i].w += vw;
    }
  }
  float sigma(int maxN, float dq) const { return (cf->cvisit + maxN) * cf->cscale * dq; }

  int select(const Node& nd) const {
    float sg = nd.pl ? -1.f : 1.f, sp = 0, sq = 0;
    int N = 0, mx = 0;
    const Edge* e = &edges[nd.e0];
    for (int i = 0; i < nd.nv; i++) {
      const Node& c = nodes[e[i].ch];
      float q = sg * c.w / c.n;
      N += c.n;
      mx = std::max(mx, c.n);
      sp += e[i].p;
      sq += e[i].p * q;
    }
    float raw = sg * nd.raw, vm = N ? (raw + N * (sq / std::max(sp, 1e-9f))) / (1 + N) : raw;
    float Z = std::max(0.f, 1 - sp), x[64], best = -1e9f;
    for (int i = 0; i < nd.nv; i++) {
      const Node& c = nodes[e[i].ch];
      x[i] = e[i].p * std::exp(std::min(40.f, sigma(mx, sg * c.w / c.n - vm)));
      Z += x[i];
    }
    int bi = 0;
    for (int i = 0; i < nd.nv; i++) {
      float s = x[i] / Z - nodes[e[i].ch].n / (1.f + N);
      if (s > best) best = s, bi = i;
    }
    if (nd.nv < nd.ne && e[nd.nv].p / Z > best) bi = nd.nv;
    return bi;
  }

  /** 評価結果で葉を広げる。v は手番側から見た値 */
  void expand(int id, const u16* mv, int n, const float* lg, float v) {
    float ps[MAXMOVES], mx = -1e9f, z = 0;
    for (int i = 0; i < n; i++) mx = std::max(mx, lg[i]);
    for (int i = 0; i < n; i++) z += ps[i] = std::exp(lg[i] - mx);
    int k = std::min(n, 40), ord[MAXMOVES];
    for (int i = 0; i < n; i++) ord[i] = i;
    std::partial_sort(ord, ord + k, ord + n, [&](int a, int b) { return ps[a] > ps[b]; });
    Node& nd = nodes[id];
    nd.e0 = (int)edges.size();
    nd.ne = (u16)k;
    nd.raw = nd.pl ? -v : v;
    for (int i = 0; i < k; i++) edges.push_back({ps[ord[i]] / z, -1, mv[ord[i]]});
  }

  // -------------------------------------------------------- 根
  void openRoot(const float* lg, float v) {
    nodes[0].raw = root.turn ? -v : v;
    nodes[0].n = 1;
    nodes[0].w = nodes[0].raw;
    float mx = -1e9f, z = 0;
    for (int i = 0; i < nr; i++) mx = std::max(mx, rl[i] = lg[i]);
    for (int i = 0; i < nr; i++) z += rp[i] = std::exp(rl[i] -= mx);
    float ns = root.ply < cf->noisePlies && !(cf->deliberate && root.stage == CHANGE) ? cf->noise : 0;
    for (int i = 0; i < nr; i++) {
      rp[i] /= z;
      rch[i] = -1;
      rg[i] = ns ? -std::log(-std::log(rng.f() + 1e-8f) + 1e-8f) * ns : 0;
    }
    int s = cf->focus[side][root.mode] ? cf->focus[side][root.mode] : cf->sims[side];
    if (!cf->fullReads && root.stage == CHANGE) s = (s + 1) / 2;
    else if (!cf->fullReads && calm >= 4) s = std::min(s, std::max(8, s / 4));
    if (seen && cf->judge == 2) s = std::min(s, 6); // 勝敗は本物のAIが判定するので、残りは手数を知るためだけに指す
    nc = std::min({cf->m, nr, 63});
    int ord[MAXMOVES];
    for (int i = 0; i < nr; i++) ord[i] = i;
    std::partial_sort(ord, ord + nc, ord + nr, [&](int a, int b) { return rg[a] + rl[a] > rg[b] + rl[b]; });
    std::copy(ord, ord + nc, cons);
    sims = s;
    visits[side][root.mode]+=sims;
    done = 0;
    seq = Schedule::make(nc, s);
  }
  float rootQ(int a, float vm) const {
    if (rch[a] < 0) return vm;
    const Node& c = nodes[rch[a]];
    return (root.turn ? -1 : 1) * c.w / c.n;
  }
  float rootMix(int* maxN) const {
    float sg = root.turn ? -1.f : 1.f, sp = 0, sq = 0;
    int N = 0, mx = 0;
    for (int i = 0; i < nr; i++)
      if (rch[i] >= 0) {
        const Node& c = nodes[rch[i]];
        N += c.n;
        mx = std::max(mx, c.n);
        sp += rp[i];
        sq += rp[i] * sg * c.w / c.n;
      }
    *maxN = mx;
    float raw = sg * nodes[0].raw;
    return N ? (raw + N * (sq / std::max(sp, 1e-9f))) / (1 + N) : raw;
  }
  int pickRoot(int visits) const {
    int mx;
    float vm = rootMix(&mx), best = -1e9f;
    int bi = -1;
    for (int j = 0; j < nc; j++) {
      int a = cons[j], n = rch[a] < 0 ? 0 : nodes[rch[a]].n;
      if (n != visits) continue;
      float s = rg[a] + rl[a] + sigma(mx, rootQ(a, vm) - vm);
      if (s > best) best = s, bi = a;
    }
    return bi;
  }
  int finalMove() const {
    int mx;
    rootMix(&mx);
    return pickRoot(mx);
  }

  // -------------------------------------------------------- 1局の進行
  void begin(const Job& j, u64 seed) {
#ifndef FRONTIER_SINGLE
    onlyAt=0;
#endif
    job = j;
    ru = j.ru;
    rng.x = seed;
    root.init(&ru, j.start);
    live = true;
    seen = false;
    yields = cf->judge == 1 && rng.f() < .9f;
    if (cf->pro) trail.set(root);
    recs.clear();
    trace.clear();
    line.clear();
    sumLeg = sumEff = 0;
    decisions = calm = 0;
    std::memset(visits,0,sizeof visits);
    std::memset(offers,0,sizeof offers);
    modePly[0] = modePly[1] = modePly[2] = 0;
    std::memset(chg, 0, sizeof chg);
    randLeft = cf->randP > 0 && rng.f() < cf->randP ? 1 + rng.n(cf->randMax) : 0;
  }
#ifndef FRONTIER_SINGLE
  void play(u16 m) {
    if (root.stage == MOVE) modePly[root.mode]++;
    // 序盤の確率選択・期限の自動変更でも宣言者を落とさない。読んでいない比較値は欠測。
    if (root.stage == CHANGE && m >= TO && root.phase <= 2) {
      float* rec = chg[root.phase - 1];
      if (!rec[0]) {
        rec[0] = root.turn == root.first ? 1.f : -1.f;
        rec[1] = rec[2] = NAN;
      }
    }
    if (cf->keep) line.push_back(m);
    int c = root.turn;
    root.apply(m);
    if (cf->pro) trail.push(root, m, c);
  }
  /** 途中の対局を、決着待ちの置き場に移す */
  void park() {
    auto g = std::make_unique<Game>();
    g->ru = ru;
    g->root = root;
    g->root.ru = &g->ru;
    g->job = job;
    g->uid = uid;
    g->cf = cf;
    g->rep = rep;
    g->recs.swap(recs);
    g->trace.swap(trace);
    g->line.swap(line);
    g->sumLeg = sumLeg;
    g->sumEff = sumEff;
    g->decisions = decisions;
    std::copy(modePly, modePly + 3, g->modePly);
    std::memcpy(g->chg, chg, sizeof chg);
    g->seen = true;
    live = false;
    std::lock_guard<std::mutex> l(desk->m);
    desk->late.push_back(std::move(g));
  }
  void finish(std::vector<Result>* out, std::vector<std::vector<u16>>* lines, std::mutex* mu, const Verdict* vd = nullptr) {
    live = false;
    int w = root.winner;
    u64 own[2] = {0, 0};
    bool has = root.reason == R_GO || root.reason == R_REV;
    if (vd) {
      has = vd->has;
      own[0] = vd->own[0];
      own[1] = vd->own[1];
      root.score = vd->score;
    } else if (has) {
      own[0] = root.occ[0];
      own[1] = root.occ[1];
      if (root.reason == R_GO)
        for (u64 r = ~root.all(); r;) {
          u64 g = flood(r & -r, ~root.all()), n = nb4(g);
          r &= ~g;
          bool a = n & root.occ[0], b = n & root.occ[1];
          if (a != b) own[b] |= g;
        }
    }
    if (cf->record)
      for (auto& r : recs) {
        Sample& s = r.s;
        s.z = vd ? (r.pl ? -vd->v : vd->v) : w == 2 ? 0.f : w == r.pl ? 1.f : -1.f;
        s.d = vd ? vd->d : w == 2;
        s.hasOwn = has;
        for (int i = 0; i < 2; i++) s.own[i] = r.pl ? flipv(own[i ^ 1]) : own[i];
        s.score = has ? (r.pl ? -1 : 1) * root.score / 32 : 0;
        s.left = vd ? -1 : (root.ply - r.ply) / 50.f;
        s.fin = (int8_t)root.mode;
        rep->add(std::move(s));
      }
    Result x;
    std::memset(&x, 0, sizeof x);
    float* v = x.v;
    float fz = vd ? (root.first ? -vd->v : vd->v) : w == 2 ? 0.f : w == root.first ? 1.f : -1.f;
    v[0] = (float)job.id;
    v[1] = (float)job.start;
    v[2] = (float)job.aFirst;
    v[3] = fz;
    v[4] = root.reason;
    v[5] = root.mode;
    v[6] = (float)(root.order[0] + (root.phase > 1 ? 3 * root.order[1] : 0) + (root.phase > 2 ? 9 * root.order[2] : 0));
    v[7] = root.phase;
    v[8] = root.ply;
    for (int i = 0; i < 3; i++) {
      v[9 + i] = i < root.phase ? root.len[i] : 0.f;
      v[12 + i] = (float)modePly[i];
    }
    v[15] = (float)sumLeg;
    v[16] = (float)sumEff;
    v[17] = (float)decisions;
    // 形勢の入れ替わり（五分から0.15以上振れたら優勢とみなす）と、最後に勝者が劣勢だった手数
    int lead = 0, sw = 0, lastBad = 0, open = fz ? 0 : root.ply; // open: 勝負がまだ決まっていなかった最後の手数
    float worst = 1;
    double drama = 0;
    for (auto& t : trace) {
      int l = t.second > .15f ? 1 : t.second < -.15f ? -1 : 0;
      if (l && lead && l != lead) sw++;
      if (l) lead = l;
      if (fz) {
        float mine = t.second * fz;
        worst = std::min(worst, mine);
        if (mine < .5f) lastBad = t.first;
        if (mine < .85f) open = t.first;
      }
      drama += 1 - std::abs(t.second);
    }
    v[18] = (float)sw;
    v[19] = (float)lastBad;
    v[20] = worst;
    v[21] = root.score;
    v[22] = trace.empty() ? 0 : trace[0].second;
    v[23] = trace.empty() ? 0 : (float)(drama / trace.size());
    v[24] = (float)std::min(open + 1, (int)root.ply);
    v[25] = (float)uid;
    v[26] = (float)seen;
    for (int a=0;a<2;a++) for (int k=0;k<3;k++) v[34+a*3+k]=(float)visits[a][k];
    std::memcpy(v + 28, chg, sizeof chg); // v[27] は本物のAIの判定（Python 側で入れる）
    std::lock_guard<std::mutex> l(*mu);
    out->push_back(x);
    if (cf->keep) lines->push_back(line);
  }

  /** 長すぎる対局は、そのときの形勢で勝敗を決める */
  void cut() {
    if (!cf->maxPly || root.ply < cf->maxPly || root.stage != MOVE) return;
    float v = trace.empty() ? 0 : trace.back().second;
    root.win(v > .3f ? root.first : v < -.3f ? root.second() : 2, R_LIMIT);
    root.stage = OVER;
  }
  /** 次に読むべき局面を1つ用意する。終わったら false */
  bool prepRoot() {
    for (;;) {
      cut();
      if (yields && calm >= 10 && root.stage == MOVE) {
        root.win((trace.back().second > 0) == (root.first == WHITE) ? WHITE : BLACK, R_LIMIT);
        root.stage = OVER;
      }
      if (root.stage == OVER) return false;
      if (!seen && root.stage == MOVE && root.fixed()) {
        seen = true;
        if (cf->judge & 1) {
          park();
          return false;
        }
        if (cf->judge == 2) {
          auto p = std::make_unique<Spot>(root, uid);
          std::lock_guard<std::mutex> l(desk->m);
          desk->seen.push_back(std::move(p));
        }
      }
      nr = root.moves(rm);
      if (onlyAt) nr=trialMoves(root,rm,nr,onlyAt);
      nr=std::min(nr,MAXL);
      side = (root.turn == root.first) == (job.aFirst != 0) ? 0 : 1;
      const int strategy=job.policy[side]>=0 ? job.policy[side] : side==0 ? cf->strategy : 0;
      if (strategy>=5 && strategy<=7 && root.stage==MOVE && nr>1 && !root.fixed()) {
        int used=0;
        if (strategy==5 && root.mode==REV && root.chessAhead() && popc(root.kind[pK])==1) {
          u64 adjacent=T.king[lsb(root.kind[pK])];
          for (int i=0;i<nr;i++) {
            if (rm[i]!=PASS && (rm[i]>>6&7)==pK && (adjacent & bit(rm[i]&63))) rm[used++]=rm[i];
          }
        }
        int lim=root.ru->i(root.phase==1?LIMIT1:LIMIT2);
        bool avoid=strategy==7 && lim>0 && root.phasePly+1>=lim;
        if ((avoid || strategy==6) && root.mayChange(root.turn,root.phase)) {
          for (int i=0;i<nr;i++) {
            State t=root;
            t.apply(rm[i]);
            bool ok=avoid ? t.stage!=CHANGE : (t.stage==CHANGE || (t.stage==OVER && t.winner==root.turn));
            if (ok) rm[used++]=rm[i];
          }
        }
        if (used) nr=used;
      }
      if (strategy && root.stage==CHANGE && nr>1 && rm[0]==KEEP && root.phase<=2) {
        int k=++offers[side][root.phase-1];
        if (strategy>=8 && strategy<=10) {
          rm[0]=rm[observer::decide(root,rm,nr,strategy==8?2:strategy==9?3:5)];
          nr=1;
        } else if (strategy==1 || strategy==6) {
          // 変更先が複数なら、見送りだけを選択肢から外す。
          std::move(rm+1,rm+nr,rm);
          nr--;
        } else if ((strategy==2 && k==1) || (strategy==3 && root.phasePly<31) || strategy==4) {
          nr=1;
        }
      }
      bool pro = root.stage == MOVE && (cf->pro == 1 ? side == 1 : cf->pro == 2 && seen);
      if (nr == 1) play(rm[0]);
      else if (pro && randLeft > 0) randLeft--, play(rm[rng.n(nr)]);
      else if (pro) play(masterMove(root, trail, cf->effort));
      else break;
    }
    nodes.clear();
    edges.clear();
    newNode(root.turn);
    waitRoot = true;
    return true;
  }
#endif

  /** 根から1回読み進める。評価が要る葉に着いたら true */
  bool descend() {
    int a = pickRoot(seq[done]);
    if (a < 0) a = cons[0];
    leaf = root;
    path.assign(1, 0);
    u16 mv = rm[a];
    int* slot = &rch[a];
    for (;;) {
      if (*slot >= 0 && nodes[*slot].term) {
        Node& t = nodes[*slot];
        path.push_back(*slot);
        backup(t.raw);
        return false;
      }
      bool fresh = *slot < 0;
      leaf.apply(mv, fresh);
      if (fresh) {
        int id = newNode(leaf.turn); // nodes が動くので slot は先に使う
        *slot = id;
        path.push_back(id);
        if (leaf.stage == OVER) {
          nodes[id].term = 1;
          nodes[id].raw = leaf.winner == 2 ? 0.f : leaf.winner ? -1.f : 1.f;
          backup(nodes[id].raw);
          return false;
        }
#ifndef FRONTIER_SINGLE
        if ((cf->consult >> side & 1) && mv >= TO && mv != TO + GO && path.size() == 2 && leaf.fixed()) { // 囲碁はネットの形勢判断で足りる（KataGo は待ち時間が長い）
          nodes[id].term = 1;
          nodes[id].raw = masterView(leaf, cf->effort, desk->book);
          backup(nodes[id].raw);
          return false;
        }
#endif
        nl = leaf.moves(lm);
#ifndef FRONTIER_SINGLE
        if (onlyAt) nl=trialMoves(leaf,lm,nl,onlyAt);
#endif
        nl = std::min(nl, MAXL);
        if (winNow()) {
          nodes[id].term = 1;
          nodes[id].raw = leaf.turn ? -1.f : 1.f;
          backup(nodes[id].raw);
          return false;
        }
        if (nl > 1) return true;
        nodes[id].e0 = (int)edges.size();
        nodes[id].ne = 1;
        edges.push_back({1, -1, lm[0]});
      } else
        path.push_back(*slot);
      Node& nd = nodes[path.back()];
      int i = nd.ne == 1 ? 0 : select(nd);
      if (i == nd.nv) nd.nv++;
      mv = edges[nd.e0 + i].mv;
      slot = &edges[nd.e0 + i].ch;
    }
  }
  bool winNow() const {
    if (leaf.stage == MOVE) return leaf.mode == CHESS && mateNow(leaf, lm, nl);
    for (int i = 0; i < nl; i++)
      if (lm[i] == TO + CHESS) {
        State t = leaf;
        t.apply(lm[i]);
        if (t.winner == leaf.turn) return true;
      }
    return false;
  }

#ifndef FRONTIER_SINGLE
  void commit() {
    int mx;
    float vm = rootMix(&mx), val = 0;
    int a = finalMove();
    // 改善した手の確率
    float x[MAXMOVES], top = -1e9f, z = 0, ent = 0;
    for (int i = 0; i < nr; i++) top = std::max(top, x[i] = rl[i] + sigma(mx, rootQ(i, vm) - vm));
    for (int i = 0; i < nr; i++) z += x[i] = std::exp(x[i] - top);
    for (int i = 0; i < nr; i++) {
      x[i] /= z;
      val += x[i] * rootQ(i, vm); // 良い手を選んだときの形勢（試しに読んだ悪い手の影響を除く）
      if (x[i] > 1e-6f) ent -= x[i] * std::log(x[i]);
    }
    if (root.stage == MOVE) {
      sumLeg += std::log((double)nr);
      sumEff += ent;
      decisions++;
    }
    trace.push_back({root.ply, root.turn == root.first ? val : -val});
    if (root.stage == CHANGE && rm[a] >= TO && root.phase <= 2) {
      float keep = NAN;
      for (int i = 0; i < nr; i++)
        if (rm[i] == KEEP) keep = rootQ(i, vm);
      float c[3] = {root.turn == root.first ? 1.f : -1.f, keep, rootQ(a, vm)};
      std::memcpy(chg[root.phase - 1], c, sizeof c);
    }
    bool skip = calm >= 4 && rng.f() > .25f;
    calm = std::abs(val) > .95f ? calm + 1 : 0;
    if (root.stage == CHANGE && cf->what > 0)
      for (int i = 0; i < nr; i++)
        if (rm[i] >= TO && rng.f() < cf->what) {
          auto p = std::make_unique<Spot>(root, 0);
          p->s.apply(rm[i]);
          if (p->s.stage != MOVE || !p->s.fixed() || (p->s.mode == GO && rng.f() < .6f)) continue; // 囲碁は少なめで足りる
          std::lock_guard<std::mutex> l(desk->m);
          desk->what.push_back(std::move(p));
        }
    if (cf->record && !skip) {
      recs.emplace_back();
      Rec& r = recs.back();
      r.pl = root.turn;
      r.ply = root.ply;
      Sample& s = r.s;
      features(root, s.pl, s.gl);
      s.v = val;
      s.turnable = root.castle || (root.ru->i(CROWN) && root.chessAhead()) ? 0 : root.mode != CHESS && !root.chessAhead() ? 2 : 1;
      for (int i = 0; i < nr; i++)
        s.pol.push_back((u32)polIdx(rm[i], root.turn) << 16 | (u32)(x[i] * 65535 + .5f));
    }
    play(rm[a]);
  }

  /** 序盤をばらつかせる: ネットの手の確率から直接選ぶ */
  void randomMove() {
    randLeft--;
    float r = rng.f();
    int a = nr - 1;
    if (rng.f() < cf->wild) a = rng.n(nr);
    else
      for (int i = 0; i < nr; i++)
        if ((r -= rp[i]) < 0) {
          a = i;
          break;
        }
    play(rm[a]);
  }
#endif
};
