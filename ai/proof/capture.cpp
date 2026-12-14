// チェスから囲碁へ。相手が1手でどこを守っても、その次の囲碁の1手で取れる石の数。
#include "../engine/rules.hpp"

namespace capture {
enum {
  TOKEN,PLY,PHASE,LOCAL,WHO,CHECK,MOVES,LEGAL,BEST,COUNT_BEST,CAND,GUARD,FINISH,
  REPLIES,ACTIVE,SITES,BONUS,SELF,CHESS_TAKE,ACTUAL,PLAYED,COUNT
};

// 石の呼吸点があと1つなら、そこに打つ手を候補とする。
// 同一点で複数の連を取れる場合は合計。自殺手・同形は通常の手生成で除く。
int bestCapture(const State& s,int& move,int& sites) {
  sites=0;
  if(s.stage!=MOVE || s.mode!=GO) return 0;
  const auto opponent=s.occ[s.turn^1];
  const auto empty=~s.all();
  u64 attacks=0;
  int value[64]={};
  for(u64 r=opponent;r;) {
    u64 g=flood(r&-r,opponent);
    r&=~g;
    u64 l=nb4(g)&empty;
    if(l && !(l&(l-1))) {
      attacks|=l;
      value[lsb(l)]+=popc(g);
    }
  }
  if(!attacks)return 0;
  int kinds[6];
  if(!s.kinds(s.turn,kinds))return 0;
  int best=0;
  for(u64 pts=attacks&s.goLegal(s.turn);pts;) {
    int j=pop(pts);
    ++sites;
    if(value[j]>best) {
      best=value[j];
      move=place(j,kinds[0]);
    }
  }
  return best;
}

int promise(const State& s,int& answer,int& finish,int& count,int& active,int& sites) {
  if(s.stage!=MOVE || s.mode!=GO)return 0;
  // 相手のパスも合法手。パスでさえ取れないなら保証はない。
  State pass=s;
  pass.apply(PASS);
  if(pass.stage!=MOVE)return 0;
  int best=bestCapture(pass,finish,sites);
  if(best==0)return 0;
  answer=PASS;
  u16 list[MAXMOVES];
  count=s.moves(list);
  active=0;
  int most=-1;
  for(int i=0;i<count;i++) {
    if(list[i]==PASS)continue;
    State t=s;
    t.apply(list[i]);
    // 終局または相手がリバーシへ移れる。
    if(t.stage!=MOVE)return 0;
    int take=-1,spots;
    int q=bestCapture(t,take,spots);
    if(!q)return 0;
    if(q<best || (q==best && t.taken>most)) {
      best=q;
      answer=list[i];
      finish=take;
      most=t.taken;
    }
    ++active;
  }
  return best;
}

void inspect(const State& s,int chosen,bool declared,int* row) {
  const int c=s.turn;
  row[PLY]=s.ply+1;
  row[PHASE]=s.phase;
  row[LOCAL]=s.phasePly+1;
  row[WHO]=c;
  row[CHECK]=s.inCheck(c);
  u16 list[MAXMOVES];
  row[MOVES]=s.moves(list);
  row[CAND]=-1;
  for(int i=0;i<row[MOVES];i++) {
    State t=s;
    t.apply(list[i]);
    if(t.stage!=CHANGE || !(t.options(c)&2))continue;
    ++row[LEGAL];
    int before=popc(t.occ[c]),after=popc(t.occ[c^1]),ct=t.taken;
    t.apply(TO+GO);
    int reply=-1,end=-1,n=0,hits=0,sites=0;
    int score=promise(t,reply,end,n,hits,sites);
    if(chosen==list[i]) {
      row[ACTUAL]=score;
      row[PLAYED]=declared;
    }
    if(!score)continue;
    if(score==row[BEST]) ++row[COUNT_BEST];
    if(score<=row[BEST])continue;
    row[BEST]=score;
    row[COUNT_BEST]=1;
    row[CAND]=list[i];
    row[GUARD]=reply;
    row[FINISH]=end;
    row[REPLIES]=n;
    row[ACTIVE]=hits;
    row[SITES]=sites;
    row[BONUS]=after-popc(t.occ[c^1]);
    row[SELF]=before-popc(t.occ[c]);
    row[CHESS_TAKE]=ct;
  }
}
}

extern "C" __declspec(dllexport) int capture_width() {return capture::COUNT;}
extern "C" __declspec(dllexport) int capture_scan(const float* params,int start,const u16* line,int n,int* dest,int size) {
  using namespace capture;
  Rules ru;
  std::memcpy(ru.v,params,sizeof(ru.v));
  if(ru.i(ORDER)!=1 || ru.i(AGAIN)!=0 || ru.i(CHANGES)!=2)return -1;
  State s;
  s.init(&ru,start);
  int len=0;
  for(int j=0;j<n;j++) {
    if(s.stage==OVER)return -2;
    if(s.phase>=3 || (s.mode==GO && s.phase>1))break;
    if(s.stage==MOVE && s.mode==CHESS && s.mayChange(s.turn,s.phase) && s.ply<=MAXPLY-3) {
      int row[COUNT]={j};
      inspect(s,line[j],j+1<n && line[j+1]==TO+GO,row);
      if(row[LEGAL]) {
        if((len+1)*COUNT>size)return -3;
        std::memcpy(dest+len*COUNT,row,sizeof(row));
        ++len;
      }
    }
    s.apply(line[j]);
  }
  return len;
}
