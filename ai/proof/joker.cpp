// 今切る、1手待つ、今後本人が宣言しない場合を、初手を含め5手だけ全合法手で比較。
// 相手が自分で切ってくる応手、投了を除くすべての終局、置く駒の種類を含める。
#include "../engine/rules.hpp"

namespace {
enum {MOVE_CODE, OPTION, NOW3,NOW5,NOW_LOSS, STAY3,STAY5,STAY_LOSS, NEVER5,NEVER_LOSS,
      REPLIES, SITES, SAFE_MOVES, SAFE0, SAFE_SITES, SAFE0_SITES, N };
struct Probe {
  int actor;
  long long nodes=0;
  // win側はどれか1手、相手側は全応手で成立するか。宣言だけでは手数を進めない。
  bool win(const State& s,int side,int d,bool hold) {
    if(s.stage==OVER)return s.winner==side;
    if(!d)return false;
    bool seek=s.turn==side;
    u16 moves[MAXMOVES];
    int n=s.moves(moves);
    if(!n)return false;
    for(int i=0;i<n;i++) {
      State t=s;
      t.apply(moves[i]);
      ++nodes;
      if(t.stage!=CHANGE) {
        if(win(t,side,d-1,hold)==seek)return seek;
        continue;
      }
      u16 opts[4];
      int k=t.moves(opts);
      for(int j=k-1;j>=0;--j) {
        if(hold && s.turn==actor && opts[j]!=KEEP)continue;
        State u=t;
        u.apply(opts[j]);
        if(win(u,side,d-1,hold)==seek)return seek;
      }
    }
    return !seek;
  }
  // 温存後、直後の応手ごとに、次の3手で負けない受けがいくつあるか。
  void replies(const State& position,int* q) {
    q[STAY5]=q[NEVER5]=1;
    if(position.stage==OVER) {
      q[STAY5]=q[NEVER5]=position.winner==actor;
      return;
    }
    u16 moves[MAXMOVES];
    int n=position.moves(moves);
    bool sites[65]={},safe[65]={},safe0[65]={};
    for(int i=0;i<n;i++) {
      int j=moves[i]==PASS?64:moves[i]&63;
      sites[j]=true;
      State t=position;
      t.apply(moves[i]);
      ++nodes;
      u16 opts[4];
      int k=t.stage==CHANGE?t.moves(opts):0;
      for(int h=0;h<std::max(k,1);++h) {
        State u=t;
        if(k)u.apply(opts[h]);
        ++q[REPLIES];
        bool danger=win(u,actor,3,false);
        bool danger0=danger && win(u,actor,3,true);
        if(!danger) {
          ++q[SAFE_MOVES];
          safe[j]=true;
          q[STAY5]=0;
        }
        if(!danger0) {
          ++q[SAFE0];
          safe0[j]=true;
          q[NEVER5]=0;
        }
      }
    }
    for(int i=0;i<65;i++) {
      q[SITES]+=sites[i];
      q[SAFE_SITES]+=safe[i];
      q[SAFE0_SITES]+=safe0[i];
    }
  }
  void inspect(const State& s,u16 m,int* q) {
    State t=s;
    t.apply(m);
    q[MOVE_CODE]=m;
    if(t.stage==CHANGE) {
      u16 options[4];
      int n=t.moves(options);
      if(n!=2 || options[0]!=KEEP || options[1]!=TO+CHESS) {
        q[OPTION]=-1;
        return;
      }
      q[OPTION]=1;
      State a=t;
      a.apply(TO+CHESS);
      q[NOW3]=win(a,actor,2,false);
      q[NOW5]=q[NOW3]||win(a,actor,4,false);
      q[NOW_LOSS]=!q[NOW5]&&win(a,actor^1,3,false);
      t.apply(KEEP);
    }
    replies(t,q);
    q[STAY3]=q[STAY5]&&win(t,actor,2,false);
    q[STAY_LOSS]=!q[STAY5]&&win(t,actor^1,3,false);
    q[NEVER_LOSS]=q[STAY_LOSS]||(!q[NEVER5]&&win(t,actor^1,3,true));
  }
};
}

#define FPROOF extern "C" __declspec(dllexport)
FPROOF int joker_cols(){return N;}
FPROOF int joker_proof(const float* params,int start,const u16* line,int length,
                           int* out,int size,long long* nodes) {
  if(start<1 || start>2 || length<0 || length>MAXPLY*2)return -1;
  Rules rule;
  std::memcpy(rule.v,params,sizeof(rule.v));
  if(rule.i(ORDER)!=1 || rule.i(AGAIN)!=0 || rule.i(LIMIT1)>0 || rule.i(LIMIT2)>0
      || rule.i(FREE2)!=0 || rule.i(RIGHT1)!=2 || rule.i(RIGHT2)!=3)return -2;
  State s;
  s.init(&rule,start);
  u16 moves[MAXMOVES];
  for(int i=0;i<length;++i) {
    int n=s.moves(moves);
    if(std::find(moves,moves+n,line[i])==moves+n)return -3;
    s.apply(line[i]);
  }
  if(s.stage!=MOVE || s.mode!=REV || s.phase>2 || !s.mayChange(s.turn,s.phase))return -4;
  int n=s.moves(moves);
  if(n*N>size || size<0 || n<=0)return -5;
  std::fill(out,out+n*N,0);
  Probe p{s.turn};
  for(int i=0;i<n;i++){
    int* q=out+i*N;
    p.inspect(s,moves[i],q);
    if(q[OPTION]<0 || q[SAFE_MOVES]>q[SAFE0] || q[SAFE_SITES]>q[SAFE0_SITES])return -6;
  }
  *nodes=p.nodes;
  return n;
}
