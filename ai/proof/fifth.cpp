// 囲碁→リバーシの入口で、甲の初手から相手の全応手ごとの5手勝ちを検査する。
// チェスで終わる3手詰み判定は force.cpp のものを共用。
#include "force.cpp"
#include <array>
namespace fifth {
enum { E3, ONE, TWO, BEFORE, PLUS, ANY, GOALS };
enum { TOTAL, MATE, RESTRICT, POSSIBLE, SOLUTION, ALL_MATE, NARROW, FIELDS };
enum { OWNER, DIFF, FIRST, SECOND, THIRD, ATTACK, STATS };
constexpr int ALL=(1<<GOALS)-1;
struct Study {
  std::array<std::array<int,FIELDS>,GOALS> a{};
  std::array<int,STATS> stats{};
  int owner=0;
  bool valid=true;
  int gap(const State& s)const{return popc(s.occ[owner])-popc(s.occ[owner^1]);}

  // その応手の後で可能な勝ち方。両方結果を別に保つ。
  std::pair<int,int> play(const State& s){
    if(s.stage==OVER){
      if(s.reason!=R_REV)valid=false;
      return {s.winner==owner?ALL:0,0};
    }
    if(s.turn!=owner||s.mode!=REV||s.stage!=MOVE){valid=false;return {0,0};}
    int mate=0,win=0;
    u16 moves[MAXMOVES];
    int n=s.moves(moves);
    if(n<1)valid=false;
    for(int i=0;i<n;++i){
      State u=s;
      u.apply(moves[i]);
      ++stats[THIRD];
      if(u.stage==OVER){
        if(u.reason!=R_REV)valid=false;
        if(u.winner==owner)win=ALL;
        continue;
      }
      if(u.stage!=CHANGE)continue;
      bool one=u.taken==1,less=gap(u)<=0;
      int ok=(less<<E3)|(one<<ONE)|((one||u.taken==2)<<TWO)|((gap(s)<=0)<<BEFORE)|
             ((less||one)<<PLUS)|(1<<ANY);
      if(!(ok&~mate))continue;
      u.apply(TO+CHESS);
      if(u.stage!=MOVE||u.turn==owner||u.mode!=CHESS){valid=false;continue;}
      int nr;
      bool check;
      ++stats[ATTACK];
      if(third(u,nr,check)==FORCED)mate|=ok;
      if(mate==ALL)break;
    }
    return {win|mate,mate};
  }

  void first(const State& u,u16 token){
    int certain=ALL,checkmate=ALL,exists=0;
    u64 places=0,defense[GOALS]{};
    if(u.stage==OVER){
      if(u.reason!=R_REV)valid=false;
      certain=exists=u.winner==owner?ALL:0;
      checkmate=0;
    }else{
      if(u.turn==owner||u.stage!=MOVE){valid=false;return;}
      u16 moves[MAXMOVES];
      int n=u.moves(moves);
      if(n<1){valid=false;return;}
      for(int j=0;j<n;++j){
        State s=u;
        s.apply(moves[j]);
        ++stats[SECOND];
        auto [win,mate]=play(s);
        certain&=win;
        checkmate&=mate;
        exists|=win;
        // パスは単独の手。置ける場所が二つある局面に入れない。
        if(moves[j]!=PASS){
          u64 square=bit(moves[j]&63);
          places|=square;
          for(int k=0;k<GOALS;++k)if(!(win>>k&1))defense[k]|=square;
        }
      }
    }
    for(int k=0;k<GOALS;++k){
      auto& row=a[k];
      if(certain>>k&1)if(++row[TOTAL]==1)row[SOLUTION]=token;
      if(checkmate>>k&1)if(++row[MATE]==1)row[ALL_MATE]=token;
      if(exists>>k&1)++row[POSSIBLE];
      if(popc(places)>1 && popc(defense[k])==1)if(++row[RESTRICT]==1)row[NARROW]=token;
    }
  }
  int solve(const State& s,int* out){
    owner=s.turn;
    stats[OWNER]=owner;
    stats[DIFF]=gap(s);
    u16 moves[MAXMOVES];
    int n=s.moves(moves);
    stats[FIRST]=n;
    if(n<1)return -5;
    for(int i=0;i<n;++i){
      State t=s;
      t.apply(moves[i]);
      first(t,moves[i]);
      if(!valid)return -6;
    }
    for(const auto& row:a)out=std::copy(row.begin(),row.end(),out);
    std::copy(stats.begin(),stats.end(),out);
    return 1;
  }
};
}
extern "C" __declspec(dllexport) int fifth_size(){
  return fifth::GOALS*fifth::FIELDS+fifth::STATS;
}
extern "C" __declspec(dllexport) int fifth_solve(const float* p,const u16* line,int len,int* out){
  if(len<1||len>=MAXPLY*2)return -1;
  Rules ru;
  std::memcpy(ru.v,p,sizeof ru.v);
  if(ru.i(RESPONSE)!=-303||ru.i(ORDER)!=1||ru.i(KPASS)!=1||ru.i(RIGHT2)!=3||
     ru.i(CROWN)!=13||ru.i(HOLD2)!=23||ru.i(LIMIT2)||ru.i(SPARK))return -2;
  State s;
  s.init(&ru,GO);
  u16 m[MAXMOVES];
  for(int i=0;i<len;++i){
    if(s.stage==OVER)return -3;
    int n=s.moves(m);
    if(std::find(m,m+n,line[i])==m+n)return -3;
    s.apply(line[i]);
  }
  if(s.phase!=2||s.mode!=REV||s.phasePly||s.turn==s.by||s.stage!=MOVE||s.ply+5>=MAXPLY)return -4;
  return fifth::Study().solve(s,out);
}
