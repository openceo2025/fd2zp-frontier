// フロンティアのルール（自己対局用の高速版）。
// 標準ルールでは packages/engine と同じ結果になること。ai/tests/compare.mjs で突き合わせる。
// ルール案は Rules の数値で切り替える。新しい案は下の enum に足し、使う場所を1か所書く。
#pragma once
#include <algorithm>
#include <bit>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

typedef uint64_t u64;
typedef uint32_t u32;
typedef uint16_t u16;
typedef uint8_t u8;

enum { WHITE, BLACK };
enum { pK, pQ, pR, pB, pN, pP };
enum { CHESS, GO, REV };
enum { MOVE, CHANGE, OVER };
enum { R_NONE, R_KINGCAP, R_MATE, R_STALE, R_THREE, R_FIFTY, R_MATERIAL, R_GO, R_REV, R_LIMIT };

enum {
  KOMI,      // 囲碁のコミ（目）
  KOMI_TO,   // コミをもらう側 0=白 1=後手
  HOLD1,     // 第1フェーズで何手目から変更できるか（0=いつでも）
  HOLD2,     // 第2フェーズ
  LIMIT1,    // 第1フェーズは何手目までに必ず変更するか（0=なし）
  LIMIT2,    // 第2フェーズ。負ならその手まで任意、過ぎると権利消滅
  RIGHT1,    // 第1フェーズの変更権 0=後手 1=先手 2=両方
  RIGHT2,    // 第2フェーズの変更権 0=後手 1=先手 2=両方 3=第1フェーズで変えなかった側
  CHANGES,   // 変更できる回数（0なら普通の単体ゲーム）
  AGAIN,     // 変更後の最初の手番 0=相手 1=変更した側 2=最初の変更だけ変更側
  KINGP,     // 自色ポーンが何個でキング配置義務が生じるか
  NOCHECK,   // 1=相手の王に利いている間はチェスに変えられない
  CDRAW,     // チェスの引き分け 0=引き分け 1=駒が多い方の勝ち 2=後手の勝ち
  REVKOMI,   // リバーシで、コミをもらう側に足す石
  SAFE,      // 変えたとたんに終わる変更を 0=認める 1=認めない（次の人が動けて、いきなり王を取れないこと） 2以上=リバーシは両者がその数-1か所以上置けること
  ORDER,     // 変える順番 0=自由 1=チェス→囲碁→リバーシ→チェス 2=その逆 3=チェスからリバーシだけ不可 4=リバーシから囲碁だけ不可
             // 5=チェスからリバーシと、リバーシから囲碁が不可 6=囲碁とリバーシのあいだは、どちら向きも不可
  KPASS,     // 1=リバーシでは、キングを置けるあいだはパスできない
  FREE2,     // 1=2回目の変更は向きの決まりを受けない（残りのルールへ、どの向きからでも変えられる）
  KINGBACK,  // 1=チェスに変えるとき、裏返っていたキングは置いた人の色に戻る
  CROWN,     // 0=従来。1〜63=継承あり、各色の最低駒数。負=今の王で入れない時だけ、総数が絶対値以上なら継承
  SPARK,     // 0=従来。捕獲、リバーシでは絶対値以上の反転で、その手だけ解禁を早める。負なら2回目だけ
  HEIRS,     // 正のCROWNの最低数を、本来の王で入れるときは問わない
  RESPONSE,  // 早期解禁。0=取った手、1=相手に取られた直後の自分の手、2=両方
  LEGACY_INPUT, // 対局規則外。0=cycle-1、1=旧入力、2=cycle-2（枚数で無効な解禁条件も統一）
  NRULE = 24
};

struct Rules {
  float v[NRULE];
  Rules() {
    std::memset(v, 0, sizeof v);
    v[KOMI] = 7.5f;
    v[RIGHT2] = 1;
    v[CHANGES] = 2;
    v[KINGP] = 8;
  }
  int i(int k) const { return (int)v[k]; }
};

inline int lsb(u64 b) { return std::countr_zero(b); }
inline int msb(u64 b) { return 63 - std::countl_zero(b); }
inline int popc(u64 b) { return std::popcount(b); }
inline u64 bit(int s) { return 1ull << s; }
inline int pop(u64& b) {
  int s = lsb(b);
  b &= b - 1;
  return s;
}
constexpr u64 FA = 0x0101010101010101ull, FH = FA << 7;

