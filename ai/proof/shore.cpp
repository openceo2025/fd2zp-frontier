// 空きがあっても、3手以内にリバーシで勝ちを強制できる囲碁の手。
// 初回自由・双方4か所以上、2回目は3手目以降、ポーン無限。石数と合法マスだけをまとめて読む。
#include "../engine/rules.hpp"
#include <array>

namespace {
struct Stones {
  u64 a,b; // 手番、相手
  Stones put(int square) const {
    const u64 x=revFlips(square,a,b);
    return {b & ~x,a | x | bit(square)};
  }
  bool lost() const { return popc(a)<popc(b); }
};

// 変更した側が勝つか。両者打てずなら直前に終局。片方だけなら自動ではなく1手のパス。
bool finish(Stones s,int left,bool actor) {
  u64 x=revMoves(s.a,s.b);
  if(!x && !revMoves(s.b,s.a))return actor ? s.lost():popc(s.a)>popc(s.b);
  if(!left)return false;
  if(!x)return finish({s.b,s.a},left-1,!actor);
  // actor=true はこれから指すのが権利を持つ側（宣言の相手）。1手でも脱出があれば失敗。
  while(x) {
    int sq=pop(x);
    if(finish(s.put(sq),left-1,!actor)!=actor)return !actor;
  }
  return actor;
}

int idx(u16 m){return m==PASS?64:m&63;}
int width(const State& t) {
  return std::min(popc(revMoves(t.occ[0],t.occ[1])),popc(revMoves(t.occ[1],t.occ[0])));
}
bool won(const State& t,int c) {
  return t.stage!=OVER && t.ply<=MAXPLY-3 &&
    finish({t.occ[c^1],t.occ[c]},3,true);
}
bool danger(const State& s,int low) {
  u16 moves[MAXMOVES];
  int count=s.moves(moves),last=-1;
  for(int i=0;i<count;i++) {
    const int k=idx(moves[i]);
    if(last==k)continue;
    last=k;
    State t=s;
    t.apply(moves[i]);
    if(t.stage==CHANGE && width(t)>=low && won(t,s.turn))return true;
  }
  return false;
}
enum { PLY, SIDE, SITES, OFFER, WINS, EX, WIDTH, ACTUAL, CHOSEN, THRESHOLD, PRE, NALT, SAFE_ALT,
       PREEMPT, ENDGAME, EMPTY, SIZE };
void defend(const State& s,int low,int* z) {
  z[PRE]=1;
  u16 moves[MAXMOVES];
  int n=s.moves(moves),last=-1;
  for(int i=0;i<n;i++) {
    int k=idx(moves[i]);
    if(last==k)continue;
    last=k;
    ++z[NALT];
    State t=s;
    t.apply(moves[i]);
    if(t.stage==OVER){++z[ENDGAME];continue;}
    if(t.stage==CHANGE) {
      if(width(t)>=low)++z[PREEMPT];
      t.apply(KEEP);
    }
    if(!danger(t,low))++z[SAFE_ALT];
  }
}
}

extern "C" __declspec(dllexport) int shore_width(){return SIZE;}
extern "C" __declspec(dllexport) int shore(const float* rule,const u16* line,int n,int* out,int size) {
  Rules ru;
  std::memcpy(ru.v,rule,sizeof ru.v);
  if (ru.i(SAFE)!=5 || !ru.i(KPASS) || ru.i(ORDER)!=1 || ru.i(CHANGES)!=2 || ru.i(AGAIN) ||
      ru.i(HOLD1) || ru.i(LIMIT1) || ru.i(RIGHT1)!=2 || ru.i(RIGHT2)!=3 || ru.i(HOLD2)<3 ||
      ru.i(SPARK)||ru.v[REVKOMI]!=0)return -1;
  State s,prev;
  s.init(&ru,GO);
  bool prior=false;
  int count=0;
  for(int j=0;j<n;j++) {
    u16 move=line[j];
    if(move==KEEP)continue;
    if(move==TO+REV)break;
    if(s.stage!=MOVE || s.mode!=GO)return -2;
    u16 moves[MAXMOVES];
    int num=s.moves(moves);
    if(std::find(moves,moves+num,move)==moves+num)return -3;
    int z[4][SIZE]={};
    int last=-1;
    for(int i=0;i<num;i++) {
      int k=idx(moves[i]);
      if(k==last)continue;
      last=k;
      State t=s;
      t.apply(moves[i]);
      int w=t.stage==CHANGE?width(t):0;
      bool win=w>=4&&won(t,s.turn);
      for(int h=0;h<4;h++) {
        auto a=z[h];
        ++a[SITES];
        if(w<4+h)continue;
        ++a[OFFER];
        if(!win)continue;
        ++a[WINS];
        if(w>a[WIDTH] || k==idx(move)) {
          if(!a[CHOSEN]) {
            a[EX]=k==idx(move)?move:moves[i];
            a[WIDTH]=w;
            a[EMPTY]=popc(~t.all());
          }
        }
        if(k==idx(move)) {
          a[CHOSEN]=1;
          a[ACTUAL]=j+1<n && line[j+1]==TO+REV;
        }
      }
    }
    for(int h=0;h<4;h++) {
      int* a=z[h];
      a[PLY]=s.ply+1;
      a[SIDE]=s.turn;
      a[THRESHOLD]=4+h;
      if(a[WINS] && prior)defend(prev,4+h,a);
      if((count+1)*SIZE>size)return -4;
      std::memcpy(out+SIZE*count,a,sizeof(z[h]));
      ++count;
    }
    prev=s;
    prior=true;
    s.apply(move);
    if(s.stage==CHANGE)s.apply(KEEP);
  }
  return count;
}
