// 実戦を変えず「いま打つ手」を全列挙する。通常版のDLLはそのまま使えるよう、別にビルドする。
// 手を選ぶ前・後の枚数差、23手の待ちと枚数を外した場合の合法性を併記する。
namespace material {
constexpr int DIM=8;
constexpr int INFO=6;

bool survives(State& after, int us) {
  u16 m[MAXMOVES];
  int n=after.moves(m);
  if (after.stage!=MOVE || after.turn==us || after.phase!=3 || !n) return false;
  for(int k=0;k<n;k++) {
    State t=after;
    t.apply(m[k]);
    if(t.stage==OVER && t.winner==(us^1)) return false;
  }
  return true;
}

int examine(const float* ru,int start,const u16* line,int n,int* table) {
  Rules base;
  std::memcpy(base.v,ru,sizeof(base.v));
  Rules loose=base;
  loose.v[HOLD2]=0;
  loose.v[CROWN]=1;
  State s;
  s.init(&base,start);
  int count=0;
  for(int i=0;i<n;i++) {
    u16 m[MAXMOVES];
    const int len=s.moves(m);
    if(std::find(m,m+len,line[i])==m+len) return -(i+1);
    if(s.phase==2 && s.stage==MOVE && s.mayChange(s.turn,2)) {
      const int us=s.turn;
      const int them=us^1;
      int* row=table+count++*(INFO+DIM);
      const float v=observer::side(observer::surface(s,true),us);
      row[0]=s.phasePly+1;
      row[1]=v<=.35f?0:v>=.65f?2:1;
      row[2]=popc(s.occ[us])-popc(s.occ[them]);
      row[3]=us==s.first?1:-1;
      row[4]=i;
      row[5]=len;
      std::fill_n(row+INFO,DIM,0);
      for(int h=0;h<len;h++) {
        State q=s;
        q.ru=&loose;
        q.apply(m[h]);
        if(q.stage!=CHANGE) continue;
        const int own=popc(q.occ[us]), other=popc(q.occ[them]);
        const int cat=own<other?0:own==other?1:2;
        // 0..2 少ない/同じ/多い。3 はβ1の最低枚数条件を維持する対照。
        int mask=(1<<cat) | (s.mode!=REV || std::min(own,other)>=base.i(CROWN)?8:0);
        for(int j=0;j<4;j++) if(mask&(1<<j)) {
          row[INFO+j]|=1;
          if(m[h]==line[i]) row[INFO+j]|=2;
          if(row[INFO+j+4]&1) mask&=~(1<<j);
        }
        if(mask) {
          if(!q.options(us)) return -1000;
          q.apply(TO+(s.mode+1)%3);
          if(q.phase!=3 || q.turn!=them || q.stage!=MOVE) return -1001;
          if(survives(q,us)) {
            for(int j=0;j<4;j++) if(mask&(1<<j)) row[INFO+4+j]=1;
          }
        }
      }
    }
    s.apply(line[i]);
  }
  return s.stage==OVER ? count : -2000;
}
}

API int fr_material(const float* ru,int start,const u16* line,int n,int* table) {
  return material::examine(ru,start,line,n,table);
}
