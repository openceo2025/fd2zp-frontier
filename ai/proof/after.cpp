// 「今は変えない」手も含め、指定の着手から数えて3手・5手以内に勝ちを強制できるか。
// 手番の行動は着手と、その直後に選べる変更。終局したらそこで止める。
#include "../engine/rules.hpp"

namespace {
struct Win {
  int side;
  long long visits=0;
  int reject=-1, rejectChange=-1;

  bool force(const State& s,int d,bool root=false) {
    if(s.stage==OVER)return s.winner==side;
    if(d==0 || s.stage!=MOVE)return false;
    bool attack=s.turn==side;
    u16 moves[MAXMOVES];
    int n=s.moves(moves);
    if(!n)return false;
    for(int i=0;i<n;i++) {
      State t=s;
      t.apply(moves[i]);
      ++visits;
      u16 turns[4];
      int k=t.stage==CHANGE?t.moves(turns):0;
      for(int j=std::max(1,k)-1;j>=0;--j) {
        State u=t;
        if(k)u.apply(turns[j]);
        bool ok=force(u,d-1);
        if(attack==ok) {
          if(root && !ok) {
            reject=moves[i];
            rejectChange=k?turns[j]:-1;
          }
          return ok;
        }
      }
    }
    return !attack;
  }
};
}

extern "C" __declspec(dllexport)
int after_play(const float* params,int start,const u16* line,int length,int pivot,int* out) {
  if(start<0 || start>2 || length<1 || length>MAXPLY*2 ||
    pivot<0 || length-pivot<1 || length-pivot>2 || line[pivot]>=KEEP) return -1;
  if(length-pivot==2 && line[pivot+1]<KEEP)return -2;
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  State s;
  s.init(&rule,start);
  u16 moves[MAXMOVES];
  int side=-1;
  for(int j=0;j<length;j++) {
    int n=s.moves(moves);
    if(j==pivot)side=s.turn;
    if(std::find(moves,moves+n,line[j])==moves+n)return -3;
    s.apply(line[j]);
  }
  if(s.stage==CHANGE || side<0)return -4;
  Win w{side};
  int depth=0;
  if(s.stage==OVER)depth=s.winner==side;
  else if(w.force(s,2))depth=3;
  else if(w.force(s,4,true))depth=5;
  out[0]=w.reject;
  out[1]=w.rejectChange;
  out[2]=(int)std::min(w.visits,2147483647LL);
  return depth;
}
