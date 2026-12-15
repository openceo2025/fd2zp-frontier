// 囲碁からリバーシへ。駒種と王の安全を無視しても枚数で止まる盤を探す。
// 乱数は対局の外でだけ使う。非終局、パスの後でも権利者は変更を試せる。
#include "../engine/rules.hpp"
#include <array>
namespace {
struct Rng {
  u64 v;
  u64 draw(){
    u64 x=(v+=0x9e3779b97f4a7c15ull);
    x=(x^(x>>30))*0xbf58476d1ce4e5b9ull;
    x=(x^(x>>27))*0x94d049bb133111ebull;
    return x^(x>>31);
  }
  int index(int k){return int(draw()%k);}
  u64 pick(u64 bits){
    if(!bits)return 0;
    int i=index(popc(bits));
    while(i-->0)bits&=bits-1;
    return bits&-bits;
  }
};

bool alive(u64 bits,u64 holes){
  for(u64 x=bits;x;) {
    u64 group=flood(x&-x,bits);
    if(!(nb4(group)&holes))return false;
    x&=~group;
  }
  return true;
}

struct Board {
  u64 b,w;
  u64 empty() const {return ~(b|w);}
  bool valid(int locations) const {
    if((b&w) || popc(empty())<locations)return false;
    if(popc(revMoves(b,w))<locations || popc(revMoves(w,b))<locations)return false;
    return alive(b,empty()) && alive(w,empty());
  }
  Board next(int at,bool black) const {
    if(at<0)return *this;
    u64 f=black?revFlips(at,b,w):revFlips(at,w,b);
    if(black)return {b|f|bit(at),w&~f};
    return {b&~f,w|f|bit(at)};
  }
  int end() const {return popc(b)>=popc(w)?33:0;}
  // 極小個数を大きくできても、そこで終局して負ける枝には割り当てない。
  int value() const {
    if(!revMoves(b,w)&&!revMoves(w,b))return end();
    return std::min(popc(b),popc(w));
  }
  int third(int bound) const {
    u64 moves=revMoves(b,w);
    if(!moves)return revMoves(w,b)?std::min(popc(b),popc(w)):end();
    int best=0;
    while(moves){
      auto q=next(pop(moves),true);
      int k=std::min(popc(q.b),popc(q.w));
      if(k<=best && popc(q.b)<popc(q.w))continue;
      best=std::max(best,q.value());
      if(best>=bound)break;
    }
    return best;
  }
  int second() const {
    u64 moves=revMoves(w,b);
    if(!moves)return third(34);
    int limit=33;
    while(moves&&limit){
      auto q=next(pop(moves),false);
      limit=std::min(limit,q.third(limit));
    }
    return limit;
  }
  int score() const {
    u64 moves=revMoves(b,w);
    int best=0,sum=0;
    while(moves){
      auto q=next(pop(moves),true);
      int v=q.second();
      best=std::max(best,v);
      sum+=v;
    }
    return best*4096+sum;
  }
  Board mutate(Rng& r) const {
    std::array<u64,3> g={b,w,empty()};
    for(int n=1+(r.index(5)==0);n--;){
      int from=r.index(3);
      int to=(from+1+r.index(2))%3;
      u64 a=r.pick(g[from]);
      u64 t=r.index(2)?r.pick(g[to]):0;
      g[from]^=a|t;
      g[to]^=a|t;
    }
    return {g[0],g[1]};
  }
};

Board random(Rng& r,int spaces,bool swap){
  int e=spaces+r.index(15),k=2+r.index(10);
  u64 holes=0,me=0;
  while(popc(holes)<e)holes|=bit(r.index(64));
  while(popc(me)<k)me|=bit(r.index(64))&~holes;
  u64 other=~(me|holes);
  return swap?Board{other,me}:Board{me,other};
}
}

extern "C" __declspec(dllexport) int frontier_floor(u64 b,u64 w,int places){
  const Board q{b,w};
  return q.valid(places)?q.score():-1;
}
extern "C" __declspec(dllexport) int frontier_seek(u64 seed,int count,int steps,int spots,
                                                 int swap,u64* info) {
  if(spots<3 || spots>8 || count<1 || count>10000 || steps<1 || steps>100000)return -1;
  Rng r{seed};
  for(int i=0;i<count;i++){
    Board q{};
    int n=0;
    while(!q.valid(spots)) {
      if(++n>250000)return -2;
      q=random(r,spots,swap!=0);
    }
    int initial=q.score(),last=initial,lowest=last;
    Board picked=q;
    int tried=0;
    for(int j=0;j<steps && lowest;j++){
      Board p=q.mutate(r);
      if(!p.valid(spots))continue;
      ++tried;
      int v=p.score();
      if(v<lowest){lowest=v;picked=p;}
      if(v<=last || (v-last<4 && r.index(12)==0) || r.index(157)==0){q=p;last=v;}
    }
    u64* out=info+i*6;
    out[0]=picked.b;
    out[1]=picked.w;
    out[2]=lowest;
    out[3]=initial;
    out[4]=n;
    out[5]=tried;
  }
  return 0;
}

