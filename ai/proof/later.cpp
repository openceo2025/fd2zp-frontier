// G→R の入口。全応手を考慮し、指定手数までに変更の機会を確保できるか。
// 目標ごとに方策を変えられる。個々の手で条件を結合し、ミニマックスの外で結合しない。
#include "../engine/rules.hpp"
#include <vector>
#include <array>

namespace {
constexpr int LEGAL=1, SAFE=2, SAVE=4, ALL=7, WHOLE=130;
struct Bound { int lower, upper; };
struct Layer {
  State after;
  u16 moves[MAXMOVES],later[MAXMOVES];
  int key[MAXMOVES];
};
struct Trial {
  int owner,left,depth;
  long long defences=0;
  bool valid=true;
  std::vector<Layer> layer;
  Trial():layer(WHOLE) {}
  Bound finish(const State& s){
    if(s.reason==R_LIMIT)return {0,ALL};
    if(s.reason!=R_REV)valid=false;
    int b=(s.winner==owner || s.winner==2)?SAVE:0;
    return {b,b};
  }
  Bound now(const State& v,int need) {
    if(v.stage==OVER)return finish(v);
    if(v.stage!=CHANGE)return {0,0};
    if(v.turn!=owner || v.mode!=REV)valid=false;
    if(!(need&(SAFE|SAVE)))return {LEGAL,LEGAL};
    State s=v;
    s.apply(TO+CHESS);
    if(s.stage!=MOVE || s.turn==owner || s.mode!=CHESS){valid=false;return {0,ALL};}
    u16 m[MAXMOVES];
    int n=s.moves(m);
    if(n<=0){valid=false;return {0,ALL};}
    int lo=ALL;
    for(int i=0;i<n;i++){
      State a=s;
      a.apply(m[i]);
      ++defences;
      if(a.stage==CHANGE)valid=false;
      if(a.reason==R_LIMIT)lo=LEGAL;
      else if(a.stage==OVER && a.winner==(owner^1))return {LEGAL,LEGAL};
    }
    return {lo,ALL};
  }
  void sort(const State& s, Layer& w,int count) {
    // 手の順だけの工夫。手を省かない。枚数の少ない順を試す。
    u64 me=s.occ[s.turn],op=s.occ[s.turn^1];
    for(int i=0;i<count;i++) {
      u16 m=w.moves[i];
      int k=m==PASS?0:popc(revFlips(m&63,me,op)),j=i;
      while(j>0 && w.key[j-1]>k) {
        w.key[j]=w.key[j-1];w.moves[j]=w.moves[j-1];--j;
      }
      w.key[j]=k;w.moves[j]=m;
    }
  }
  Bound solve(const State& s,int n,int need) {
    if(n>=depth || n>=WHOLE)return {0,depth==WHOLE?need:0};
    if(s.stage!=MOVE || s.phasePly!=n || s.mode!=REV || s.turn!=(owner^(n&1))){
      valid=false;return {0,need};
    }
    auto& w=layer[n];
    const bool actor=s.turn==owner;
    const int count=s.moves(w.moves);
    if(count<1){valid=false;return {0,need};}
    if(count>1)sort(s,w,count);
    int lo=actor?0:need,hi=lo,nlater=0;
    auto combine=[&](Bound b,int sub) {
      if(actor) {lo|=b.lower&sub;hi|=b.upper&sub;}
      else {lo&=b.lower|~sub;hi&=b.upper|~sub;}
    };
    // 甲の宣言だけを先に検査。即詰みしかない場合でも見送れば先へ進める。
    const bool check=actor && (s.earlyPossible() || n+1>=s.ru->i(HOLD2));
    if(check) {
      for(int i=0;i<count;i++) {
        int sub=need&~lo;
        if(!sub)return {lo,hi};
        if(!left)return {lo,need};
        --left;
        w.after=s;w.after.apply(w.moves[i]);
        auto b=now(w.after,sub);
        combine(b,sub);
        if(w.after.stage!=OVER && n+1<depth)w.later[nlater++]=w.moves[i];
      }
      if(depth==WHOLE && n+1==depth)hi|=need;
    }
    const int remaining=check?nlater:count;
    for(int i=0;i<remaining;i++) {
      int sub=actor?need&~lo:hi;
      if(!sub)break;
      if(!left)return actor?Bound{lo,need}:Bound{0,hi};
      --left;
      w.after=s;
      w.after.apply(check?w.later[i]:w.moves[i]);
      if(w.after.stage==OVER)combine(finish(w.after),sub);
      else {
        if(w.after.stage==CHANGE) {
          if(!check || !actor)valid=false;
          w.after.apply(KEEP);
        }
        combine(solve(w.after,n+1,sub),sub);
      }
    }
    return {lo,hi};
  }
  int run(const State& s,int budget,long long* out) {
    owner=s.turn;
    int yes=0;
    for(int d:{3,5,7,WHOLE}){
      left=budget;
      depth=d;
      Bound b=yes==ALL?Bound{0,0}:solve(s,0,ALL&~yes);
      if(!valid || (b.lower&~b.upper))return -5;
      int maybe=yes|b.upper;
      yes|=b.lower;
      *out++=yes; *out++=maybe;
      *out++=budget-left;
    }
    *out=defences;
    return 1;
  }
};
}
extern "C" __declspec(dllexport) int later_solve(const float* param,const u16* line,int length,
                                                int budget,long long* out){
  if(length<1||length>=MAXPLY*2||budget<1||budget>4000000)return -1;
  Rules ru;std::memcpy(ru.v,param,sizeof ru.v);
  if(ru.i(ORDER)!=1||ru.i(RIGHT2)!=3||ru.i(CHANGES)!=2||ru.i(AGAIN)||ru.i(KPASS)!=1||
      ru.i(CROWN)!=13||ru.i(HOLD2)!=23||ru.i(LIMIT2)||ru.i(SPARK)||ru.i(HEIRS))return -2;
  State s;s.init(&ru,GO);
  u16 m[MAXMOVES];
  for(int j=0;j<length;j++){
    int n=s.moves(m);
    if(std::find(m,m+n,line[j])==m+n)return -3;
    s.apply(line[j]);
  }
  if(s.mode!=REV || s.phase!=2 || s.phasePly || s.turn==s.by || s.stage!=MOVE)return -4;
  thread_local Trial test;
  test.valid=true;test.defences=0;
  return test.run(s,budget,out);
}
