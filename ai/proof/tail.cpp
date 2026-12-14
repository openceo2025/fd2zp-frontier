// 残る全石の着手を調べる。空き8以下を基本とし、権利がまだあるリバーシでは使わない。
#include "../engine/rules.hpp"
#include <iostream>
#include <string>

struct Result {
  int best=-2, risk=-2, benefit=-2, outcomes=0;
  int moves=0, save=0, win=0, strict=0;
};

int reverseMask(int m) {
  return (m&2) | ((m&4)>>2) | ((m&1)<<2);
}

Result solve(u64 mine,u64 theirs) {
  u64 legals=revMoves(mine,theirs);
  Result r;
  if(!legals && !revMoves(theirs,mine)) {
    const int d=popc(mine)-popc(theirs);
    int w=(d>0)-(d<0);
    r.best=r.risk=r.benefit=w;
    r.outcomes=1<<(w+1);
    return r;
  }
  int worst=2;
  auto take=[&](Result t) {
    ++r.moves;
    r.best=std::max(r.best,-t.best);
    r.risk=std::max(r.risk,-t.benefit);
    r.benefit=std::max(r.benefit,-t.risk);
    r.outcomes|=reverseMask(t.outcomes);
    worst=std::min(worst,-t.best);
    r.save+=t.risk<=0;
    r.win+=t.risk<0;
    r.strict+=t.best<=0;
  };
  if(!legals) take(solve(theirs,mine));
  while(legals) {
    int sq=pop(legals);
    u64 flip=revFlips(sq,mine,theirs);
    take(solve(theirs^flip,mine|bit(sq)|flip));
  }
  r.risk=std::min(r.risk,worst);
  return r;
}

int main(){
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  u64 a,b;
  while(std::cin>>a>>b){
    if((a&b) || 64-popc(a|b)>10) return 2;
    Result r=solve(a,b);
    std::cout<<r.best<<' '<<r.risk<<' '<<r.benefit<<' '<<r.outcomes<<' '
             <<r.moves<<' '<<r.save<<' '<<r.win<<' '<<r.strict<<'\n';
  }
}
