// E3の詰みが生まれた手番の一手前。既存の詰みもあったかを同時に数える。
#include "material.cpp"

namespace {
enum Column { DEFENSE, NEW_WIN, OLD_WIN, OUTCOME, NCOL };
int checkReply(const State& s,int* row,Rules& loose){
  row[NEW_WIN]=row[OLD_WIN]=MISS;
  row[OUTCOME]=s.stage==OVER ? (s.winner==2?2:s.winner==s.turn?1:-1) : 0;
  if(s.stage==OVER)return 0;
  if(s.stage!=MOVE || s.phase!=2 || !s.mayChange(s.turn,2))return -1;
  u16 ms[MAXMOVES];
  const int n=s.moves(ms);
  for(int i=0;i<n;i++){
    State q=s;
    q.ru=&loose;
    q.apply(ms[i]);
    if(q.stage!=CHANGE)continue;
    q.ru=s.ru;
    const bool old=q.options(s.turn)&(1<<CHESS);
    const bool extra=q.phasePly>=3 && popc(q.occ[s.turn])<=popc(q.occ[s.turn^1]);
    if(!old && (!extra || row[NEW_WIN]!=MISS))continue;
    q.ru=&loose;
    q.apply(TO+CHESS);
    if(twoMore(q,s.turn)<0)continue;
    if(old){
      row[OLD_WIN]=row[NEW_WIN]=ms[i];
      break;
    }
    row[NEW_WIN]=ms[i];
  }
  return 0;
}
}
MAPI int backstep(const float* ru,const u16* prefix,int n,int* out,int cells) {
  Rules r;
  std::memcpy(r.v,ru,sizeof(r.v));
  State s;
  s.init(&r,GO);
  u16 ms[MAXMOVES];
  for(int j=0;j<n;j++){
    const int k=s.moves(ms);
    if(std::find(ms,ms+k,prefix[j])==ms+k)return -1;
    s.apply(prefix[j]);
  }
  if(s.mode!=REV || s.stage!=MOVE || s.phase!=2 || s.mayChange(s.turn,2))return -2;
  const int len=s.moves(ms);
  if(len*NCOL>cells)return -3;
  Rules loose=r;
  loose.v[CROWN]=1;
  loose.v[HOLD2]=0;
  for(int k=0;k<len;k++){
    State q=s;
    q.apply(ms[k]);
    int* row=out+k*NCOL;
    row[DEFENSE]=ms[k];
    if(checkReply(q,row,loose)<0)return -4;
    if(q.stage==OVER && q.turn!=s.turn)return -5;
  }
  return len;
}
