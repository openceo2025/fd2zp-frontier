// リバーシから開始し、全員が宣言を見送った場合の4手目までを展開。
// 継承の枚数条件だけが異なる規則群では、許可された後の王の位置が同じ。
#include "force.cpp"
#include <vector>
namespace {
struct Tree {
  int *rows,limit,size=0;
  u16 path[4];
  bool visit(const State& s,int parent,int ply){
    u16 moves[MAXMOVES];
    int n=s.moves(moves);
    if(!n)return false;
    for(int i=0;i<n;++i){
      if(size>=limit)return false;
      State t=s;
      path[ply]=moves[i];
      t.apply(moves[i]);
      int index=size++;
      int *p=rows+11*index;
      p[0]=parent;
      p[1]=ply+1;
      p[2]=std::min(popc(t.occ[0]),popc(t.occ[1]));
      p[3]=p[4]=p[5]=0;
      p[6]=t.stage==OVER?1:0;
      for(int j=0;j<4;++j)p[7+j]=(j<=ply?int(path[j]):-1);
      if(t.stage==CHANGE){
        if(t.turn!=s.turn || !(t.options(t.turn)&1))return false;
        State a=t;
        a.apply(TO+CHESS);
        int replies;bool check;
        int v=third(a,replies,check);
        if(v==IF_STAY || !replies || a.stage!=MOVE)return false;
        p[3]=1;
        p[4]=v==FORCED;
        p[5]=check;
        t.apply(KEEP);
      }
      if(ply<3 && t.stage!=OVER && !visit(t,index,ply+1))return false;
    }
    return true;
  }
};
}
FAPI int early_tree(const float* settings,int* rows,int limit){
  Rules r;
  std::memcpy(r.v,settings,sizeof r.v);
  if(r.i(CROWN)!=1 || r.i(HOLD1)>1 || r.i(HOLD2)<3 || r.i(ORDER)!=1 || r.i(CHANGES)!=2 ||
     r.i(HEIRS) || r.i(AGAIN) || r.i(LIMIT1) || r.i(LIMIT2) || r.i(SPARK) ||
     r.i(RIGHT1)!=2 || r.i(RIGHT2)!=3 || !r.i(KPASS))return -2;
  State s;
  s.init(&r,REV);
  Tree tree{rows,limit};
  if(!tree.visit(s,-1,0))return -1;
  return tree.size;
}
