// 第2のルールがリバーシで、残りの権利を誰か一方だけが持つ時点の到達可能性。
// 勝ち負けを採点しない。チェスを宣言できる手に到達した瞬間を成功とする。
#pragma once
#include <vector>
namespace door {
enum { NO=0, YES=1, OPEN=-1 };
enum { SEARCH=0, MISSING=1, ADJACENT=2, TOO_LATE=3, TOO_FEW=4 };

inline int closed(const State& s) {
  if (!s.ru->i(CROWN)) {
    // リバーシの反転は王を移動・除去しない。置いた人の在庫も回復しない。
    if (popc(s.kind[pK]) + s.res[0][pK] + s.res[1][pK] < 2) return MISSING;
    u64 k=s.kind[pK];
    if (popc(k)==2 && (T.king[lsb(k)] & k)) return ADJACENT;
  }
  int empty=64-popc(s.all());
  if (!s.captureThreshold() && s.phasePly+2*empty-1 < s.ru->i(HOLD2)) return TOO_LATE;
  // 着手後に少なくとも1マス空いていないと先に終局する。
  if (!s.ru->i(HEIRS) && 2*s.ru->i(CROWN)>63) return TOO_FEW;
  return SEARCH;
}

struct Tree {
  int owner, left;
  bool assist;
  // 最深でも初期空点の2倍以下。スレッドのスタックを消費しない。
  struct Layer { State next; u16 moves[MAXMOVES]; };
  std::vector<Layer> work;
  Tree():work(130) {}
  int explore(const State& s, int depth=0) {
    if (s.stage==OVER) return s.reason==R_LIMIT ? OPEN : NO;
    if (s.stage==CHANGE) return s.turn==owner ? YES : OPEN;
    if (closed(s)) return NO;
    if (!left || depth>=int(work.size())) return OPEN;
    bool any=assist || s.turn==owner;
    Layer& w=work[depth];
    int n=s.moves(w.moves);
    bool unresolved=false;
    // まず自分の全ての着手の即時宣言を見る。到達しない手に深く潜る前に確認する。
    if (s.turn==owner && (s.phasePly+1>=s.ru->i(HOLD2) || s.captureThreshold())) {
      for (int i=n-1;i>=0;--i) {
        if (!left) return OPEN;
        --left;
        w.next=s;
        w.next.apply(w.moves[i]);
        if (w.next.stage==CHANGE) return YES;
      }
    }
    for (int i=n-1;i>=0;--i) {
      if (!left) return OPEN;
      --left;
      w.next=s;
      w.next.apply(w.moves[i]);
      int v=explore(w.next,depth+1);
      if (v==OPEN) unresolved=true;
      else if (v==(any?YES:NO)) return v;
    }
    return unresolved ? OPEN : any?NO:YES;
  }
};

inline int solve(const State& s,int budget,int* out) {
  const Rules& r=*s.ru;
  if (budget<=0 || s.mode!=REV || s.stage!=MOVE || s.phase!=2 || s.order[0]!=GO
      || r.i(RIGHT2)!=3 || r.i(CHANGES)!=2 || r.i(LIMIT2)<0 || r.i(AGAIN)
      || !r.i(KPASS) || !r.i(SAFE) || !s.chessAhead()) return 0;
  thread_local Tree tree;
  tree.owner=s.by^1;
  out[2]=closed(s);
  out[5]=64-popc(s.all());
  out[6]=tree.owner;
  out[7]=s.phasePly;
  out[8]=0;
  if (tree.owner==s.turn && !out[2]) {
    u16 buf[MAXMOVES];
    int n=s.moves(buf);
    State t;
    for(int i=0;i<n;++i) {
      t=s;
      t.apply(buf[i]);
      if (t.stage==CHANGE) { out[8]=1; break; }
    }
  }
  tree.assist=false;
  tree.left=budget;
  out[0]=out[8]?YES:tree.explore(s);
  out[3]=budget-tree.left;
  tree.assist=true;
  tree.left=budget;
  out[1]=out[0]==YES?YES:tree.explore(s);
  out[4]=budget-tree.left;
  if (out[1]==NO) out[0]=NO;
  return 1;
}
}
