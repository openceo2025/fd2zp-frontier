// 白の4手目でチェスの王手をかけ、黒が応じて白が1手指すまでの利得。
// 強制勝ちは詰みを実際に確認したときだけ。
#include "force.cpp"
namespace {
int score6(const State& s) {
  if(s.stage==OVER) return s.winner==WHITE ? 100 : s.winner==BLACK ? -100 : 0;
  static constexpr int p[]={0,9,5,3,3,1};
  int value=0;
  for(int j=1;j<6;++j)value+=p[j]*(popc(s.occ[WHITE]&s.kind[j])-popc(s.occ[BLACK]&s.kind[j]));
  return value;
}

int worstScore(const State& s,int* out) {
  u16 black[MAXMOVES],white[MAXMOVES];
  const int n=s.moves(black);
  if(!n || s.turn!=BLACK || s.mode!=CHESS || s.stage!=MOVE)return -1;
  int worst=101,save=0;
  for(int i=0;i<n;++i) {
    State a=s;
    a.apply(black[i]);
    if(a.stage==CHANGE)return -2;
    int best=-101;
    if(a.stage==OVER)best=score6(a);
    else {
      int m=a.moves(white);
      if(!m)return -3;
      for(int j=0;j<m;++j) {
        State b=a;
        b.apply(white[j]);
        if(b.stage==CHANGE)return -4;
        best=std::max(best,score6(b));
      }
    }
    if(best<worst)worst=best;
    if(best<100)++save;
  }
  out[0]=n;
  out[1]=worst;
  out[2]=save;
  out[3]=s.inCheck(BLACK);
  return 0;
}
}

FAPI int checkline(const float* settings, const int* moves, int n, int* result) {
  Rules r;
  std::memcpy(r.v,settings,sizeof r.v);
  if(r.i(HOLD2)<3 || r.i(ORDER)!=1 || r.i(CHANGES)!=2 || r.i(AGAIN) ||
     r.i(LIMIT1) || r.i(LIMIT2) || r.i(SPARK) || r.i(RIGHT2)!=3)return -5;
  for(int i=0;i<n;++i) {
    State s;
    s.init(&r,REV);
    for(int j=0;j<4;++j) {
      u16 list[MAXMOVES];
      int len=s.moves(list);
      int move=moves[i*4+j];
      if(s.stage!=MOVE || std::find(list,list+len,move)==list+len)return -6;
      s.apply((u16)move);
      if(j<3 && s.stage==CHANGE)s.apply(KEEP);
    }
    if(s.stage!=CHANGE || !(s.options(s.turn)&1))return -7;
    s.apply(TO+CHESS);
    int fail=worstScore(s,result+4*i);
    if(fail)return fail;
  }
  return 0;
}
