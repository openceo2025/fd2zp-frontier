// リバーシからチェスへの特定の一手に対する3手、5手以内の詰みを独立に検査する。
// 候補の切り捨てをしない。5手以内の詰みの否定を勝敗の否定とはみなさない。
#include "../engine/rules.hpp"

namespace {
struct Proof {
  int side;
  int nodes=0;

  bool mate(const State& s) const {
    return s.stage==OVER && s.winner==side && s.reason==R_MATE;
  }
  // 攻方の1手詰み、または全ての応手を含めた3手詰み。
  bool finish(const State& s,bool longer) {
    if (s.stage!=MOVE || s.mode!=CHESS || s.turn!=side) return false;
    u16 moves[MAXMOVES];
    int n=s.moves(moves);
    for(int i=0;i<n;i++) {
      ++nodes;
      State t=s;
      t.apply(moves[i]);
      if(mate(t))return true;
      if(!longer || t.stage==OVER)continue;
      if(t.stage==CHANGE) {
        u16 choices[4];
        if(t.moves(choices)==0 || choices[0]!=KEEP)continue;
        t.apply(KEEP);
      }
      // ここで王手をかけない手もすべて調べる。
      if(answer(t))return true;
    }
    return false;
  }
  bool answer(const State& s) {
    if (s.stage!=MOVE || s.mode!=CHESS || s.turn==side) return false;
    u16 replies[MAXMOVES];
    int n=s.moves(replies);
    for(int i=0;i<n;i++) {
      ++nodes;
      State t=s;
      t.apply(replies[i]);
      // 受け手のルール変更が可能なら、チェスでの詰みを防げる。
      if(!finish(t,false))return false;
    }
    return n>0;
  }
};
}

extern "C" __declspec(dllexport)
int continuing(const float* params,int start,const u16* line,int length,int* out) {
  if(start<1 || start>2 || length<2 || length>MAXPLY*2 || line[length-1]!=TO+CHESS) return -1;
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  if(rule.i(ORDER)!=1 || rule.i(AGAIN)!=0)return -2;
  State s;
  s.init(&rule,start);
  u16 moves[MAXMOVES];
  for(int j=0;j<length;j++){
    int n=s.moves(moves);
    if(std::find(moves,moves+n,line[j])==moves+n)return -3;
    s.apply(line[j]);
  }
  if(s.mode!=CHESS || s.stage!=MOVE)return -4;
  Proof proof{s.turn^1};
  int n=s.moves(moves);
  if(!n)return -5;
  int depth=3,first=-1;
  for(int i=0;i<n;i++) {
    State t=s;
    t.apply(moves[i]);
    if(proof.finish(t,false))continue;
    if(first<0)first=moves[i];
    if(proof.finish(t,true)) {
      depth=5;
    } else {
      first=moves[i];
      depth=0;
      break;
    }
  }
  out[0]=n;
  out[1]=first;
  out[2]=proof.nodes;
  return depth;
}
