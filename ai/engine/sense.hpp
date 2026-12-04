// チェスの駒の取り合いの読み（ネットへの入力の一部）と、手本づくりに使う局面の用意
#pragma once
#include "search.hpp"

namespace sense {

const int WIN = 30000;

// ------------------------------------------------------------ チェス
inline int chessEval(const State& s, int c) {
  static const int val[6] = {0, 950, 500, 330, 320, 100};
  static const int adv[8] = {0, 0, 5, 12, 28, 70, 170, 0};
  u64 a = s.all();
  int sc = 0;
  for (int k = 0; k < 2; k++) {
    int t = 0, kq = s.kingSq(k ^ 1);
    u64 me = s.occ[k], zone = kq >= 0 ? T.king[kq] | bit(kq) : 0;
    for (int p = 1; p < 5; p++)
      for (u64 b = me & s.kind[p]; b;) {
        int q = pop(b);
        u64 at = p == pN ? T.knight[q] : 0;
        if (p == pR || p == pQ) at |= rookAtt(q, a);
        if (p == pB || p == pQ) at |= bishAtt(q, a);
        t += val[p] + 4 * popc(at & ~me) + 14 * popc(at & zone);
      }
    for (u64 b = me & s.kind[pP]; b;) {
      int q = pop(b), r = k ? 7 - (q >> 3) : q >> 3;
      if (r == 7) {
        t += 15;
        continue;
      }
      t += val[pP] + (a >> (k ? q - 8 : q + 8) & 1 ? adv[r] / 2 : adv[r]) + 10 * popc(T.pawn[k][q] & zone);
    }
    sc += k == c ? t : -t;
  }
  return sc + 12;
}

struct Chess {
  int order(const State& s, u16 m) const {
    static const int v[7] = {20, 9, 5, 3, 3, 1, 0};
    int t = m >> 6 & 63, cap = s.all() >> t & 1 ? s.kindAt(t) : 6, pr = m >> 12 & 7;
    return (cap < 6 ? v[cap] * 16 - v[s.kindAt(m & 63)] + 20 : 0) + (pr == 1 ? 140 : 0);
  }
  int sortMoves(const State& s, u16* mv, int n, int* sc) const {
    for (int i = 0; i < n; i++) sc[i] = order(s, mv[i]);
    return n;
  }
  static void pick(u16* mv, int* sc, int i, int n) {
    int b = i;
    for (int j = i + 1; j < n; j++)
      if (sc[j] > sc[b]) b = j;
    std::swap(mv[i], mv[b]);
    std::swap(sc[i], sc[b]);
  }
  /** 取り合いの読み専用の軽い1手（反復などは調べない） */
  static void take(State& t, u16 m) {
    int f = m & 63, to = m >> 6 & 63, pr = m >> 12 & 7, c = t.turn, o = c ^ 1, k = t.kindAt(f);
    u64 fb = bit(f), tb = bit(to), cap = tb;
    if (k == pP && to == t.ep && (f & 7) != (to & 7) && !(t.occ[o] & tb)) cap |= bit((to & 7) | (f & 56));
    t.occ[o] &= ~cap;
    for (int i = 0; i < 6; i++) t.kind[i] &= ~(cap | fb);
    t.kind[pr ? pr : k] |= tb;
    t.occ[c] = (t.occ[c] & ~fb) | tb;
    t.ep = 64;
    t.turn ^= 1;
  }
  int quiet(const State& s, int a, int b, int d) {
    int st = chessEval(s, s.turn);
    if (st >= b || !d) return st;
    a = std::max(a, st);
    u16 mv[MAXMOVES];
    int sc[MAXMOVES], n = s.genChess(s.turn, mv);
    u64 ok = s.occ[s.turn ^ 1] & s.kind[pK];
    sortMoves(s, mv, n, sc);
    for (int i = 0; i < n; i++)
      if (ok >> (mv[i] >> 6 & 63) & 1) return WIN;
    static const int gain[7] = {0, 950, 500, 330, 320, 100, 850};
    for (int i = 0; i < n; i++) {
      pick(mv, sc, i, n);
      if (!sc[i]) break;
      int to = mv[i] >> 6 & 63, cap = s.all() >> to & 1 ? s.kindAt(to) : 6;
      if (st + gain[cap] + 150 < a) continue; // 取っても足りない
      State t = s;
      take(t, mv[i]);
      int v = -quiet(t, -b, -a, d - 1);
      if (v >= b) return v;
      a = std::max(a, v);
    }
    return a;
  }
};

// ------------------------------------------------------------ 手本づくりに使う局面
/** 目標のルールで、もうルールが変わらない局面を作る。half は前のルールをでたらめに進めた変な局面 */
inline bool setup(State& s, Rules& ru, int mode, Rng& g) {
  ru = Rules();
  ru.v[KOMI] = 3.5f + g.n(10);
  bool pure = g.f() < .4f;
  if (pure) {
    ru.v[CHANGES] = 0;
    s.init(&ru, mode);
    int k = g.n(mode == GO ? 6 : 10);
    for (int i = 0; i < k && s.stage != OVER; i++) {
      u16 mv[MAXMOVES];
      int n = s.moves(mv);
      s.apply(mv[g.n(mode == GO && n > 1 ? n - 1 : n)]);
    }
    return s.stage == MOVE;
  }
  for (int tries = 0; tries < 50; tries++) {
    int a = g.n(3), b = g.n(3);
    ru.v[CHANGES] = (float)(1 + g.n(2));
    if (a == mode || (ru.i(CHANGES) == 2 && (b == mode || b == a))) continue;
    s.init(&ru, a);
    int t1 = 4 + g.n(44), t2 = 2 + g.n(30);
    for (int i = 0; i < 160 && s.stage != OVER; i++) {
      u16 mv[MAXMOVES];
      int n = s.moves(mv), want = s.phase < ru.i(CHANGES) ? b : mode;
      u16 m = mv[g.n(n)];
      if (s.stage == CHANGE) {
        bool go = s.phasePly >= (s.phase == 1 ? t1 : t2) && s.canEnter(want, s.turn);
        m = go ? (u16)(TO + want) : KEEP;
      } else if (n > 1 && m == PASS)
        m = mv[0];
      s.apply(m);
      if (s.stage == MOVE && s.mode == mode && s.phase == ru.i(CHANGES) + 1) return true;
    }
  }
  return false;
}

} // namespace sense

/** 今チェスなら、その形勢。これからチェスに変えられるなら「今チェスになったら」の形勢 */
void chessSense(const State& s, float* o) {
  if (s.mode != CHESS && (!s.chessAhead() || popc(s.occ[0] & s.kind[pK]) != 1 || popc(s.occ[1] & s.kind[pK]) != 1)) return;
  State t = s;
  t.nh = 0;
  if (s.mode != CHESS) t.native = t.castle = 0, t.ep = 64, t.half = 0;
  sense::Chess c;
  bool mine = s.mode == CHESS && s.stage == MOVE, his = s.mode == CHESS && s.stage == CHANGE;
  for (int k = 0; k < 2; k++) {
    if ((k && mine) || (!k && his)) continue; // チェス中は、次に指す側だけでよい
    t.turn = (u8)(s.turn ^ k);
    int v = c.quiet(t, -sense::WIN, sense::WIN, 5);
    o[k] = std::tanh((k ? -v : v) / 400.f);
  }
  o[2] = 1;
}