// ------------------------------------------------------------ 表
struct Tables {
  u64 ray[8][64], knight[64], king[64], pawn[2][64];
  u64 line[2][64]; // 0=縦横 1=斜め
  u64 zc[2][64], zp[2][6][64], zturn, zcas[16], zep[65];
  Tables() {
    static const int df[8] = {0, 1, 1, 1, 0, -1, -1, -1}, dr[8] = {1, 1, 0, -1, -1, -1, 0, 1};
    std::memset(this, 0, sizeof *this);
    u64 x = 0x9E3779B97F4A7C15ull;
    auto rnd = [&x]() {
      x += 0x9E3779B97F4A7C15ull;
      u64 z = x;
      z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
      z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
      return z ^ (z >> 31);
    };
    for (int s = 0; s < 64; s++) {
      int f = s & 7, r = s >> 3;
      for (int d = 0; d < 8; d++) {
        for (int nf = f + df[d], nr = r + dr[d]; nf >= 0 && nf < 8 && nr >= 0 && nr < 8; nf += df[d], nr += dr[d])
          ray[d][s] |= bit(nr * 8 + nf);
        line[d & 1][s] |= ray[d][s];
        int nf = f + df[d], nr = r + dr[d];
        if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) king[s] |= bit(nr * 8 + nf);
      }
      static const int kf[8] = {1, 2, 2, 1, -1, -2, -2, -1}, kr[8] = {2, 1, -1, -2, -2, -1, 1, 2};
      for (int d = 0; d < 8; d++) {
        int nf = f + kf[d], nr = r + kr[d];
        if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) knight[s] |= bit(nr * 8 + nf);
      }
      for (int c = 0; c < 2; c++)
        for (int e = -1; e <= 1; e += 2) {
          int nf = f + e, nr = r + (c ? -1 : 1);
          if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) pawn[c][s] |= bit(nr * 8 + nf);
        }
      for (int c = 0; c < 2; c++) {
        zc[c][s] = rnd();
        for (int k = 0; k < 6; k++) zp[c][k][s] = rnd();
      }
      zep[s] = rnd();
    }
    zturn = rnd();
    for (int i = 0; i < 16; i++) zcas[i] = rnd();
  }
};
inline const Tables T;

// 方角: 0=上 1=右上 2=右 3=右下 4=下 5=左下 6=左 7=左上。上・右上・右・左上はマス番号が増える
inline u64 rayAtt(int d, int s, u64 occ) {
  u64 a = T.ray[d][s], b = a & occ;
  if (b) a ^= T.ray[d][(d <= 2 || d == 7) ? lsb(b) : msb(b)];
  return a;
}
inline u64 rookAtt(int s, u64 o) { return rayAtt(0, s, o) | rayAtt(2, s, o) | rayAtt(4, s, o) | rayAtt(6, s, o); }
inline u64 bishAtt(int s, u64 o) { return rayAtt(1, s, o) | rayAtt(3, s, o) | rayAtt(5, s, o) | rayAtt(7, s, o); }

inline bool attackedBy(const u64* occ, const u64* kind, int s, int by) {
  u64 t = occ[by];
  if (T.pawn[by ^ 1][s] & t & kind[pP]) return true;
  if (T.knight[s] & t & kind[pN]) return true;
  if (T.king[s] & t & kind[pK]) return true;
  u64 all = occ[0] | occ[1];
  u64 rq = t & (kind[pR] | kind[pQ]) & T.line[0][s];
  if (rq && (rookAtt(s, all) & rq)) return true;
  u64 bq = t & (kind[pB] | kind[pQ]) & T.line[1][s];
  return bq && (bishAtt(s, all) & bq);
}

// ------------------------------------------------------------ 囲碁とリバーシのビット演算
inline u64 nb4(u64 x) { return (x << 8) | (x >> 8) | ((x << 1) & ~FA) | ((x >> 1) & ~FH); }
inline u64 flood(u64 seed, u64 mask) {
  for (;;) {
    u64 n = seed | (nb4(seed) & mask);
    if (n == seed) return n;
    seed = n;
  }
}
inline u64 shiftDir(u64 x, int d) {
  switch (d) {
    case 0: return x << 8;
    case 1: return (x << 9) & ~FA;
    case 2: return (x << 1) & ~FA;
    case 3: return (x >> 7) & ~FA;
    case 4: return x >> 8;
    case 5: return (x >> 9) & ~FH;
    case 6: return (x >> 1) & ~FH;
    default: return (x << 7) & ~FH;
  }
}
inline u64 revMoves(u64 me, u64 op) {
  u64 empty = ~(me | op), out = 0;
  for (int d = 0; d < 8; d++) {
    u64 x = shiftDir(me, d) & op;
    for (int i = 0; i < 5; i++) x |= shiftDir(x, d) & op;
    out |= shiftDir(x, d) & empty;
  }
  return out;
}
inline u64 revFlips(int s, u64 me, u64 op) {
  u64 out = 0;
  for (int d = 0; d < 8; d++) {
    u64 x = shiftDir(bit(s), d) & op, l = 0;
    while (x) {
      l |= x;
      x = shiftDir(x, d);
      if (x & me) {
        out |= l;
        break;
      }
      x &= op;
    }
  }
  return out;
}

