#pragma once
#include "search.hpp"

// 手元で人間と対局する1手分。自己対局と同じ Game の探索を使い、固定後も同じネットで指す。
// 呼び出し側の局面、棋譜には触らない。評価が失敗した場合は代わりの手を勝手に選ばない。
using LocalEval = int (*)(const u64*, const float*, const int*, int, float*);
inline int think(const Rules& rule, const State& state, int sims, LocalEval eval) {
  if (!eval || sims<1 || sims>512 || state.stage==OVER) return -1;
  Cfg cfg;
  cfg.noisePlies=cfg.record=0;
  cfg.randP=0;
  cfg.sims[0]=cfg.sims[1]=sims;
  Game x;
  x.cf=&cfg;
  x.begin({rule,0,state.order[0],1},73);
  x.root=state;
  x.root.ru=&x.ru;
  x.nr=std::min(x.root.moves(x.rm),MAXL);
  if (x.nr==0) return -1;
  if (x.nr==1) return x.rm[0];
  x.newNode(x.root.turn);
  float pred[MAXL+1];
  auto ask=[&](const State& t,u16* moves,int n) {
    u64 pl[NPL];
    float gl[NGL];
    int ids[MAXL];
    features(t,pl,gl);
    for (int i=0;i<n;i++) ids[i]=polIdx(moves[i],t.turn);
    if (!eval(pl,gl,ids,n,pred)) return false;
    for (int i=0;i<=n;i++) if (!std::isfinite(pred[i])) return false;
    return true;
  };
  if (!ask(x.root,x.rm,x.nr)) return -1;
  x.openRoot(pred+1,pred[0]);
  for (; x.done<x.sims; x.done++) {
    if (!x.descend()) continue;
    int id=x.path.back();
    if (!ask(x.leaf,x.lm,x.nl)) return -1;
    x.expand(id,x.lm,x.nl,pred+1,pred[0]);
    x.backup(x.nodes[id].raw);
  }
  int i=x.finalMove();
  return i>=0 && i<x.nr ? x.rm[i] : -1;
}
