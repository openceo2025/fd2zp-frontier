// v1.3 の2番目の囲碁。期限に「すぐ変えると全て負け、延期で勝ち」を証明できる局面を探す。
// 専用の補助プログラム。候補は必ず別実装で全ての選択と末尾を再生して確かめる。
#include <iostream>
#include <vector>
#include <map>
#include <utility>
#include "../engine/rules.hpp"
struct Box { State s; };
#define API static
#include "../engine/endings.hpp"

using Pair=std::pair<u64,u64>;
std::map<Pair,int> exact;
int hero, budget, maxleft;
std::vector<int> solution;

// 指せないときも含め勝敗の符号だけ調べる。打切りと探索限界で勝ちを主張しない。
int decide(State s) {
  if (s.stage==OVER) return s.reason==R_GO ? (s.winner==hero ? 1:-1) : -2;
  if (s.stage!=CHANGE || s.turn!=hero) return -2;
  u16 r[MAXMOVES];
  if (s.moves(r)!=1 || r[0]!=TO+REV) return -2;
  s.apply(TO+REV);
  int left=64-popc(s.all());
  if (!s.fixed() || s.stage!=MOVE || s.turn==hero || left>maxleft || s.ply+2*left>=MAXPLY) return -2;
  Pair key={s.occ[s.turn],s.occ[hero]};
  auto hit=exact.find(key);
  if (hit!=exact.end()) return hit->second;
  int d=-endings::discs(key.first,key.second,-1,1);
  return exact[key]=(d>0)-(d<0);
}

// 自分の手を深さ優先順に1手ずつ保存する。各分岐で相手の全応手を手の符号順に検証する。
// Go の履歴は State が保持し、同じ盤だけを根拠に節を統合しない。
bool force(const State& s,int left,bool root=false) {
  if (--budget<0) return false;
  if (s.stage!=MOVE) return decide(s)==1;
  if (!left || s.mode!=GO) return false;
  u16 m[MAXMOVES];
  int n=s.moves(m);
  if (!n) return false;
  if (s.turn!=hero) {
    std::sort(m,m+n);
    for (int i=0;i<n;i++) {
      State t=s;
      t.apply(m[i]);
      if (!force(t,left-1)) return false;
    }
    return true;
  }
  // 小さい証明を優先し、すぐ終わる手、パス、大きな石差を先に見る。
  std::vector<std::pair<int,int>> tries;
  for (int i=0;i<n;i++) {
    State t=s;
    t.apply(m[i]);
    if (t.stage!=MOVE) {
      if (!root && decide(t)==1) {
        solution.push_back(m[i]);
        return true;
      }
      continue;
    }
    if (left>=2) {
      int threat=popc(t.occ[hero])-popc(t.occ[hero^1]) + (m[i]==PASS ? 3 : 0);
      tries.push_back({-threat,m[i]});
    }
  }
  std::sort(tries.begin(),tries.end());
  for (auto [rank,move] : tries) {
    if (budget<=0) return false;
    auto before=solution.size();
    solution.push_back(move);
    State t=s;
    t.apply(move);
    if (force(t,left-1)) return true;
    solution.resize(before);
  }
  return false;
}

int main() {
  int depth,cap;
  Rules r{};
  std::cin>>depth>>cap>>maxleft;
  for (auto& v:r.v) std::cin>>v;
  int id,n;
  while (std::cin>>id>>n) {
    State s;
    s.init(&r,CHESS);
    u16 m[MAXMOVES];
    for (int i=0;i<n;i++) {
      int u;
      std::cin>>u;
      int cnt=s.moves(m);
      if (std::find(m,m+cnt,u)==m+cnt) return 2;
      s.apply((u16)u);
    }
    hero=s.turn;
    if (s.stage!=MOVE || s.mode!=GO || s.phase!=2 || !s.mayChange(hero,2) || s.phasePly<34) return 3;
    exact.clear();
    int cnt=s.moves(m), switchable=0,delay=0;
    bool all=true,terminal=false;
    for (int i=0;i<cnt;i++) {
      State t=s;
      t.apply(m[i]);
      if (t.stage==CHANGE) {
        ++switchable;
        if (decide(t)!=-1) all=false;
      } else if (t.stage==MOVE) ++delay;
      else terminal=true;
    }
    if (!switchable || !delay || !all || terminal) continue;
    int steps=0;
    for (int d=2;d<=depth;d++) {
      budget=cap;
      solution.clear();
      bool found=force(s,d,true);
      steps+=cap-budget;
      if (found) break;
      solution.clear();
      if (budget<=0) break;
    }
    std::cout<<id<<' '<<switchable<<' '<<delay<<' '<<steps<<' '<<solution.size();
    for (int q:solution) std::cout<<' '<<q;
    std::cout<<std::endl;
  }
}
