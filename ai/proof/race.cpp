// リバーシ開始。解禁直前の一手→最速解禁→その次。宣言できる側だけを読む。
// 手を指して直ちに終わったら、宣言の機会とは数えない。
#include "../engine/rules.hpp"

namespace {
enum Col { U, UEND, COUNT, ENDS, ENOUGH, OFFER, USE, SHUT, ANSWER, PREVENT, SITE, COLS };

int first(const State& s) {
  u16 moves[MAXMOVES];
  const int n=s.moves(moves);
  for(int j=0;j<n;j++) {
    State r=s;
    r.apply(moves[j]);
    if(r.stage==CHANGE)return moves[j];
  }
  return -1;
}

bool includes(const State& s,u16 code) {
  u16 moves[MAXMOVES];
  const int n=s.moves(moves);
  return std::find(moves,moves+n,code)!=moves+n;
}

void examine(const State& t,int k,int* v) {
  v[USE]=v[SHUT]=-1;
  if(t.stage==OVER) {v[UEND]=1+t.winner;return;}
  u16 moves[MAXMOVES];
  v[COUNT]=t.moves(moves);
  for(int i=0;i<v[COUNT];i++) {
    State p=t;
    p.apply(moves[i]);
    if(p.stage==OVER) {++v[ENDS];continue;}
    if(popc(p.occ[0])>=k && popc(p.occ[1])>=k)++v[ENOUGH];
    if(p.stage==CHANGE) {
      ++v[OFFER];
      if(v[USE]<0)v[USE]=moves[i];
    }
  }
  if(v[ENDS] || v[OFFER])return;
  v[PREVENT]=1;
  for(int i=0;i<v[COUNT];i++) {
    State p=t;
    p.apply(moves[i]);
    if(first(p)<0) {
      v[SHUT]=moves[i];
      return;
    }
  }
  v[ANSWER]=1;
}
}

extern "C" __declspec(dllexport) int race_width(){return COLS;}
extern "C" __declspec(dllexport) int race(const float* rule,const u16* line,int length,int m,
                                           int* out,int size,u64* board) {
  Rules ru;
  std::memcpy(ru.v,rule,sizeof ru.v);
  const int k=ru.i(CROWN);
  if(k<1 || ru.i(HEIRS) || ru.i(SPARK) || ru.i(LIMIT1) || ru.i(ORDER)!=1 ||
      !ru.i(KPASS) || ru.i(RIGHT1)!=2 || ru.i(CHANGES)!=2 || ru.i(AGAIN) ||
      m!=std::max(1,std::max(2*k-4,ru.i(HOLD1))))return -1;
  State s;
  s.init(&ru,REV);
  for(int j=0;j<m-2;j++) {
    if(s.stage==OVER)return 0;
    if(s.stage!=MOVE || j>=length || !includes(s,line[j]))return -2;
    s.apply(line[j]);
  }
  if(s.stage==OVER)return 0;
  if(s.stage!=MOVE)return -3;
  std::memcpy(board,s.occ,sizeof s.occ);
  std::memcpy(board+2,s.kind,sizeof s.kind);
  u16 prior[MAXMOVES];
  int n=1;
  if(m==1)prior[0]=0;
  else n=s.moves(prior);
  if(n<=0 || n*COLS>size)return -4;
  std::memset(out,0,n*COLS*sizeof(int));
  for(int i=0;i<n;i++) {
    int* v=out+i*COLS;
    State t=s;
    v[U]=prior[i];
    v[SITE]=prior[i]==PASS ? 64:prior[i]&63;
    if(m>1)t.apply(prior[i]);
    if(t.stage==CHANGE)return -5;
    examine(t,k,v);
  }
  return n;
}
