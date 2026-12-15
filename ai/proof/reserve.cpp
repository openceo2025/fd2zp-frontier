// 開いたままの最後の切り札。相手が3手詰みを防ぐなら、以後一度も切らずに勝てるか。
// 規則と3手詰み判定を共有。全応手の石差は種類をまとめたリバーシで厳密に計算する。
#include "force.cpp"

namespace reserve_test {
enum { INDEX, SIDE, NUMBER, EMPTY, ACTION, OPTION, MATE_NOW, COUNT_MOVES, BEST_MARGIN,
       FLOOR, ANSWERS_R, GOOD_DISC, DRAW_DISC, MATE, ESCAPE_R, ESCAPE_MIN,
       SEEN, PASSED, N };
enum { REPLY, DIFF, MOVE_C, REPLIES_C, CHECK, SZ };
constexpr int MAX_EMPTY=8;

int solve(u64 p,u64 q,int a=-65,int b=65) {
  u64 m=revMoves(p,q);
  if(!m) return revMoves(q,p) ? -solve(q,p,-b,-a) : popc(p)-popc(q);
  int z=-65;
  while(m) {
    int k=pop(m);
    u64 f=revFlips(k,p,q);
    int v=-solve(q^f,p|f|bit(k),-b,-a);
    z=std::max(z,v);
    a=std::max(a,v);
    if(a>=b) break;
  }
  return z;
}

bool forced(State next,int &n,bool &check) {
  if(next.stage!=CHANGE || !(next.options(next.turn)&1)) return false;
  next.apply(TO+CHESS);
  return third(next,n,check)==FORCED;
}

bool eligible(const State& s) {
  return s.stage==MOVE && s.phase==2 && s.mode==REV && s.mayChange(s.turn,2)
      && !s.mayChange(s.turn^1,2) && popc(~s.all())<=MAX_EMPTY;
}

// 初手を選び、宣言はしない。以降の全応手を読む。印のない欄も相手が選べる手として残す。
int inspect(const State& s,u16 m,int *row,int *details,int cap) {
  int c=s.turn;
  State t=s;
  t.apply(m);
  if(t.stage==OVER) return t.reason==R_REV ? 0 : -6;
  int n;
  bool check;
  if(t.stage==CHANGE) {
    row[OPTION]=1;
    row[MATE_NOW]=forced(t,n,check);
    t.apply(KEEP);
  }
  if(t.stage!=MOVE || t.turn==c) return -1;
  u16 replies[MAXMOVES],out[MAXMOVES];
  int nr=t.moves(replies);
  if(nr<1 || (details && nr*SZ>cap)) return -2;
  row[ANSWERS_R]=nr;
  row[FLOOR]=row[ESCAPE_MIN]=65;
  for(int j=0;j<nr;j++) {
    State u=t;
    u.apply(replies[j]);
    if(u.stage==CHANGE || (u.stage==OVER ? u.reason!=R_REV : u.turn!=c)) return -3;
    int d=solve(u.occ[c],u.occ[c^1]);
    if(u.stage==OVER && d!=popc(u.occ[c])-popc(u.occ[c^1])) return -4;
    row[FLOOR]=std::min(row[FLOOR],d);
    row[GOOD_DISC]+=d>0;
    row[DRAW_DISC]+=d==0;
    int found=-1;
    n=0; check=false;
    if(u.stage==MOVE) {
      int no=u.moves(out);
      for(int i=0;i<no;i++) {
        State v=u;
        v.apply(out[i]);
        if(forced(v,n,check)) {found=out[i];break;}
      }
    }
    if(found<0) {
      ++row[ESCAPE_R];
      row[ESCAPE_MIN]=std::min(row[ESCAPE_MIN],d);
    } else ++row[MATE];
    if(details) {
      int notes[SZ]={replies[j],d,found,found<0?0:n,found<0?0:int(check)};
      std::memcpy(details+SZ*j,notes,sizeof(notes));
    }
  }
  if(row[FLOOR]!=-solve(t.occ[c^1],t.occ[c])) return -5;
  return nr;
}
}

FAPI int reserve_width() {return reserve_test::N*100+reserve_test::SZ;}
// target<0 なら本譜上の全場面。targetを指定すればその1手に全応手の明細を返す。
FAPI int reserve_scan(const float* params,const u16 *line,int len,int target,int choice,int* output,int size) {
  namespace z=reserve_test;
  Rules r;
  std::memcpy(r.v,params,sizeof(r.v));
  if(r.i(ORDER)!=1 || r.i(RIGHT1)!=2 || r.i(RIGHT2)!=3 || r.i(AGAIN)
     || r.i(CHANGES)!=2 || r.i(FREE2) || r.i(LIMIT1) || r.i(LIMIT2)
     || !r.i(KPASS) || r.v[REVKOMI]!=0 || r.i(CROWN)<1) return -10;
  State s;
  s.init(&r,GO);
  int count=0;
  for(int i=0;i<len;i++) {
    if(s.stage==OVER) return -11;
    u16 actions[MAXMOVES];
    int n=s.moves(actions);
    if(std::find(actions,actions+n,line[i])==actions+n) return -12;
    if(z::eligible(s) && (target<0 || target==i)) {
      int free=popc(~s.all());
      if(s.ply+free*2+4>=MAXPLY) return -13;
      int margin=z::solve(s.occ[s.turn],s.occ[s.turn^1]);
      int best=-65;
      for(int j=0;j<n;j++) {
        const u16 m=actions[j];
        if(target>=0 && choice!=m) continue;
        int row[z::N]={i,s.turn,int(s.phasePly)+1,free,m};
        if(target>=0) return z::inspect(s,m,row,output,size);
        int ok=z::inspect(s,m,row,nullptr,0);
        if(ok<0) return ok;
        if(!ok) {
          State u=s;u.apply(m);
          row[z::FLOOR]=popc(u.occ[s.turn])-popc(u.occ[s.turn^1]);
        }
        best=std::max(best,row[z::FLOOR]);
        row[z::BEST_MARGIN]=margin;
        row[z::COUNT_MOVES]=n;
        bool selected=m==line[i];
        row[z::SEEN]=selected;
        row[z::PASSED]=selected && ok && (!row[z::OPTION] || (i+1<len && line[i+1]==KEEP));
        if((count+1)*z::N>size) return -14;
        std::memcpy(output+z::N*count,row,sizeof(row));
        count++;
      }
      if(margin!=best) return -15;
    }
    s.apply(line[i]);
  }
  if(target>=0 || s.stage!=OVER || s.reason==R_LIMIT) return -16;
  return count;
}