// ------------------------------------------------------------ 手の表し方（16ビット）
// チェス: 元 | 先<<6 | 昇格<<12（1=Q 2=R 3=B 4=N）
// 配置  : 0x8000 | 場所 | 駒種<<6
const u16 PASS = 0xC000, KEEP = 0xC001, TO = 0xC002; // TO + モード = そのルールに変える
inline u16 place(int at, int k) { return (u16)(0x8000 | at | (k << 6)); }
inline bool isPlace(u16 m) { return (m & 0xC000) == 0x8000; }

const int MAXMOVES = 600, HMAX = 400, MAXPLY = 400;

struct State {
  const Rules* ru;
  u64 occ[2], kind[6];
  u64 ghash; // 色だけの配置
  u64 bloom; // 囲碁で出た局面のふるい
  u64 kingOf[2]; // 白・黒それぞれが置いたキングのマス（裏返っても持ち主は変わらない。取られたら消える）
  float score; // 白から見た点差（囲碁・リバーシで終わったとき）
  u16 half, ply, phasePly, nh;
  u16 len[3]; // フェーズごとの手数
  u8 first, turn, stage, phase, mode, used, order[3];
  u8 res[2][6], kingPlaced;
  u8 native, castle, ep, passes, last, by; // by: 最後にルールを変えた側
  u8 reason, taken, priorTaken; // 直前の手と、その1手前の取り数。同じルール内に限る
  int8_t winner; // -1=未決着 0=白 1=黒 2=引き分け
  u64 hist[HMAX];

  State() {}
  State(const State& o) { *this = o; }
  State& operator=(const State& o) {
    std::memcpy((void*)this, (const void*)&o, offsetof(State, hist) + o.nh * sizeof(u64));
    return *this;
  }

  u64 all() const { return occ[0] | occ[1]; }
  int kindAt(int s) const {
    for (int k = 0; k < 6; k++)
      if (kind[k] >> s & 1) return k;
    return -1;
  }
  int second() const { return first ^ 1; }

  void put(int c, int k, int s) {
    occ[c] |= bit(s);
    kind[k] |= bit(s);
    ghash ^= T.zc[c][s];
  }
  void remove(u64 m) {
    for (int c = 0; c < 2; c++)
      for (u64 b = occ[c] & m; b;) ghash ^= T.zc[c][pop(b)];
    occ[0] &= ~m;
    occ[1] &= ~m;
    for (int k = 0; k < 6; k++) kind[k] &= ~m;
    kingOf[0] &= ~m;
    kingOf[1] &= ~m;
  }
  /** 裏返っていたキングを、置いた人の色に戻す（KINGBACK） */
  void kingsBack() {
    for (int w = 0; w < 2; w++)
      for (u64 b = kingOf[w] & occ[w ^ 1]; b;) {
        int s = pop(b);
        occ[w ^ 1] &= ~bit(s);
        occ[w] |= bit(s);
        ghash ^= T.zc[w ^ 1][s] ^ T.zc[w][s];
      }
  }

  void init(const Rules* r, int start) {
    std::memset((void*)this, 0, offsetof(State, hist));
    ru = r;
    ep = last = 64;
    winner = -1;
    phase = 1;
    mode = order[0] = (u8)start;
    used = (u8)(1 << start);
    first = turn = start == CHESS ? WHITE : BLACK;
    static const u8 full[6] = {1, 1, 2, 2, 2, 56};
    for (int c = 0; c < 2; c++) std::memcpy(res[c], full, 6);
    if (start == CHESS) {
      static const int back[8] = {pR, pN, pB, pQ, pK, pB, pN, pR};
      for (int f = 0; f < 8; f++) {
        put(WHITE, back[f], f);
        put(WHITE, pP, 8 + f);
        put(BLACK, pP, 48 + f);
        put(BLACK, back[f], 56 + f);
      }
      for (int c = 0; c < 2; c++) {
        std::memset(res[c], 0, 6);
        res[c][pP] = 48;
      }
      kingPlaced = 3;
      kingOf[WHITE] = bit(4);
      kingOf[BLACK] = bit(60);
      native = 1;
      castle = 15;
    } else if (start == REV) {
      put(WHITE, pP, 27);
      put(WHITE, pP, 36);
      put(BLACK, pP, 35);
      put(BLACK, pP, 28);
      res[0][pP] -= 2;
      res[1][pP] -= 2;
    }
    startPhase();
  }

