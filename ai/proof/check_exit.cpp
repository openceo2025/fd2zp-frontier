// 実際の対局に現れたチェスの手番で、別の合法手と宣言を一緒に選べるか。
#include "../engine/rules.hpp"

extern "C" __declspec(dllexport)
int check_exit(const float* params,const u16* line,int n,int* out) {
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  if(rule.i(ORDER)!=1 || rule.i(RIGHT2)!=3 || rule.i(HOLD2)!=15 ||
     rule.i(AGAIN)!=0 || rule.i(LIMIT2)!=0 || rule.i(CHANGES)!=2)return -1;
  Rules urgent=rule;
  urgent.v[HOLD2]=0;
  State s;
  s.init(&rule,REV);
  u16 moves[MAXMOVES];
  // 0=現行の機会、1=初手の王手を解く、2=次の手番以降で王手を解く
  out[0]=out[1]=out[2]=0;
  int seen=0;
  for(int i=0;i<n;i++){
    if(s.stage==OVER)return -2;
    int count=s.moves(moves);
    if(std::find(moves,moves+count,line[i])==moves+count)return -3;
    if(s.stage==MOVE && s.mode==CHESS && s.phase==2 && s.mayChange(s.turn,2)){
      ++seen;
      bool checked=s.inCheck(s.turn);
      for(int j=0;j<count;j++){
        State t=s;
        t.apply(moves[j]);
        if(t.stage==CHANGE && (t.options(s.turn)&(1<<GO)))out[0]=1;
        if(!checked || t.stage==OVER)continue;
        State u=s;
        u.ru=&urgent;
        u.apply(moves[j]);
        if(u.stage==CHANGE && !u.inCheck(s.turn) && (u.options(s.turn)&(1<<GO)))
          out[s.phasePly==0?1:2]=1;
      }
    }
    s.apply(line[i]);
  }
  return s.stage==OVER?seen:-4;
}
