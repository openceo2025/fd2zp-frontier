// リバーシの着手から全ての変更付き3手詰みを列挙。証明の末端までの候補数を返す。
// 既存の force.cpp とは別に各応手、各最終手、王手かどうかを記録する。
#include "../engine/rules.hpp"

namespace {
constexpr int WIDTH=5;
constexpr int COLS=4+4*WIDTH;
bool contains(const State& s, u16 m) {
  u16 a[MAXMOVES];
  int n=s.moves(a);
  for(int j=0;j<n;j++)if(a[j]==m)return true;
  return false;
}
}
extern "C" __declspec(dllexport)
int glance_width() {return COLS;}
extern "C" __declspec(dllexport)
int glance(const float* params,int start,const u16* line,int len,int* out,int size) {
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  State s;
  s.init(&rule,start);
  for(int i=0;i<len;i++) {
    if(s.stage==OVER||!contains(s,line[i]))return -1;
    s.apply(line[i]);
  }
  if(s.mode!=REV||s.stage!=MOVE||s.ply>MAXPLY-4)return -2;
  int count=0;
  u16 a[MAXMOVES],b[MAXMOVES],c[MAXMOVES];
  const int actor=s.turn;
  int n=s.moves(a);
  for(int i=0;i<n;i++) {
    State after=s; after.apply(a[i]);
    if(after.stage!=CHANGE||!contains(after,TO+CHESS))continue;
    after.apply(TO+CHESS);
    if(after.mode!=CHESS||after.stage!=MOVE||after.turn==actor)return -3;
    int nr=after.moves(b);
    if(!nr)return -4;
    if((count+1)*COLS>size)return -5;
    int* row=out+count++*COLS;
    row[0]=a[i]; row[1]=after.inCheck(after.turn); row[2]=nr; row[3]=1;
    for(int j=0;j<nr;j++) {
      State reply=after; reply.apply(b[j]);
      // 反対側が別の種目へ変えられる、またはここで終わるなら3手詰みにはならない。
      if(reply.stage!=MOVE) {row[3]=0;break;}
      if(reply.turn!=actor||reply.mode!=CHESS)return -6;
      int m=reply.moves(c), checks=0,mates=0;
      for(int k=0;k<m;k++) {
        State end=reply;end.apply(c[k]);
        bool check=end.inCheck(actor^1);
        checks+=check;
        if(end.reason==R_MATE && end.winner==actor) {
          if(!check)return -7;
          mates++;
          if(nr>WIDTH)break; // 読み切れても幅を超える。件数の照合には含める。
        }
      }
      if(!mates){row[3]=0;break;}
      if(nr<=WIDTH) {
        int* branch=row+4+4*j;
        branch[0]=b[j];branch[1]=m;branch[2]=checks;branch[3]=mates;
      }
    }
  }
  return count;
}