  void startPhase() {
    nh = 0;
    bloom = 0;
    if (mode == GO) pushGo();
    if (mode == CHESS) hist[nh++] = phash(turn);
  }
  void pushGo() {
    if (nh < HMAX) hist[nh++] = ghash;
    bloom |= bit(ghash & 63);
  }
  bool seenGo(u64 h) const {
    if (!(bloom >> (h & 63) & 1)) return false;
    for (int i = nh - 1; i >= 0; i--)
      if (hist[i] == h) return true;
    return false;
  }

  // ---------------------------------------------------------- チェス
  u64 phash(int toMove) const {
    u64 h = T.zcas[castle] ^ (toMove ? T.zturn : 0);
    for (int k = 0; k < 6; k++)
      for (int c = 0; c < 2; c++)
        for (u64 b = kind[k] & occ[c]; b;) h ^= T.zp[c][k][pop(b)];
    if (ep < 64 && (T.pawn[toMove ^ 1][ep] & occ[toMove] & kind[pP])) h ^= T.zep[ep];
    return h;
  }
  int kingSq(int c) const {
    u64 k = occ[c] & kind[pK];
    return k ? lsb(k) : -1;
  }
  bool inCheck(int c) const {
    int k = kingSq(c);
    return k >= 0 && attackedBy(occ, kind, k, c ^ 1);
  }
  /** 指したあと自分の王が取られないか（相手の王を取る手は常に可） */
  bool safe(int c, int f, int t) const {
    u64 fb = bit(f), tb = bit(t), o2[2] = {occ[0], occ[1]}, k2[6];
    if (occ[c ^ 1] & kind[pK] & tb) return true;
    std::memcpy(k2, kind, sizeof k2);
    u64 cap = tb;
    if (ep == t && (kind[pP] & fb) && (f & 7) != (t & 7) && !((occ[0] | occ[1]) & tb)) cap |= bit((t & 7) | (f & 56));
    int pk = kindAt(f);
    o2[c ^ 1] &= ~cap;
    for (int k = 0; k < 6; k++) k2[k] &= ~(cap | fb);
    k2[pk] |= tb;
    o2[c] = (o2[c] & ~fb) | tb;
    if (pk == pK && (f - t == 2 || t - f == 2)) { // キャスリングはルークも動いたあとで判定する
      int rf = t > f ? f + 3 : f - 4, rt = t > f ? f + 1 : f - 1;
      o2[c] = (o2[c] & ~bit(rf)) | bit(rt);
      k2[pR] = (k2[pR] & ~bit(rf)) | bit(rt);
    }
    u64 kb = o2[c] & k2[pK];
    return !kb || !attackedBy(o2, k2, lsb(kb), c ^ 1);
  }
  int genChess(int c, u16* out, bool any = false) const {
    int n = 0, o = c ^ 1;
    u64 me = occ[c], op = occ[o], a = me | op;
    int ks = kingSq(c);
    bool chk = ks >= 0 && attackedBy(occ, kind, ks, o);
    u64 lines = ks >= 0 ? T.line[0][ks] | T.line[1][ks] : 0;
    auto add = [&](int f, int t, int pr) {
      bool quick = !chk && f != ks && !(lines >> f & 1) && t != ep;
      if (quick || safe(c, f, t)) {
        if (pr)
          for (int k = 1; k <= 4; k++) out[n++] = (u16)(f | t << 6 | k << 12);
        else
          out[n++] = (u16)(f | t << 6);
      }
    };
    for (int k = 0; k < 6; k++)
      for (u64 b = me & kind[k]; b;) {
        int f = pop(b);
        u64 to = 0;
        switch (k) {
          case pK: to = T.king[f]; break;
          case pQ: to = rookAtt(f, a) | bishAtt(f, a); break;
          case pR: to = rookAtt(f, a); break;
          case pB: to = bishAtt(f, a); break;
          case pN: to = T.knight[f]; break;
          default: {
            int d = c ? -8 : 8, t = f + d;
            if (t < 0 || t > 63) continue; // 最終段のポーンは動けない
            bool pr = (t >> 3) == (c ? 0 : 7);
            if (!(a >> t & 1)) {
              add(f, t, pr);
              if (native && (f >> 3) == (c ? 6 : 1) && !(a >> (t + d) & 1)) add(f, t + d, 0);
            }
            u64 cp = T.pawn[c][f] & op;
            if (native && ep < 64) cp |= T.pawn[c][f] & bit(ep) & ~a;
            while (cp) add(f, pop(cp), pr);
            if (any && n) return n;
            continue;
          }
        }
        to &= ~me;
        while (to) add(f, pop(to), 0);
        if (any && n) return n;
      }
    int home = c ? 56 : 0;
    if (native && ks == home + 4 && !chk) {
      u64 rook = me & kind[pR];
      if ((castle >> (c * 2) & 1) && (rook >> (home + 7) & 1) && !(a & (3ull << (home + 5))) &&
          !attackedBy(occ, kind, home + 5, o) && safe(c, ks, home + 6))
        out[n++] = (u16)(ks | (home + 6) << 6);
      if ((castle >> (c * 2 + 1) & 1) && (rook >> home & 1) && !(a & (7ull << (home + 1))) &&
          !attackedBy(occ, kind, home + 3, o) && safe(c, ks, home + 2))
        out[n++] = (u16)(ks | (home + 2) << 6);
    }
    return n;
  }
  bool noMaterial() const {
    u64 o = all() & ~kind[pK];
    if (!o) return true;
    if (popc(o) == 1 && (o & (kind[pB] | kind[pN]))) return true;
    const u64 dark = 0xAA55AA55AA55AA55ull;
    return !(o & ~kind[pB]) && (!(o & dark) || !(o & ~dark));
  }
  void win(int w, int why) {
    winner = (int8_t)w;
    reason = (u8)why;
  }
  void drawChess(int why) {
    int d = ru->i(CDRAW), w = 2;
    if (d == 1) {
      int a = popc(occ[0]), b = popc(occ[1]);
      w = a == b ? 2 : a > b ? WHITE : BLACK;
    } else if (d == 2)
      w = second();
    win(w, why);
  }
  /** c が次に指す側。full=false なら詰みの判定を省く（すでに続きがあると分かっている局面） */
  void endChess(int c, bool full, bool rep) {
    if (full) {
      u16 tmp[MAXMOVES];
      if (!genChess(c, tmp, true)) {
        if (inCheck(c)) win(c ^ 1, R_MATE);
        else drawChess(R_STALE);
        return;
      }
    }
    if (rep) {
      int n = 0;
      for (int i = nh - 1; i >= 0; i -= 2) n += hist[i] == hist[nh - 1];
      if (n >= 3) return drawChess(R_THREE);
    }
    if (half >= 100) return drawChess(R_FIFTY);
    if (noMaterial()) drawChess(R_MATERIAL);
  }
  void doChess(u16 m, bool full) {
    int f = m & 63, t = m >> 6 & 63, pr = m >> 12 & 7, c = turn, o = c ^ 1, k = kindAt(f);
    u64 tb = bit(t);
    bool kcap = occ[o] & kind[pK] & tb, cap = (occ[o] & tb) != 0;
    if (cap) remove(tb);
    else if (k == pP && t == ep && (f & 7) != (t & 7)) {
      remove(bit((t & 7) | (f & 56)));
      cap = true;
    }
    u64 own0 = kingOf[0] & bit(f), own1 = kingOf[1] & bit(f); // 動くキングの持ち主
    remove(bit(f));
    put(c, pr ? pr : k, t);
    if (own0) kingOf[0] |= tb;
    if (own1) kingOf[1] |= tb;
    if (k == pK) {
      if (f - t == 2 || t - f == 2) {
        int rf = t > f ? f + 3 : f - 4, rt = t > f ? f + 1 : f - 1;
        remove(bit(rf));
        put(c, pR, rt);
      }
      castle &= (u8) ~(3 << (c * 2));
    }
    for (int s : {f, t}) {
      if (s == 7) castle &= ~1;
      if (s == 0) castle &= ~2;
      if (s == 63) castle &= ~4;
      if (s == 56) castle &= ~8;
    }
    ep = k == pP && (f - t == 16 || t - f == 16) ? (u8)((f + t) / 2) : 64;
    half = k == pP || cap ? 0 : (u16)(half + 1);
    last = (u8)t;
    if (kcap) return win(c, R_KINGCAP);
    if (!half) nh = 0;
    hist[nh++] = phash(o);
    endChess(o, full, true);
  }

