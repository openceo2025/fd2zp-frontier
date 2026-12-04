// 局面を、ほかのAIに渡すための文字にする
#pragma once
#include "rules.hpp"
#include <string>

inline std::string sq(int s) { return {(char)('a' + (s & 7)), (char)('1' + (s >> 3))}; }

inline std::string fen(const State& s) {
  std::string f;
  for (int r = 7; r >= 0; r--) {
    int e = 0;
    for (int c = 0; c < 8; c++) {
      int q = r * 8 + c, k = s.kindAt(q);
      if (k < 0) {
        e++;
        continue;
      }
      if (e) f += (char)('0' + e), e = 0;
      bool w = s.occ[0] >> q & 1;
      char ch = k == pP && r == (w ? 7 : 0) ? 'I' : "KQRBNP"[k]; // 最終段のポーンは「動かない駒」
      f += w ? ch : (char)(ch + 32);
    }
    if (e) f += (char)('0' + e);
    if (r) f += '/';
  }
  f += s.turn ? " b " : " w ";
  if (s.native && s.castle)
    for (int i = 0; i < 4; i++) {
      if (s.castle >> i & 1) f += "KQkq"[i];
    }
  else
    f += '-';
  f += ' ' + (s.native && s.ep < 64 ? sq(s.ep) : std::string("-")) + ' ' + std::to_string(s.half) + " 1";
  return f;
}

/** 同じ形のくり返しやコウを正しく判断してもらうための、ここまでの手順 */
struct Trail {
  std::string from, mv;
  void set(const State& s) {
    mv.clear();
    from.clear();
    if (s.mode == CHESS) from = fen(s);
    if (s.mode == GO) {
      for (u64 b = s.all(); b;) {
        int q = pop(b);
        from += (from.empty() ? "" : ",") + std::string(s.occ[0] >> q & 1 ? "[\"W\",\"" : "[\"B\",\"") + (char)('A' + (q & 7)) + (char)('1' + (q >> 3)) + "\"]";
      }
      from = "\"initialStones\":[" + from + "],\"initialPlayer\":\"" + (s.turn ? "B" : "W") + "\"";
    }
  }
  /** s は手 m を指したあとの局面、c は指した側 */
  void push(const State& s, u16 m, int c) {
    if (s.mode == REV || s.stage == CHANGE) return;
    if (m >= TO || (s.mode == CHESS && !s.half)) return set(s);
    if (m == KEEP) return;
    if (s.mode == CHESS) {
      mv += ' ' + sq(m & 63) + sq(m >> 6 & 63);
      if (m >> 12) mv += " qrbn"[m >> 12 & 7];
    } else {
      mv += (mv.empty() ? "" : ",") + std::string(c ? "[\"B\",\"" : "[\"W\",\"");
      if (m == PASS) mv += "pass";
      else mv += (char)('A' + (m & 7)), mv += (char)('1' + (m >> 3 & 7));
      mv += "\"]";
    }
  }
};
