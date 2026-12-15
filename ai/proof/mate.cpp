// 最終種目のチェス。勝たせる側は1手、守る側は合法手を全て残して検算へ渡す。
// 反復が異なる経路の合流・置換表は使わない。指定された棋譜は手を試す順にだけ使う。
#include "../engine/rules.hpp"
#include <vector>

namespace {
struct Proof {
  int player;
  long long budget, visits=0;
  const u16* line;
  int count;
  std::vector<int> packed;
  bool limit=false;
  bool solve(const State& s,int d,int pos) {
    if(s.stage==OVER) {
      if(s.winner!=player || s.reason!=R_MATE)return false;
      packed.push_back(0);
      return true;
    }
    if(d<=0 || s.stage!=MOVE) return false;
    const bool attack=player==s.turn;
    if(!attack && d==1) return false;
    u16 moves[MAXMOVES];
    int n=s.moves(moves);
    if(!n)return false;
    int hint=pos>=0 && pos<count ? line[pos] : -1;
    auto rank=[&](int m) {
      if(m==hint)return 100;
      const int to=m>>6&63;
      if(s.occ[s.turn^1]&bit(to))return 40-s.kindAt(to);
      if(m>>12)return 20;
      if(!attack&&s.kindAt(m&63)==pK)return 10;
      return 0;
    };
    if(d>=3) std::stable_sort(moves,moves+n,[&](u16 a,u16 b){return rank(a)>rank(b);});
    const auto head=packed.size();
    packed.push_back(attack?1:n);
    for(int i=0;i<n;++i) {
      if(visits>=budget) {limit=true;return false;}
      ++visits;
      int m=moves[i];
      State t=s;
      t.apply(m);
      if(d==1 && t.stage!=OVER)continue;
      const auto before=packed.size();
      packed.push_back(m);
      bool ok=solve(t,d-1,hint==m?pos+1:-1);
      if(limit)return false;
      if(ok && attack)return true;
      if(!ok && !attack){packed.resize(head);return false;}
      if(!ok)packed.resize(before);
    }
    if(attack)packed.resize(head);
    return !attack;
  }
};
}

extern "C" __declspec(dllexport)
int mate_line(const float* params,int start,const u16* opening,int length,const u16* line,int count,
              int player,int depth,long long budget,long long* nodes,int* out,int cap) {
  if(start<0 || start>2 || length<1 || length>MAXPLY*2 || depth<=0 || depth>16 ||
      player<0 || player>1 || count<0 || budget<=0 || cap<=0)return -1;
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  State s;
  s.init(&rule,start);
  for(int i=0;i<length;i++) {
    u16 moves[MAXMOVES];
    if(s.stage==OVER)return -2;
    int n=s.moves(moves);
    if(std::find(moves,moves+n,opening[i])==moves+n)return -3;
    s.apply(opening[i]);
  }
  if(s.stage!=MOVE || s.mode!=CHESS || s.phase!=3)return -4;
  Proof proof{player,budget,0,line,count};
  bool ok=proof.solve(s,depth,0);
  *nodes=proof.visits;
  if(proof.limit)return -5;
  if(!ok)return 0;
  if(proof.packed.size()>(size_t)cap)return -6;
  std::copy(proof.packed.begin(),proof.packed.end(),out);
  return (int)proof.packed.size();
}