namespace {
// 黒の着手場所ごとに、白が一手で決めるか、黒の唯一の石を
// ポーンで攻撃してパスさせ白の次の手で決める。駒種を選んだばかりの
// マスは白に反転してもポーンとは限らない。
// 攻めているポーンを王に選ぼうとすると両王が隣接する。旧王は新王に選ばなければポーン。
int net(const Board& s,int a,int* end) {
  Board z=s.next(a,true);
  u64 q=revMoves(z.w,z.b);
  if(!q && !revMoves(z.b,z.w) && !z.end())return -1;
  while(q){
    int d=pop(q);
    Board t=z.next(d,false);
    if(revMoves(t.b,t.w))continue;
    u64 last=revMoves(t.w,t.b);
    if(!last && !t.end())return d;
    if(popc(t.b)!=1 || popc(T.pawn[BLACK][lsb(t.b)]&t.w&~bit(a))<1)continue;
    while(last){
      int v=pop(last);
      Board p=t.next(v,false);
      if(!p.end() && !revMoves(p.b,p.w) && !revMoves(p.w,p.b)){
        *end=v; return d;
      }
    }
  }
  return -2;
}

bool ready(const Board& s,int n, int* moves=nullptr){
  if(!s.valid(n))return false;
  u64 a=revMoves(s.b,s.w);
  while(a) {
    int at=pop(a),end=-1;
    int v=net(s,at,&end);
    if(v==-2)return false;
    if(moves) {moves[at*2]=v;moves[at*2+1]=end;}
  }
  return true;
}
}

extern "C" __declspec(dllexport) int frontier_net(u64 b,u64 w,int n,int* moves) {
  std::fill(moves,moves+128,-2);
  return ready({b,w},n,moves);
}
extern "C" __declspec(dllexport) int frontier_reduce(u64 b,u64 w,int n,u64 seed,int count,int rounds,u64* out) {
  if(!ready({b,w},n))return -1;
  Rng r{seed};
  for(int i=0;i<count;i++){
    Board best{b,w},s=best;
    int min=popc(w);
    for(int j=0;j<rounds;j++){
      Board q=s;
      if(r.index(6)==0) q.w|=r.pick(s.empty());
      q.w&=~r.pick(q.w);
      if(r.index(8)==0)q.w&=~r.pick(q.w);
      if(r.index(28)==0)q.w|=r.pick(q.empty());
      if(r.index(12)==0){
        u64 target=r.pick(q.empty());
        q.b=target|(q.b&~r.pick(q.b));
      }
      if(ready(q,n)){
        s=q;
        if(popc(s.w)<min){best=s;min=popc(s.w);}
      }
    }
    out[i*2]=best.b;out[i*2+1]=best.w;
  }
  return 0;
}

namespace {
// パスを使わず同数ずつ打ち、白の最後の着手で黒い連を捕獲できる形を探す。
// 最後の手の直前まで各連に呼吸点があることを調べる。
bool opening(const Board& after,u64 lost,u64& last) {
  u64 edge=nb4(lost)&after.w;
  if(!edge || popc(after.w)!=popc(after.b|lost))return false;
  while(edge){
    u64 closing=edge&-edge;
    edge^=closing;
    u64 space=(after.empty()&~lost)|closing;
    if(alive(after.b|lost,space) && alive(after.w^closing,space)){
      last=closing;
      return true;
    }
  }
  return false;
}
}
extern "C" __declspec(dllexport) int frontier_capture(u64 b,u64 w,int n,u64 seed,int tries,u64* out) {
  if(n<3 || n>8 || !Board{b,w}.valid(n))return -1;
  Rng r{seed};
  int best=63;
  u64 pool=~(b|w|nb4(b));
  for(int i=0;i<tries;i++) {
    int target=popc(w)-popc(b)+r.index(12);
    if(target<1 || target+popc(b)>=best || 2*(target+popc(b))>64)continue;
    u64 a=r.pick(pool);
    while(popc(a)<target){
      u64 adj=nb4(a)&pool&~a;
      if(!adj)break;
      u64 next=r.pick(adj);
      if(r.index(4)!=0){
        auto penalty=[&](u64 x){return popc(nb4(x)&~(a|w));};
        for(int j=0;j<4;j++) {
          u64 v=r.pick(adj);
          if(penalty(v)<penalty(next))next=v;
        }
      }
      a|=next;
    }
    if(popc(a)!=target)continue;
    u64 q=w|(nb4(a)&~a);
    if(popc(q)>target+popc(b))continue;
    while(popc(q)<target+popc(b))q|=r.pick(~(a|q|b));
    Board t{b,q};
    u64 last=0;
    if(ready(t,n) && opening(t,a,last)){
      best=popc(q);
      out[0]=b;
      out[1]=q;
      out[2]=a;
      out[3]=last;
      out[4]=i;
      if(best==popc(w))break;
    }
  }
  return best==63?0:1;
}