  // ---------------------------------------------------------- 囲碁とリバーシ
  /** これからチェスになる可能性があるか。なければ駒種は勝敗に関係しない */
  bool chessAhead() const {
    int left = ru->i(CHANGES) + 1 - phase;
    if (used & 1 || left <= 0 || expired() || (!mayChange(0,phase) && !mayChange(1,phase))) return false;
    int m = 3 - mode; // もう1つの未使用ルール
    return follows(mode, CHESS, phase) || (left > 1 && (mayChange(0,phase+1) || mayChange(1,phase+1)) &&
      !(used >> m & 1) && follows(mode, m, phase) && follows(m, CHESS, phase + 1));
  }
  /** フェーズ ph のルール a から b へ変えてよい向きか */
  bool follows(int a, int b, int ph) const {
    if (ph >= 2 && ru->i(FREE2)) return true;
    switch (ru->i(ORDER)) {
      case 0: return true;
      case 3: return a != CHESS || b != REV;
      case 4: return a != REV || b != GO;
      case 5: return (a != CHESS || b != REV) && (a != REV || b != GO);
      case 6: return a == CHESS || b == CHESS;
      default: return b == (a + ru->i(ORDER)) % 3;
    }
  }
  /** もうルールが変わることはないか（残りは普通のチェス・囲碁・リバーシ） */
  bool fixed() const {
    if (expired()) return true;
    if (!mayChange(0, phase) && !mayChange(1, phase)) return true;
    for (int m = 0; m < 3; m++)
      if (!(used >> m & 1) && follows(mode, m, phase)) return false;
    return true;
  }
  bool mustKing(int c) const {
    return mode != CHESS && chessAhead() && !(kingPlaced >> c & 1) && popc(occ[c] & kind[pP]) >= ru->i(KINGP);
  }
  int kinds(int c, int* out) const {
    int n = 0;
    if (mustKing(c)) {
      if (res[c][pK]) out[n++] = pK;
    } else if (!chessAhead()) {
      for (int k = pP; k >= 0 && !n; k--)
        if (res[c][k]) out[n++] = k;
    } else
      for (int k = 0; k < 6; k++)
        if (res[c][k]) out[n++] = k;
    return n;
  }
  u64 goLegal(int c) const {
    u64 me = occ[c], op = occ[c ^ 1], e = ~(me | op), ok = 0, capAt = 0;
    u64 cap[64];
    for (u64 r = op; r;) {
      u64 g = flood(r & -r, op), l = nb4(g) & e;
      r &= ~g;
      if (l && !(l & (l - 1))) {
        int s = lsb(l);
        if (!(capAt & l)) cap[s] = 0;
        capAt |= l;
        cap[s] |= g;
      }
    }
    for (u64 r = me; r;) {
      u64 g = flood(r & -r, me), l = nb4(g) & e;
      r &= ~g;
      if (l & (l - 1)) ok |= l;
    }
    ok |= capAt | (nb4(e) & e);
    for (u64 b = ok; b;) {
      int s = pop(b);
      u64 h = ghash ^ T.zc[c][s];
      if (capAt >> s & 1)
        for (u64 g = cap[s]; g;) h ^= T.zc[c ^ 1][pop(g)];
      if (seenGo(h)) ok &= ~bit(s);
    }
    return ok;
  }
  u64 legalPoints(int c) const { return mode == GO ? goLegal(c) : revMoves(occ[c], occ[c ^ 1]); }
  int genPlace(u16* out) const {
    int ks[6], nk = kinds(turn, ks), n = 0;
    u64 pts = nk ? legalPoints(turn) : 0;
    for (u64 b = pts; b;) {
      int s = pop(b);
      for (int i = 0; i < nk; i++) out[n++] = place(s, ks[i]);
    }
    if (mode == GO || !pts || (mustKing(turn) && !ru->i(KPASS))) out[n++] = PASS;
    return n;
  }
  void settle(int why, float w, float b) {
    score = w - b;
    win(w == b ? 2 : w > b ? WHITE : BLACK, why);
  }
  /** コミ（k目）をもらう側の分を、白の点数として返す */
  float forWhite(float k) const { return ru->i(KOMI_TO) && first == WHITE ? -k : k; }
  /** いま囲碁が終わったら何点ずつか（コミ込み） */
  void countGo(float* a) const {
    a[0] = popc(occ[0]) + forWhite(ru->v[KOMI]);
    a[1] = (float)popc(occ[1]);
    for (u64 r = ~all(); r;) {
      u64 g = flood(r & -r, ~all()), n = nb4(g);
      r &= ~g;
      bool w = n & occ[0], b = n & occ[1];
      if (w != b) a[b] += popc(g);
    }
  }
  void endGo() {
    float a[2];
    countGo(a);
    settle(R_GO, a[0], a[1]);
  }
  bool canPlace(int c) const {
    int ks[6];
    return kinds(c, ks) && revMoves(occ[c], occ[c ^ 1]);
  }
  void endRev() {
    if (passes < 2 && (canPlace(0) || canPlace(1))) return;
    settle(R_REV, popc(occ[0]) + forWhite(ru->v[REVKOMI]), (float)popc(occ[1]));
  }
  void doPlace(u16 m) {
    int c = turn, o = c ^ 1;
    if (m == PASS) {
      passes++;
      last = 64;
      if (mode == REV) endRev();
      else if (passes >= 2) endGo();
      return;
    }
    int s = m & 63, k = m >> 6 & 7;
    if (k != pP || res[c][k] > 1) res[c][k]--; // ポーンは無限に置ける（v1.2）。数はネットの入力に使うので、1で止めて残す
    if (k == pK) kingPlaced |= (u8)(1 << c), kingOf[c] |= bit(s);
    if (mode == GO) {
      put(c, k, s);
      u64 e = ~all(), cap = 0;
      for (u64 b = nb4(bit(s)) & occ[o]; b;) {
        u64 g = flood(b & -b, occ[o]);
        b &= ~g;
        if (!(nb4(g) & e)) cap |= g;
      }
      if (cap) remove(cap);
      pushGo();
    } else {
      u64 f = revFlips(s, occ[c], occ[o]);
      put(c, k, s);
      occ[o] &= ~f;
      occ[c] |= f;
      for (u64 b = f; b;) {
        int x = pop(b);
        ghash ^= T.zc[0][x] ^ T.zc[1][x];
      }
    }
    passes = 0;
    last = (u8)s;
    if (mode == REV) endRev();
  }

