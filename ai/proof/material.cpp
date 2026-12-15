// β1で最初に切らなかった側の同じ手番から、3手以内に強制できる勝ちを数える。
// 先に宣言済みの相手が再宣言できることはない。3手目の変更自体で即勝ちはできない。
#include "../engine/rules.hpp"

namespace {
enum { IDX, PLY, STEP, WHO, LESS, EQUAL, MORE, OLD, STAY, ALL, NREPLY, TOTAL };
constexpr int MISS=-1;

bool mateInOne(const State& v,int side) {
  u16 finish[MAXMOVES];
  int m=v.moves(finish);
  for(int i=0;i<m;i++){
    State end=v;
    end.apply(finish[i]);
    if(end.stage==OVER && end.winner==side)return true;
  }
  return false;
}

int twoMore(const State& after,int side){
  if(after.stage==OVER)return after.winner==side?0:MISS;
  if(after.stage!=MOVE || after.turn==side)return MISS;
  u16 ms[MAXMOVES];
  int n=after.moves(ms);
  if(!n)return MISS;
  for(int j=0;j<n;j++){
    State next=after;
    next.apply(ms[j]);
    if(next.stage==OVER) {
      if(next.winner!=side) return MISS;
    } else if(next.stage!=MOVE || next.turn!=side || !mateInOne(next,side)) return MISS;
  }
  return n;
}
}

#define MAPI extern "C" __declspec(dllexport)
MAPI int rescue_width(){return TOTAL;}
MAPI int rescue_three(const float* ru,int start,const u16* line,int len,int* out,int cap) {
  Rules base;
  std::memcpy(base.v,ru,sizeof(base.v));
  Rules loose=base;
  loose.v[CROWN]=1;
  loose.v[HOLD2]=0;
  State s;
  s.init(&base,start);
  int count=0;
  for(int i=0;i<len;i++){
    u16 ms[MAXMOVES];
    const int n=s.moves(ms);
    if(std::find(ms,ms+n,line[i])==ms+n)return -1;
    if(s.stage==MOVE && s.phase==2 && s.mayChange(s.turn,2)){
      const int us=s.turn;
      if(s.mayChange(us^1,2) || count>=cap || s.ply>MAXPLY-3)return -2;
      int* row=out+count++*TOTAL;
      row[IDX]=i;
      row[PLY]=s.ply+1;
      row[STEP]=s.phasePly+1;
      row[WHO]=s.turn;
      std::fill(row+LESS,row+TOTAL,MISS);
      row[ALL]=0;
      for(int k=0;k<n;k++) {
        State q=s;
        q.ru=&loose;
        q.apply(ms[k]);
        if(q.stage!=CHANGE)continue;
        const int m=(s.mode+1)%3;
        if(q.options(us)!=(1<<m))return -3;
        const int gap=popc(q.occ[us])-popc(q.occ[us^1]);
        const int col=gap<0?LESS:gap>0?MORE:EQUAL;
        // 通常のβ1でも使えるかは、元の条件で宣言の直前から別に調べる。
        q.ru=&base;
        const bool normal=q.options(us)&(1<<m);
        q.ru=&loose;
        q.apply(TO+m);
        if(q.stage!=MOVE || q.phase!=3)return -4;
        const int replies=twoMore(q,us);
        if(replies<0)continue;
        if(row[NREPLY]<0)row[NREPLY]=replies;
        if(normal)row[OLD]=ms[k];
        if(row[col]<0)row[col]=ms[k];
        row[ALL]++;
      }
      // 即切り以外に、普通に指して3手以内に勝てないか。詰み、パス終局等を含める。
      if(row[ALL])for(int k=0;k<n;k++){
        State q=s;
        q.apply(ms[k]);
        if(q.stage==CHANGE)q.apply(KEEP);
        if(twoMore(q,us)>=0){row[STAY]=ms[k];break;}
      }
    }
    s.apply(line[i]);
  }
  return s.stage==OVER?count:-5;
}
