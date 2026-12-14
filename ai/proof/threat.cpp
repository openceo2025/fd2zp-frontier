// 変更直前を含まない確定した局面から、指定の側の3手以内の勝ちを調べる。
#include "after.cpp"

extern "C" __declspec(dllexport) int reply_loses(const float* params,int start,const u16* line,int length,int actor) {
  if (length<2 || length>MAXPLY*2 || start<1 || start>2 || actor<0 || actor>1)return -1;
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  State s;
  s.init(&rule,start);
  u16 moves[MAXMOVES];
  for(int i=0;i<length;i++){
    int n=s.moves(moves);
    if(std::find(moves,moves+n,line[i])==moves+n)return -2;
    s.apply(line[i]);
  }
  if(s.stage==CHANGE || (s.stage==MOVE && s.turn!=actor))return -3;
  Win probe{actor};
  return probe.force(s,3);
}
