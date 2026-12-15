// リバーシの石数で勝敗を読み切る。切り返しの再解禁を常に勝ちと扱う方を上界とする。
#include "../engine/rules.hpp"
#include <vector>
#include <utility>
#include <memory>

namespace {
struct Entry {
  u64 a,b;
  int left,low,high,move;
};
constexpr unsigned WIDTH=1<<20;
using Cache=std::vector<Entry>;
struct Search {
  Cache& table;
  long long maxVisits;
  long long visits=0,saved=0;
  bool exhausted=false;
  int solve(u64 a,u64 b,int left,int lo=-2,int hi=2) {
    if(++visits>maxVisits){exhausted=true;return 0;}
    u64 moves=revMoves(a,b);
    if(!moves && !revMoves(b,a))return (popc(a)>popc(b))-(popc(a)<popc(b));
    // 23手目を指し終えた権利者は、仮定上その場で勝利。次の手番からは負け。
    if(left==0)return -1;
    int next=left<0?-1:left-1;
    if(!moves)return -solve(b,a,next,-hi,-lo);
    u64 key=a*0x9e3779b97f4a7c15ull+b*0x94d049bb133111ebull;
    key^=key>>30;
    key*=0xbf58476d1ce4e5b9ull;
    Entry &bucket=table[(key>>23)&(WIDTH-1)];
    int first=-1;
    if(bucket.a==a && bucket.b==b && bucket.left==left){
      saved++;
      if(bucket.low==bucket.high || bucket.low>=hi)return bucket.low;
      if(bucket.high<=lo)return bucket.high;
      lo=std::max(lo,bucket.low);hi=std::min(hi,bucket.high);
      first=bucket.move;
    }
    const int lower=lo,upper=hi;
    const bool sort=popc(~(a|b))>=6;
    struct Child{u64 x,y;int order,k;};
    Child child[64];
    int n=0;
    while(moves) {
      int k=pop(moves);
      u64 f=revFlips(k,a,b);
      u64 x=b^f,y=a|f|bit(k);
      int order=0;
      if(sort){
        const u64 corner=0x8100000000000081ull;
        u64 occ=revMoves(x,y);
        order=popc(occ)+4*popc(occ&corner)-9*!!(bit(k)&corner)-32*(k==first);
      }
      child[n++]={x,y,order,k};
    }
    int best=-2,choice=-1;
    for(int j=0;j<n;j++){
      if(sort){
        int m=j;
        for(int z=j+1;z<n;z++)if(child[z].order<child[m].order)m=z;
        if(m!=j)std::swap(child[m],child[j]);
      }
      auto &p=child[j];
      int y=-solve(p.x,p.y,next,-hi,-lo);
      if(exhausted)return 0;
      if(y>best){best=y;choice=p.k;}
      if(y>lo)lo=y;
      if(lo>=hi || best==1)break;
    }
    int x=best>=upper?best:best<=lower?-1:best;
    int y=best<=lower?best:best>=upper?1:best;
    bucket={a,b,left,x,y,choice};
    return best;
  }
};
}

extern "C" __declspec(dllexport)
int bound_disc(u64 player,u64 other,int depth,long long limit,long long* data){
  if((player&other)||!revMoves(player,other)||popc(~(player|other))>24||
     (depth!=-1 && (depth<1||depth>47||!(depth%2)))||limit<1)return -1;
  Cache table(WIDTH);
  u64 moves=revMoves(player,other);
  int count=0;
  while(moves){
    int k=pop(moves);
    u64 f=revFlips(k,player,other);
    Search s{table,limit};
    int score=-s.solve(other^f,player|f|bit(k),depth<0?-1:depth-1);
    auto row=data+count++*4;
    row[0]=k;row[1]=s.exhausted?-2:score;row[2]=s.visits;row[3]=s.saved;
  }
  return count;
}
