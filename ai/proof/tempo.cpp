// チェスから移った2番目の囲碁で、同じ着手の直後に宣言するかどうかを検証する。
// 勝てることを示したい人は1手を選び、相手については全応手。深さ、局面数の上限では証明失敗。
// 検証用に勝つ側の手を深さ優先で保存する。対戦アプリ側で履歴と合法性、終局を再検査する。
#include <iostream>
#include <vector>
#include <map>
#include <utility>
#include "../engine/rules.hpp"
struct Box { State s; };
#define API static
#include "../engine/endings.hpp"

int leftLimit,limit,nodes,goal;
bool mayUse;
std::map<std::pair<u64,u64>,int> ends;
std::vector<u16> line;

int finalResult(const State& s,int color) {
  if (s.stage==OVER) {
    if (s.reason!=R_GO && s.reason!=R_REV) return 2;
    return s.winner==2?0:(s.winner==color ? 1 : -1);
  }
  int left=64-popc(s.all());
  if (s.mode!=REV || s.stage!=MOVE || s.phase!=3 || !s.fixed() || s.chessAhead()
      || s.ru->v[REVKOMI] || left>leftLimit || s.ply+2*left>=MAXPLY) return 2;
  auto key=std::make_pair(s.occ[s.turn],s.occ[s.turn^1]);
  auto hit=ends.find(key);
  int v;
  if (hit!=ends.end()) v=hit->second;
  else {
    int score=endings::discs(key.first,key.second,-1,1);
    ends[key]=v=(score>0)-(score<0);
  }
  return s.turn==color?v:-v;
}

bool prove(const State& s,int depth) {
  if (++nodes>limit) return false;
  if (s.stage==OVER || s.mode==REV) return finalResult(s,goal)==1;
  if (s.mode!=GO || s.phase!=2 || (!depth && s.stage==MOVE)) return false;
  u16 actions[MAXMOVES];
  int n=s.moves(actions);
  if (!n) return false;
  if (s.stage==CHANGE && !mayUse) {
    if (std::find(actions,actions+n,KEEP)==actions+n) return false;
    State t=s;
    t.apply(KEEP);
    return prove(t,depth);
  }
  int d=depth-(s.stage==MOVE);
  std::sort(actions,actions+n);
  if (s.turn!=goal) {
    for (int i=0;i<n;i++) {
      State t=s;
      t.apply(actions[i]);
      if (!prove(t,d)) return false;
    }
    return true;
  }
  // 宣言、即終局できるパスを優先する。狙いがないパスは最後の候補。
  if (s.stage==CHANGE || (s.passes && actions[n-1]==PASS))
    std::rotate(actions,actions+n-1,actions+n);
  for (int i=0;i<n && nodes<limit;i++) {
    State t=s;
    t.apply(actions[i]);
    auto used=line.size();
    line.push_back(actions[i]);
    if (prove(t,d)) return true;
    line.resize(used);
  }
  return false;
}

// 2 は未確定。引き分けを強制できても、この探索では勝利に数えない。
void branch(const State& t,bool rights,int person,int horizon) {
  mayUse=rights;
  int count=0;
  for (int d=1;d<=horizon;d++) {
    for (int c:{person,person^1}) {
      goal=c;
      nodes=0;
      line.clear();
      bool found=prove(t,d);
      count+=nodes;
      if (found) {
        std::cout<<' '<<(c==person?1:-1)<<' '<<d<<' '<<count<<' '<<line.size();
        for (u16 q:line) std::cout<<' '<<q;
        return;
      }
    }
  }
  std::cout<<" 2 0 "<<count<<" 0";
}

int main() {
  int depth;
  Rules r{};
  if (!(std::cin>>depth>>limit>>leftLimit)) return 1;
  for (auto& v:r.v) if (!(std::cin>>v)) return 2;
  if (r.i(LIMIT2)!=0 || r.i(ORDER)!=1 || r.i(RIGHT2)!=3 || r.i(CHANGES)!=2 || r.i(AGAIN)!=0) return 3;
  int id,n;
  while (std::cin>>id>>n) {
    State s;
    s.init(&r,CHESS);
    u16 m[MAXMOVES];
    for (int i=0;i<n;i++) {
      int u;
      std::cin>>u;
      int cnt=s.moves(m);
      if (std::find(m,m+cnt,u)==m+cnt) return 4;
      s.apply((u16)u);
    }
    if (s.stage!=CHANGE || s.mode!=GO || s.phase!=2 || s.moves(m)!=2
        || m[0]!=KEEP || m[1]!=TO+REV || s.by==s.turn) return 5;
    ends.clear();
    int hero=s.turn;
    State a=s;
    a.apply(TO+REV);
    int v=finalResult(a,hero);
    if (v==2) return 6;
    std::cout<<id<<' '<<v;
    s.apply(KEEP);
    branch(s,true,hero,depth);
    branch(s,false,hero,depth);
    std::cout<<' '<<ends.size()<<std::endl;
  }
}
