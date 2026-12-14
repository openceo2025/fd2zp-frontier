// リバーシの着手とチェスへの移行を1手として、相手の切り返しを含めて3手で詰むか。
// 読み切る範囲を小さく限定する。変更不能を仮定した詰みは別の欄に記録し、実戦では加点しない。
#include "../engine/rules.hpp"
#include <set>

namespace {
bool finish(const State& s,int c) {
  u16 list[MAXMOVES];
  int n=s.moves(list);
  for(int i=0;i<n;++i) {
    State v=s;
    v.apply(list[i]);
    if(v.reason==R_MATE && v.winner==c) return true;
  }
  return false;
}

enum { NO=0, IF_STAY=1, FORCED=2 };
int third(const State& chess,int& nr,bool& checked) {
  if(chess.mode!=CHESS || chess.stage!=MOVE) return NO;
  checked=chess.inCheck(chess.turn);
  u16 replies[MAXMOVES];
  nr=chess.moves(replies);
  if(!nr) return NO;
  int value=FORCED;
  for(int j=0;j<nr;++j) {
    State t=chess;
    t.apply(replies[j]);
    if(t.stage==OVER) return NO;
    if(t.stage==CHANGE) {
      // 相手が囲碁に逃げられれば、次の着手でチェスの詰みはない。
      // 残りはあえて盤だけで「仮にチェスに留まるなら」を調べる。
      value=IF_STAY;
      t.stage=MOVE;
      t.turn^=1;
    }
    if(!finish(t,chess.turn^1)) return NO;
  }
  return value;
}

bool hasMate(const State& s) {
  if(s.mode!=REV || s.stage!=MOVE || !s.mayChange(s.turn,s.phase)) return false;
  u16 moves[MAXMOVES];
  int n=s.moves(moves);
  for(int i=0;i<n;i++) {
    State t=s;
    t.apply(moves[i]);
    if(t.stage!=CHANGE || !(t.options(t.turn)&1)) continue;
    t.apply(TO+CHESS);
    bool check;int replies;
    if(third(t,replies,check)==FORCED) return true;
  }
  return false;
}

// 直前の守備側。温存したままで他の着点・種類を選ぶ場合と、先に切る場合を分ける。
// 三手の脅威を防ぐだけで、別の勝ちを消したことまでは保証しない。
void defense(const State& before, int* row) {
  u16 a[MAXMOVES], b[MAXMOVES];
  int n=before.moves(a);
  std::set<int> locations;
  row[0]=row[1]=row[2]=0;
  for(int i=0;i<n;i++) {
    State t=before;
    t.apply(a[i]);
    bool stay=t.stage!=CHANGE;
    if(!stay) {
      int k=t.moves(b);
      for(int j=0;j<k;j++) {
        if(b[j]==KEEP) stay=true;
        else row[2]++;
      }
      if(stay) t.apply(KEEP);
    }
    if(!stay) continue;
    row[0]++;
    if(t.stage==OVER ? t.winner==before.turn || t.winner==2 : !hasMate(t)) {
      row[1]++;
      locations.insert(a[i]==PASS ? 64 : a[i]&63);
    }
  }
  row[3]=(int)locations.size();
}

enum {
  DECISION,PHASE,WHO,PLY,STEP,BEFORE,OPP,MOVES,LEGAL,STATIC,FORCE,QUIET,SQUARES,
  USED,USED_STATIC,HIT,SELECTED,CHECKED,CHOSEN,ANSWERS,PREV,OPTIONS,ESCAPE,PREEMPT,ESCAPE_SQUARES,
  COUNT
};
}

#define FAPI extern "C" __declspec(dllexport)
FAPI int force_width() {return COUNT;}
FAPI int scan_forced(const float* params,int start,const u16* line,int len,int* out,int size,int full) {
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  State s,prev;
  bool prior=false;
  int count=0;
  s.init(&rule,start);
  for(int i=0;i<len;++i) {
    if(s.stage==OVER) return -1;
    if(s.stage==MOVE && s.mode==REV && s.phase<3) {
      if(s.ply>MAXPLY-4) return -2;
      if(s.mayChange(s.turn,s.phase)) {
        u16 moves[MAXMOVES];
        int n=s.moves(moves);
        int row[COUNT]={i,s.phase,s.turn,(int)s.ply+1,(int)s.phasePly+1,
             popc(s.occ[s.turn]),popc(s.occ[s.turn^1]),n};
        row[CHOSEN]=-1;
        row[ANSWERS]=-1;
        bool pass=false;
        u64 spots=0;
        for(int j=0;j<n;++j) {
          State t=s;
          t.apply(moves[j]);
          if(t.stage!=CHANGE || !(t.options(t.turn)&1)) continue;
          ++row[LEGAL];
          bool same=moves[j]==line[i];
          bool used=same && i+1<len && line[i+1]==TO+CHESS;
          row[USED]+=int(used);
          t.apply(TO+CHESS);
          bool check=false;int replies=0;
          int level=third(t,replies,check);
          if(level==NO) continue;
          ++row[STATIC];
          if(used) ++row[USED_STATIC];
          if(level!=FORCED) continue;
          ++row[FORCE];
          if(moves[j]==PASS)pass=true;
          else spots|=bit(moves[j]&63);
          if(!check) ++row[QUIET];
          if(same) ++row[SELECTED];
          if(used) ++row[HIT];
          if(row[CHOSEN]<0 || same || (!row[SELECTED] && replies<row[ANSWERS])) {
            row[CHECKED]=check;
            row[CHOSEN]=moves[j];
            row[ANSWERS]=replies;
          }
        }
        if(row[LEGAL]) {
          row[SQUARES]=popc(spots)+pass;
          if(row[FORCE] && full && prior) {
            row[PREV]=1;
            defense(prev,row+OPTIONS);
          }
          if((count+1)*COUNT>size) return -3;
          std::memcpy(out+count*COUNT,row,sizeof(row));
          count++;
        }
      }
      prev=s;
      prior=true;
    } else if(s.stage==MOVE) {
      prior=false;
    }
    if(s.mode==REV && s.phase==3)break;
    if(s.mode==CHESS && s.phase>1)break;
    if(s.mode==GO && s.phase>1)break;
    s.apply(line[i]);
  }
  return count;
}
