// 2度目の宣言でチェスへ入るとき、読み切る前にわかる手がかり。
// 直前の着手までを合法手から再生する。ルールや評価関数は変えない。
#include "../engine/rules.hpp"

extern "C" __declspec(dllexport) int read_cues(const float* params, const u16* line, int length, int* out) {
  if (length<=0 || length>MAXPLY*2) return -1;
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  State s;
  s.init(&rule,GO);
  u16 moves[MAXMOVES];
  for (int i=0;i<length;++i) {
    int n=s.moves(moves);
    if (std::find(moves,moves+n,line[i])==moves+n) return -2;
    s.apply(line[i]);
  }
  if (s.stage!=CHANGE || s.mode!=REV || s.phase!=2) return -3;
  if (s.moves(moves)!=2 || moves[0]!=KEEP || moves[1]!=TO+CHESS) return -4;
  int actor=s.turn;
  s.apply(TO+CHESS);
  if (s.mode!=CHESS || s.stage!=MOVE || s.turn!=(actor^1)) return -5;
  out[0]=s.inCheck(s.turn);
  out[1]=s.moves(moves);
  out[2]=s.kingSq(0);
  out[3]=s.kingSq(1);
  if (out[1]<1 || out[2]<0 || out[3]<0) return -6;
  return 0;
}