  // ---------------------------------------------------------- ルールチェンジ
  bool expired() const {
    int l = ru->i(LIMIT2);
    return phase == 2 && l < 0 && (phasePly > -l || (phasePly == -l && stage == MOVE));
  }
  bool mayChange(int c, int ph) const {
    if (ph > 2 || ph > ru->i(CHANGES)) return false;
    int r = ru->i(ph == 1 ? RIGHT1 : RIGHT2);
    if (r < 0) return false; // 比較実験で、温存した側の将来の権利を取り除く
    if (r == 3) return ph != phase || c != by;
    return r == 2 || (r == 1) == (c == first);
  }
  bool again() const { return ru->i(AGAIN) == 1 || (ru->i(AGAIN) == 2 && phase == 1); }
  /** 王の継承。今の王、次に自陣の奥、同じ段なら e,d,f,c,g,b,h,a。
   * 宣言した側を優先し、チェスが続けられる最初の組を採る。両者の色は変えない。
   * 使い方は必ず盤のコピー上か、移行が確定したあとに限る。 */
  bool crown(int c) {
    const int min = ru->i(CROWN);
    bool shortfall=popc(occ[0]) < min || popc(occ[1]) < min;
    if (shortfall && !ru->i(HEIRS)) return false;
    if (chessOk(c)) {
      for (int p = 0; p < 2; p++) kingOf[p] = occ[p] & kind[pK];
      return true;
    }
    if (shortfall || (min < 0 && popc(all()) < -min)) return false;
    int orderK[2][64], n[2] = {};
    for (int p = 0; p < 2; p++) {
      for (u64 b : {occ[p] & kind[pK], occ[p] & ~kind[pK]}) {
        while (b) {
          int base = (p ? msb(b) : lsb(b)) & 56;
          for (int f : {4,3,5,2,6,1,7,0})
            if (b & bit(base+f)) orderK[p][n[p]++] = base+f;
          b &= ~(255ull << base);
        }
      }
    }
    kind[pP] |= kind[pK];
    kind[pK] = 0;
    u64 before[6];
    std::memcpy(before,kind,sizeof before);
    for (int i = 0; i < n[c]; i++) {
      int a = orderK[c][i];
      for (int j = 0; j < n[c^1]; j++) {
        int b = orderK[c^1][j];
        if (T.king[a] & bit(b)) continue;
        u64 both = bit(a) | bit(b);
        kind[pK] = both;
        for (int k = 1; k < 6; k++) kind[k] = before[k] & ~both;
        if (!chessOk(c)) continue;
        kingOf[c] = bit(a);
        kingOf[c^1] = bit(b);
        kingPlaced = 3;
        return true;
      }
    }
    return false;
  }
  bool canEnter(int m, int c) const {
    if (used >> m & 1 || !follows(mode, m, phase)) return false;
    if (m == CHESS) {
      if (ru->i(CROWN)) {
        State t = *this;
        return t.crown(c);
      }
      if (ru->i(KINGBACK) && ((kingOf[0] & occ[1]) | (kingOf[1] & occ[0]))) {
        State t = *this; // 裏返っていたキングを戻した盤で確かめる
        t.kingsBack();
        return t.chessOk(c);
      }
      return chessOk(c);
    }
    int safe = ru->i(SAFE);
    if (!safe || m == GO) return true;
    int n = again() ? c : c ^ 1; // 次に指す側
    auto spots = [&](int p) { // 駒を使い切っていれば、どこにも置けない
      int left = 0;
      for (int k = 0; k < 6; k++) left += res[p][k];
      return left ? popc(revMoves(occ[p], occ[p ^ 1])) : 0;
    };
    return spots(n) >= std::max(1, safe - 1) && spots(n ^ 1) >= safe - 1;
  }
  /** いまの盤のまま、c がチェスに変えてよいか */
  bool chessOk(int c) const {
    if (popc(occ[0] & kind[pK]) != 1 || popc(occ[1] & kind[pK]) != 1) return false;
    if (ru->i(NOCHECK) && (inCheck(0) || inCheck(1))) return false;
    if (!ru->i(SAFE)) return true;
    int n = again() ? c : c ^ 1; // 次に指す側
    if (attackedBy(occ, kind, kingSq(n ^ 1), n)) return false;
    State t = *this;
    t.native = t.castle = 0;
    t.ep = 64;
    u16 tmp[MAXMOVES];
    return t.genChess(n, tmp, true) > 0 && !t.noMaterial();
  }
  int captureThreshold() const {
    int k = ru->i(SPARK);
    if (!k || (k < 0 && phase == 1)) return 0;
    return mode == REV ? std::abs(k) : 1;
  }
  bool captureWindow() const {
    const int k=captureThreshold(), r=ru->i(RESPONSE);
    return k && ((r!=1 && taken>=k) || (r!=0 && priorTaken>=k));
  }
  int options(int c) const {
    if (!mayChange(c, phase)) return 0;
    if (phasePly < ru->i(phase == 1 ? HOLD1 : HOLD2)) {
      if (!captureWindow()) return 0;
    }
    if (phase == 2 && ru->i(LIMIT2)<0 && phasePly > -ru->i(LIMIT2)) return 0;
    int o = 0;
    for (int m = 0; m < 3; m++)
      if (canEnter(m, c)) o |= 1 << m;
    return o;
  }
  void doChange(int m, bool full) {
    int c = turn;
    bool same = again();
    if (m == CHESS && ru->i(CROWN)) {
      crown(c);
      kingPlaced = 3;
      res[0][pK] = res[1][pK] = 0;
    }
    len[phase - 1] = phasePly;
    by = (u8)c;
    phase++;
    mode = (u8)m;
    order[phase - 1] = (u8)m;
    used |= (u8)(1 << m);
    phasePly = 0;
    native = castle = passes = taken = priorTaken = 0;
    half = 0;
    ep = 64;
    if (m == GO) { // 同じ盤面から、呼吸点のない石をいっせいに取り除く
      u64 e = ~all(), dead = 0;
      for (int k = 0; k < 2; k++)
        for (u64 r = occ[k]; r;) {
          u64 g = flood(r & -r, occ[k]);
          r &= ~g;
          if (!(nb4(g) & e)) dead |= g;
        }
      if (dead) remove(dead);
    }
    if (m == CHESS && !ru->i(CROWN) && ru->i(KINGBACK)) kingsBack();
    turn = (u8)(same ? c : c ^ 1);
    stage = MOVE;
    startPhase();
    if (m == CHESS) endChess(turn, full, false);
    if (winner >= 0) stage = OVER;
  }

  // ---------------------------------------------------------- 進行
  int moves(u16* out) const {
    if (stage == OVER) return 0;
    if (stage == CHANGE) {
      int n = 0, o = options(turn), lim = ru->i(phase == 1 ? LIMIT1 : LIMIT2);
      if (lim<=0 || phasePly < lim) out[n++] = KEEP;
      for (int m = 0; m < 3; m++)
        if (o >> m & 1) out[n++] = (u16)(TO + m);
      return n;
    }
    return mode == CHESS ? genChess(turn, out) : genPlace(out);
  }
  void apply(u16 m, bool full = true) {
    if (stage == CHANGE) {
      if (m == KEEP) {
        turn ^= 1;
        stage = MOVE;
      } else
        doChange(m - TO, full);
      return;
    }
    const u64 before=occ[turn^1];
    if (mode == CHESS) doChess(m, full);
    else doPlace(m);
    priorTaken=taken;
    taken=(u8)popc(before & ~occ[turn^1]);
    ply++;
    phasePly++;
    len[phase - 1] = phasePly;
    if (winner < 0 && ply >= MAXPLY) win(2, R_LIMIT);
    if (winner >= 0) stage = OVER;
    else if (options(turn)) stage = CHANGE;
    else turn ^= 1;
  }
};
