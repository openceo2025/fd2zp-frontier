// G→R の最初の3手に限り、出口を相手の最善の妨害にも残せるか。
// 規則上は3手目の待ち・枚数だけを無条件免除。各閾値はその機会の部分集合になる。
// 甲が全応手を考慮してから選ぶ。別々の条件を min-max の外で OR してはいけない。
#include "../engine/rules.hpp"
#include <array>

namespace {
constexpr int BAD=65, ALWAYS=-65;
enum Goal { DECLARE, SURVIVE, BEFORE, FLIPS, EITHER, SAVE, WIDTH };
enum Team { ALL, OWN_LEAST, OWN_MOST, OPP_LEAST, OPP_MOST, TEAMS };
enum Count { OWNER, BALANCE, POINTS, GOOD, SINGLE, MIX, FIRST, SECOND, THIRD, FOURTH, STATS };
using Values=std::array<int,WIDTH>;
struct Study {
  int owner;
  std::array<int,STATS> count{};
  bool valid=true;
  int gap(const State& s) const {return popc(s.occ[owner])-popc(s.occ[owner^1]);}
  static Values full(int x){Values a; a.fill(x);return a;}
  static void best(Values& a,const Values& b){
    for(int j=0;j<WIDTH;++j)a[j]=std::min(a[j],b[j]);
  }
  static void worst(Values& a,const Values& b){
    for(int j=0;j<WIDTH;++j)a[j]=std::max(a[j],b[j]);
  }
  Values ended(const State& s){
    if(s.stage!=OVER || s.reason!=R_REV) valid=false;
    Values x=full(BAD);
    if(s.winner==owner||s.winner==2)x[SAVE]=ALWAYS;
    return x;
  }
  bool answer(State& s) {
    s.apply(TO+CHESS);
    if(s.mode!=CHESS||s.stage!=MOVE||s.turn==owner) {valid=false;return false;}
    u16 m[MAXMOVES];
    int n=s.moves(m);
    if(!n) {valid=false;return false;}
    // 変更は両者とも使用済み。チェスの初手で乙が勝てるか。
    for(int i=0;i<n;++i) {
      State v=s;
      v.apply(m[i]);
      ++count[FOURTH];
      if(v.reason==R_LIMIT||v.stage==CHANGE)valid=false;
      if(v.stage==OVER && v.winner==(owner^1))return false;
    }
    return true;
  }
  Values last(const State& s){
    if(s.stage==OVER)return ended(s);
    const int d=gap(s);
    Values z=full(BAD);
    u16 m[MAXMOVES];
    int n=s.moves(m);
    if(n<=0||s.turn!=owner||s.stage!=MOVE)valid=false;
    for(int i=0;i<n;++i) {
      State v=s;
      v.apply(m[i]);
      ++count[THIRD];
      if(v.stage==OVER){best(z,ended(v));continue;}
      if(v.stage!=CHANGE)continue;
      const int p=gap(v), k=v.taken;
      z[DECLARE]=std::min(z[DECLARE],p);
      // 同じ返し枚数なら後の全ての指標が同じ。パスと置く手は同時に選べない。
      if(p>=z[SURVIVE] || !answer(v))continue;
      z[SURVIVE]=p;
      z[BEFORE]=d;
      z[FLIPS]=k?k:BAD;
      z[EITHER]=k==1?ALWAYS:p;
      z[SAVE]=std::min(z[SAVE],p);
    }
    return z;
  }
  std::array<Values,3> middle(const State& s){
    if(s.stage==OVER) {
      auto x=ended(s);
      return {x,x,x};
    }
    int lo=BAD,hi=-1;
    Values a=full(ALWAYS),b=a,c=a;
    u16 m[MAXMOVES];int n=s.moves(m);
    if(n<=0||s.turn==owner||s.stage!=MOVE)valid=false;
    for(int i=0;i<n;++i) {
      State v=s;
      v.apply(m[i]);++count[SECOND];
      int k=v.taken;
      auto x=last(v);
      worst(a,x);
      if(k<lo)lo=k,b=x;
      else if(k==lo)worst(b,x);
      if(k>hi)hi=k,c=x;
      else if(k==hi)worst(c,x);
    }
    return {a,b,c};
  }
  int solve(const State& s,int *out){
    owner=s.turn;
    count[OWNER]=owner;count[BALANCE]=gap(s);
    int lo=BAD,hi=-1;
    u64 points=0,good=0,one=0,both=0;
    Values a=full(BAD),b=a,c=a,d=a,e=a;
    u16 m[MAXMOVES];int n=s.moves(m);
    if(n<=0)return -5;
    for(int i=0;i<n;++i){
      if(m[i]==PASS)return -6;
      State v=s;
      v.apply(m[i]);++count[FIRST];
      int k=v.taken;
      auto [x,y,z]=middle(v);
      if(!valid)return -7;
      u64 pos=bit(m[i]&63);
      points|=pos;
      if(x[SURVIVE]<=0)good|=pos;
      if(x[FLIPS]==1)one|=pos;
      if(x[EITHER]<=0)both|=pos;
      best(a,x);best(d,y);best(e,z);
      if(k<lo)lo=k,b=x;
      else if(k==lo)best(b,x);
      if(k>hi)hi=k,c=x;
      else if(k==hi)best(c,x);
    }
    count[POINTS]=popc(points);count[GOOD]=popc(good);
    count[SINGLE]=popc(one);count[MIX]=popc(both);
    for(const auto& x:{a,b,c,d,e})out=std::copy(x.begin(),x.end(),out);
    std::copy(count.begin(),count.end(),out);
    return 1;
  }
};
}
extern "C" __declspec(dllexport) int gate_width(){return TEAMS*WIDTH+STATS;}
extern "C" __declspec(dllexport) int gate_three(const float* p,const u16* moves,int len,int* out){
  if(len<1||len>=MAXPLY*2)return -1;
  Rules ru;
  std::memcpy(ru.v,p,sizeof ru.v);
  if(ru.i(RESPONSE)!=-303||ru.i(ORDER)!=1||ru.i(KPASS)!=1||ru.i(RIGHT2)!=3||
     ru.i(CROWN)!=13||ru.i(HOLD2)!=23||ru.i(LIMIT2)||ru.i(SPARK))return -2;
  State s;s.init(&ru,GO);
  u16 m[MAXMOVES];
  for(int i=0;i<len;++i) {
    int n=s.moves(m);
    if(std::find(m,m+n,moves[i])==m+n)return -3;
    s.apply(moves[i]);
  }
  if(s.phase!=2||s.mode!=REV||s.phasePly||s.turn==s.by||s.stage!=MOVE||s.ply+4>=MAXPLY)return -4;
  return Study().solve(s,out);
}
