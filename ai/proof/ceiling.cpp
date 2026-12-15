// 指定した26手に駒種を割り当てる。囲碁の石の生死・リバーシの反転は駒種に依存しない。
// 黒に対する一手詰み、その前のチェスへの移行不可を数える。選ばれた例をWeb版で再検算する。
#include "../engine/rules.hpp"
#include <array>
#include <random>
namespace {
bool mate(const State& s){
  u16 list[MAXMOVES];
  int n=s.moves(list);
  for(int i=0;i<n;i++) {
    State t=s;
    t.apply(list[i]);
    if(t.reason==R_MATE && t.winner==WHITE)return true;
  }
  return false;
}
constexpr int N=13;
using Perm=std::array<int,N>;
void label(State& s,const int* at,const Perm& label) {
  for(int k=0;k<6;k++)s.kind[k]&=~s.occ[WHITE];
  for(int j=0;j<N;j++){
    s.kind[label[j]]|=bit(at[j]);
    if(label[j]==pK)s.kingOf[WHITE]=bit(at[j]);
  }
}
int rate(State& s,const u16* choices,int n,int best,int& cuts) {
  cuts=0;
  int safe=0;
  for(int i=0;i<n;i++){
    State t=s;
    t.apply(choices[i]);
    if(t.stage!=CHANGE)continue;
    cuts++;
    t.apply(TO+CHESS);
    if(t.stage!=MOVE || !mate(t)){
      safe++;
      if(safe>best)return safe;
    }
  }
  return safe;
}
}

extern "C" __declspec(dllexport)
int ceiling(const float* cfg,const u16* path,int len,int spent,u64 seed,int runs,int* out) {
  if(len<27 || len>53 || runs<1 || runs>2000000 || !seed)return -1;
  Rules trial;
  std::memcpy(trial.v,cfg,sizeof(trial.v));
  State initial;
  initial.init(&trial,GO);
  int at[N],j=0;
  for(int i=0;i<len;i++){
    if(initial.stage==MOVE && initial.turn==WHITE) {
      if(j>=N|| !isPlace(path[i]))return -2;
      at[j++]=path[i]&63;
    }
    initial.apply(path[i]);
  }
  if(j!=N || initial.mode!=REV || initial.phase!=2 || initial.turn!=BLACK ||
     initial.stage!=MOVE || popc(initial.occ[WHITE])!=13 || popc(initial.occ[BLACK])!=2)return -3;
  u16 choices[MAXMOVES];
  int n=initial.moves(choices);
  if(n!=(spent?5:25))return -4;
  // 先にポーンだけで応手のある割り当てを落とす。
  std::stable_sort(choices,choices+n,[](u16 a,u16 b){return (a>>6)>(b>>6);});
  Perm types={pK,pQ,pR,pR,pB,pB,pN,pN,pP,pP,pP,pP,pP};
  Perm best=types,example=types;
  std::mt19937_64 g(seed);
  int low=n+1,few=n+1,no=-1,trap=-1,most=0,tried=0;
  for(;tried<runs;tried++) {
    std::shuffle(types.begin(),types.end(),g);
    State s=initial;
    label(s,at,types);
    int cuts;
    int v=rate(s,choices,n,low,cuts);
    if(v>low)continue;
    if(v<low || cuts<few) {
      low=v;few=cuts;best=types;
    }
    if(!cuts && no<0)no=tried;
    if(!v && cuts>most) {
      trap=tried;most=cuts;example=types;
    }
    if(no>=0 && trap>=0 && most==n){tried++;break;}
  }
  out[0]=tried;out[1]=low;out[2]=few;out[3]=no;out[4]=trap;out[5]=most;
  std::copy(best.begin(),best.end(),out+6);
  std::copy(example.begin(),example.end(),out+6+N);
  return 0;
}
