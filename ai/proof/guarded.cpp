// Rで宣言できるたびに通常の王、王手なしで次の王、見送りを選択できる。
// 直後の詰みを避けてチェスへ > Rで非敗 > その他の順で2,1,0点。全手番の最大最小。
#include "regent.cpp"
#include <vector>
namespace guarded {
struct Bounds {int lo,hi;};
constexpr int FULL=130, CAPACITY=1<<17;
struct Stored {
  // ハッシュは置き場のみ。宣言前のRで、盤・手番・手数・残数・直前の手等を全て照合。
  unsigned char bytes[offsetof(State,hist)];
  int stamp=0;
  Bounds result;
};
struct Layer {
  State after;
  u16 moves[MAXMOVES],live[MAXMOVES];
  int cost[MAXMOVES];
};
struct Test {
  regent::Query choice;
  int owner,depth,left,stamp=0;
  long long hits,replaced;
  std::vector<Stored> memo;
  std::vector<Layer> layers;
  bool second;
  Test():memo(CAPACITY),layers(FULL){}
  static int key(const State& s){
    u64 h=s.ghash^(s.kind[pK]*0x9e3779b97f4a7c15ull)^((s.last+1ull)*0xa0761d6478bd642full);
    return (int)((h^(h>>32))&(CAPACITY-1));
  }
  Bounds ended(const State& s) {
    if(s.reason==R_LIMIT)return {0,2};
    if(s.reason!=R_REV)choice.valid=false;
    int b=(s.winner==owner||s.winner==2)?1:0;
    return {b,b};
  }
  bool good(const State& s) {
    if(s.stage!=CHANGE)return false;
    if(s.turn!=owner||s.mode!=REV)choice.valid=false;
    State base=s;
    base.apply(TO+CHESS);
    if(base.mode!=CHESS||base.stage!=MOVE||base.turn==owner){choice.valid=false;return false;}
    if(!finish(base,owner^1))return true;
    if(!second)return false;
    State alt;
    if(!choice.alternative(s,base,alt)||alt.inCheck(owner^1))return false;
    if(finish(alt,owner^1))return false;
    replaced++;
    return true;
  }
  int score(const State& s,u16 m,bool own) const {
    if(m==PASS)return 0;
    u64 a=s.occ[s.turn],b=s.occ[s.turn^1];
    int x=m&63;
    u64 f=revFlips(x,a,b);
    if(own)return popc(f);
    // 妨害する側が先に相手の宣言機会を狭める手を読むだけ。実際の合法性は apply で検査。
    u64 my=a|bit(x)|f,his=b&~f;
    u64 places=revMoves(his,my);
    int q=0;
    int d=popc(his)-popc(my);
    for(u64 w=places;w;){
      int k=popc(revFlips(pop(w),his,my));
      if(k==1||d+1+2*k<=0)q++;
    }
    return 256*q+2*popc(places)+popc(f);
  }
  Bounds calculate(const State& s,int n){
    const bool own=s.turn==owner;
    Layer& w=layers[n];
    int count=s.moves(w.moves),live=0;
    if(count<1){choice.valid=false;return {0,2};}
    int lo=own?0:2, hi=lo;
    auto merge=[&](Bounds v){
      if(own){lo=std::max(lo,v.lo);hi=std::max(hi,v.hi);}
      else {lo=std::min(lo,v.lo);hi=std::min(hi,v.hi);}
    };
    for(int i=0;i<count;i++){
      int c=score(s,w.moves[i],own),j=live;
      if(own && n>=2) {
        if(!left)return {lo,2};
        left--;
        w.after=s;
        w.after.apply(w.moves[i]);
        if(w.after.stage==OVER) {merge(ended(w.after));continue;}
        if(good(w.after))return {2,2};
        if(n+1==depth)continue;
      }
      while(j && w.cost[j-1]>c){
        w.cost[j]=w.cost[j-1];w.live[j]=w.live[j-1];j--;
      }
      w.cost[j]=c;
      w.live[j]=w.moves[i];
      live++;
    }
    for(int i=0;i<live;i++){
      if(!left)return own?Bounds{lo,2}:Bounds{0,hi};
      --left;
      w.after=s;
      w.after.apply(w.live[i]);
      if(w.after.stage==OVER)merge(ended(w.after));
      else{
        if(w.after.stage==CHANGE) {
          if(!own||n<2)choice.valid=false;
          w.after.apply(KEEP);
        }
        merge(solve(w.after,n+1));
      }
      if((own&&lo==2)||(!own&&!hi))break;
    }
    return {lo,hi};
  }
  Bounds solve(const State& s,int n){
    if(n>=depth)return {0,depth==FULL?2:0};
    if(s.stage!=MOVE||s.phasePly!=n||s.mode!=REV||s.turn!=(owner^(n&1))||s.nh){
      choice.valid=false;return {0,2};
    }
    auto& f=memo[key(s)];
    if(f.stamp==stamp&&!std::memcmp(f.bytes,&s,sizeof f.bytes)){hits++;return f.result;}
    Bounds r=calculate(s,n);
    if(r.lo==r.hi){
      f.stamp=stamp;
      std::memcpy(f.bytes,&s,sizeof f.bytes);
      f.result=r;
    }
    return r;
  }
  int run(const State& s,int budget,int enabled,long long* out){
    choice.valid=true;
    choice.owner=owner=s.turn;
    second=enabled!=0;
    int secure=0;
    for(int d:{3,5,7,9,11,15,23,FULL}){
      stamp++;
      depth=d;
      hits=0;replaced=0;
      left=budget;
      auto r=secure==2?Bounds{2,2}:solve(s,0);
      if(!choice.valid||r.lo>r.hi||r.hi<secure)return -5;
      secure=std::max(secure,r.lo);
      *out++=secure;*out++=r.hi;*out++=budget-left;
      *out++=hits;*out++=replaced;
    }
    return 1;
  }
};
}
extern "C" __declspec(dllexport) int guarded_solve(const float* params,const u16* line,int len,
                                                  int budget,int enabled,long long* out){
  if(len<1||len>=MAXPLY*2||budget<1||budget>20000000||(enabled!=0&&enabled!=1))return -1;
  Rules ru;
  std::memcpy(ru.v,params,sizeof ru.v);
  int x=ru.i(RESPONSE);
  if((x!=-303&&x!=-403&&x!=-603)||ru.i(ORDER)!=1||ru.i(KPASS)!=1||ru.i(RIGHT2)!=3||
     ru.i(CROWN)!=13||ru.i(HOLD2)!=23||ru.i(LIMIT2)||ru.i(SPARK)||ru.i(HEIRS)||
     ru.i(CHANGES)!=2||ru.i(AGAIN))return -2;
  State s;s.init(&ru,GO);
  u16 moves[MAXMOVES];
  for(int i=0;i<len;i++){
    if(s.stage==OVER)return -3;
    int z=s.moves(moves);
    if(std::find(moves,moves+z,line[i])==moves+z)return -3;
    s.apply(line[i]);
  }
  if(s.phase!=2||s.mode!=REV||s.phasePly||s.turn==s.by||s.stage!=MOVE||s.ply+132>=MAXPLY)return -4;
  thread_local guarded::Test test;
  return test.run(s,budget,enabled,out);
}
