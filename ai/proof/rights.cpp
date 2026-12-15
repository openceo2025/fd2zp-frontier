// 囲碁からリバーシに入った直後。権利を得る前に終局するなら、その勝敗も数える。
#include "../engine/rules.hpp"
#include <vector>
namespace {
constexpr int MAYBE=-1,NO=0,YES=1;
struct Layer { State next; u16 moves[MAXMOVES]; };
struct TestRights {
  int owner,depth,goal,left;
  std::vector<Layer> work;
  TestRights():work(130) {}
  int solve(const State& s,int n) {
    if(s.stage==OVER) {
      if(s.reason==R_LIMIT)return MAYBE;
      return goal>=1&&s.winner==owner || goal==2&&s.winner==2 ? YES:NO;
    }
    if(s.stage==CHANGE)return s.turn==owner?YES:MAYBE;
    if(n>=depth)return depth==130?MAYBE:NO;
    if(left<1 || n>=int(work.size()))return MAYBE;
    auto& w=work[n];
    const int count=s.moves(w.moves);
    if(count<=0)return MAYBE;
    bool actor=s.turn==owner;
    if(actor && s.phasePly+1>=s.ru->i(HOLD2)) {
      // まず全着手で、この手に機会を作るか、終局して目標を達成できるか。
      for(int i=0;i<count;i++) {
        if(!left)return MAYBE;
        --left;
        w.next=s;
        w.next.apply(w.moves[i]);
        if(w.next.stage==CHANGE || (w.next.stage==OVER && solve(w.next,n+1)==YES))return YES;
      }
      if(!goal && n+1==depth && s.ply+1<MAXPLY)return NO;
    }
    bool unknown=false;
    for(int i=0;i<count;i++) {
      if(!left)return MAYBE;
      --left;
      w.next=s;
      w.next.apply(w.moves[i]);
      int v=solve(w.next,n+1);
      if(v==MAYBE)unknown=true;
      else if(v==(actor?YES:NO))return v;
    }
    return unknown?MAYBE:(actor?NO:YES);
  }
};
}

extern "C" __declspec(dllexport) int test_rights(const float* param,const u16* prefix,
    int len,int budget,int* out) {
  if(len<=0 || len>=MAXPLY*2 || budget<1)return -1;
  Rules ru;
  std::memcpy(ru.v,param,sizeof ru.v);
  if(ru.i(ORDER)!=1 || ru.i(CHANGES)!=2 || ru.i(AGAIN) || ru.i(RIGHT2)!=3 ||
     ru.i(LIMIT2) || ru.i(SPARK) || !ru.i(CROWN) || !ru.i(KPASS))return -2;
  State s;
  s.init(&ru,GO);
  u16 buf[MAXMOVES];
  for(int i=0;i<len;i++) {
    int count=s.moves(buf);
    if(std::find(buf,buf+count,prefix[i])==buf+count)return -3;
    s.apply(prefix[i]);
  }
  if(s.stage!=MOVE||s.mode!=REV||s.phase!=2||s.phasePly!=0||s.turn==s.by)return -4;
  thread_local TestRights test;
  test.owner=s.turn;
  int idx=0,spent=0;
  // 目標が厳しい方、短い方から。未確定は成功にも失敗にも含めない。
  for(int d:{3,5,130}) {
    test.depth=d;
    for(int g:{0,1,2}) {
      test.goal=g;
      test.left=budget;
      if((idx>=3 && out[idx-3]==YES)||(g>0 && out[idx-1]==YES))out[idx]=YES;
      else out[idx]=test.solve(s,0);
      spent+=budget-test.left;
      ++idx;
    }
  }
  // 大きい範囲でも機会に届かないなら、小さい範囲でも届かない。
  for(int j=8;j>=0;--j)if(out[j]==NO) {
    for(int d=0;d<=j/3;d++)for(int g=0;g<=j%3;g++) {
      if(out[3*d+g]==YES)return -5;
      out[3*d+g]=NO;
    }
  }
  out[9]=spent;
  return 1;
}
