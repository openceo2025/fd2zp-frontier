// 変更を宣言した側だけ、自分の王にする駒を次の合法候補にできる場合。
// 通常の王にしておく手も残す。相手の王は、自分の王を選んだ後に従来どおり継承。
#include "force.cpp"
#include <array>
namespace regent {
enum Setting { E3, ONE, PLUS, OPEN, TYPES };
enum Feature { SAFE, WIN, MATE, TIGHT, EXISTS, MOVE_SAFE, MOVE_WIN, MOVE_TIGHT, NF };
enum Work { FIRST,SECOND,THIRD,LEGAL,ALTERNATE,ONLY_OTHER,ONLY_MATE,NW };
constexpr int PAIRS=TYPES*2, ALL=(1<<PAIRS)-1;
constexpr int BOTH=3;
struct Query {
  std::array<std::array<int,NF>,PAIRS> stats{};
  std::array<int,NW> work{};
  bool valid=true;
  int owner;

  int squares(const State& s,int c,int* list) {
    int n=0;
    for(u64 x:{s.occ[c]&s.kind[pK],s.occ[c]&~s.kind[pK]}){
      for(int a=0;a<8;a++){
        int base=(c?7-a:a)*8;
        for(int col:{4,3,5,2,6,1,7,0})
          if(x&bit(base+col))list[n++]=base+col;
      }
    }
    return n;
  }
  bool alternative(const State& s,const State& regular,State& other) {
    int a[64],b[64];
    int na=squares(s,owner,a), nb=squares(s,owner^1,b);
    // 同じ王位置で相手の王だけを都合よく替えることはできない。
    int active=regular.kingSq(owner),index=0;
    while(index<na && a[index]!=active)++index;
    if(index==na){valid=false;return false;}
    for(int i=index+1;i<na;i++)for(int j=0;j<nb;j++){
      if(T.king[a[i]]&bit(b[j]))continue;
      u64 mask=bit(a[i])|bit(b[j]);
      State v=s;
      v.kind[pP]|=v.kind[pK];
      v.kind[pK]=mask;
      for(int k=1;k<6;k++)v.kind[k]&=~mask;
      if(!v.chessOk(owner))continue;
      v.apply(TO+CHESS);
      if(v.stage!=MOVE||v.turn==owner||v.mode!=CHESS ||
         v.kingSq(owner)!=a[i]||v.kingSq(owner^1)!=b[j])valid=false;
      other=v;
      return true;
    }
    return false;
  }

  // 各ビットは「3手目の手を選べるか」。初手ごとに全ての相手の手との共通部分を取る。
  struct Value {int safe=0,won=0,mate=0;};
  Value attack(const State& s){
    Value v;
    if(s.stage==OVER){
      if(s.reason!=R_REV)valid=false;
      if(s.winner==owner)v.won=ALL;
      return v;
    }
    if(s.turn!=owner||s.mode!=REV||s.stage!=MOVE){valid=false;return v;}
    u16 m[MAXMOVES];
    int n=s.moves(m);
    if(!n)valid=false;
    for(int i=0;i<n;i++){
      State t=s;
      t.apply(m[i]);
      work[THIRD]++;
      if(t.stage==OVER){
        if(t.reason!=R_REV)valid=false;
        if(t.winner==owner)v.won=ALL;
        continue;
      }
      if(t.stage!=CHANGE)continue;
      bool e=popc(t.occ[owner])<=popc(t.occ[owner^1]), one=t.taken==1;
      int allowed=(e?BOTH<<(2*E3):0)|(one?BOTH<<(2*ONE):0)|
                  (e||one?BOTH<<(2*PLUS):0)|(BOTH<<(2*OPEN));
      State base=t,alt;
      base.apply(TO+CHESS);
      if(base.stage!=MOVE||base.turn==owner||base.mode!=CHESS){valid=false;return v;}
      ++work[LEGAL];
      int count=0;bool check;
      bool wins=third(base,count,check)==FORCED;
      bool free=wins||!finish(base,owner^1);
      if(free)v.safe|=allowed;
      if(wins)v.mate|=allowed;
      if(alternative(t,base,alt)){
        ++work[ALTERNATE];
        bool mate=third(alt,count,check)==FORCED;
        bool escape=mate||!finish(alt,owner^1);
        if(escape&&!free)++work[ONLY_OTHER];
        if(mate&&!wins)++work[ONLY_MATE];
        if(escape)v.safe|=allowed&0xaa;
        if(mate)v.mate|=allowed&0xaa;
      }
    }
    v.won|=v.mate;
    return v;
  }

  int solve(const State& start,int* out){
    owner=start.turn;
    u16 a[MAXMOVES],b[MAXMOVES];
    int n=start.moves(a);
    if(n<1)return -5;
    work[FIRST]=n;
    for(int i=0;i<n;i++){
      State s=start;
      s.apply(a[i]);
      Value v{ALL,ALL,ALL};
      u64 places=0,escape[PAIRS]{};
      int any=0;
      if(s.stage==OVER){
        if(s.reason!=R_REV)valid=false;
        v={0,s.winner==owner?ALL:0,0};any=v.won;
      } else {
        if(s.stage!=MOVE || s.turn==owner)return -6;
        int q=s.moves(b);
        if(q<1)return -7;
        for(int j=0;j<q;j++){
          State t=s;
          t.apply(b[j]);
          ++work[SECOND];
          auto value=attack(t);
          if(!valid)return -8;
          v.safe&=value.safe;v.won&=value.won;v.mate&=value.mate;any|=value.won;
          if(b[j]!=PASS){
            places|=bit(b[j]&63);
            for(int k=0;k<PAIRS;k++)if(!(value.won>>k&1))escape[k]|=bit(b[j]&63);
          }
        }
      }
      for(int k=0;k<PAIRS;k++){
        auto& r=stats[k];
        if((v.safe>>k&1)&&++r[SAFE]==1)r[MOVE_SAFE]=a[i];
        if((v.won>>k&1)&&++r[WIN]==1)r[MOVE_WIN]=a[i];
        if(v.mate>>k&1)++r[MATE];
        if(popc(places)>1&&popc(escape[k])==1&&++r[TIGHT]==1)r[MOVE_TIGHT]=a[i];
        if(any>>k&1)++r[EXISTS];
      }
    }
    for(const auto& r:stats)out=std::copy(r.begin(),r.end(),out);
    std::copy(work.begin(),work.end(),out);
    return valid?1:-9;
  }
};
}
extern "C" __declspec(dllexport) int regent_size(){return regent::PAIRS*regent::NF+regent::NW;}
extern "C" __declspec(dllexport) int regent_solve(const float* params,const u16* line,int len,int* out){
  if(len<1||len>=MAXPLY*2)return -1;
  Rules ru;
  std::memcpy(ru.v,params,sizeof ru.v);
  if(ru.i(RESPONSE)!=-303||ru.i(ORDER)!=1||ru.i(KPASS)!=1||ru.i(RIGHT2)!=3||
     ru.i(CROWN)!=13||ru.i(HOLD2)!=23||ru.i(LIMIT2)||ru.i(SPARK)||ru.i(HEIRS))return -2;
  State s;s.init(&ru,GO);
  u16 m[MAXMOVES];
  for(int i=0;i<len;i++){
    if(s.stage==OVER)return -3;
    int n=s.moves(m);
    if(std::find(m,m+n,line[i])==m+n)return -3;
    s.apply(line[i]);
  }
  if(s.phase!=2||s.mode!=REV||s.phasePly||s.turn==s.by||s.stage!=MOVE||s.ply+5>=MAXPLY)return -4;
  return regent::Query().solve(s,out);
}
