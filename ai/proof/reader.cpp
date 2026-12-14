// 学習や定跡を使わない、候補を少数に絞った読み手。独立の評価関数で変更権も同時に読む。
// 0手は宣言前の比較専用。着手と続く宣言は合わせて1手。
#include "../engine/rules.hpp"

namespace shortread {
constexpr int MATE=30000, INF=40000, LIMIT=24;
struct Action {
  int move=-1,after=-1,rough=0,score=0;
};
struct Options {
  Action a[LIMIT*2];
  int n=0;
};

int chess(const State& s,int c) {
  // 駒得、利き、守りのない駒、王の周囲、ポーンの進み。得点に変換する前の単位はポーンの1/100。
  const int value[]={0,930,500,335,320,100};
  const auto own=s.occ[c],enemy=s.occ[c^1],full=own|enemy;
  const auto zone=T.king[s.kingSq(c^1)];
  int score=s.inCheck(c)?-60:0;
  for(int kind=1;kind<=5;++kind) {
    for(u64 a=s.kind[kind]&own;a;) {
      int i=pop(a),v=value[kind];
      u64 reach=0;
      if(kind==pP) {
        int rank=c?7-(i>>3):i>>3;
        reach=T.pawn[c][i];
        v+=rank<7?std::max(0,rank-1)*std::max(0,rank-1)*2:0;
      } else if(kind==pN)reach=T.knight[i];
      else {
        if(kind==pQ||kind==pR) reach|=rookAtt(i,full);
        if(kind==pQ||kind==pB) reach|=bishAtt(i,full);
      }
      score+=v+4*popc(reach&~own)+10*popc(reach&zone);
      if(attackedBy(s.occ,s.kind,i,c^1) && !attackedBy(s.occ,s.kind,i,c))
        score-=v*(s.turn==c?1:3)/8;
    }
  }
  return score;
}

int go(const State& s,int c) {
  const auto own=s.occ[c],enemy=s.occ[c^1],empty=~s.all();
  int score=100*popc(own);
  if(c==WHITE)score+=int(s.forWhite(s.ru->v[KOMI])*100);
  score+=9*popc(nb4(own)&empty&~nb4(enemy));
  for(u64 b=own;b;) {
    u64 g=flood(b&-b,own);
    b&=~g;
    int stones=popc(g),liberties=popc(nb4(g)&empty);
    if(liberties==1)score-=stones*(s.turn==c?66:153);
    if(liberties==2)score-=17*stones;
    score+=4*std::min(5,liberties);
  }
  // 初手1個で残り全てを地と評価しない。終局時には通常の面積を正確に数える。
  for(u64 b=empty;b;) {
    u64 g=flood(b&-b,empty),rim=nb4(g);
    b&=~g;
    if((rim&own) && !(rim&enemy)) {
      int size=popc(g);
      if(size<=10) score+=size*(size<=3?95:68);
    }
  }
  return score;
}

int reversi(const State& s,int c) {
  u64 mine=s.occ[c],his=s.occ[c^1],empty=~s.all();
  u64 corners=0x8100000000000081ull,unsafe=0;
  for(u64 b=empty&corners;b;)unsafe|=T.king[pop(b)];
  int discs=popc(mine),remaining=popc(empty);
  int mobility=popc(revMoves(mine,his));
  int komi=c==WHITE?int(100*s.forWhite(s.ru->v[REVKOMI])):0;
  int middle=880*popc(mine&corners)-148*popc(mine&unsafe)+124*mobility
              -26*popc(nb4(empty)&mine)+12*discs;
  int weight=std::clamp(remaining,0,14);
  return (weight*middle+(14-weight)*(discs*100+komi))/14;
}

int leaf(const State& s,int c) {
  if(s.stage==OVER)return s.winner==2?0:s.winner==c?MATE:-MATE;
  int v,d;
  if(s.mode==CHESS) {
    v=chess(s,c)-chess(s,c^1);
    d=435;
  } else if(s.mode==GO) {
    v=go(s,c)-go(s,c^1);
    d=720;
  } else {
    v=reversi(s,c)-reversi(s,c^1);
    d=920;
  }
  int held=0;
  if(!s.fixed())held=int(s.mayChange(c,s.phase))-int(s.mayChange(c^1,s.phase));
  return 9000*v/(d+std::abs(v))+850*held;
}

void play(State& s,const Action& a) {
  if(a.move>=0)s.apply((u16)a.move);
  if(a.after>=0)s.apply((u16)a.after);
}

bool samePlace(const Action& a,const Action& b) {
  if(a.after!=b.after || a.move<0 || b.move<0)return false;
  return isPlace((u16)a.move) && isPlace((u16)b.move) && (a.move&63)==(b.move&63);
}

struct Reader {
  int width;
  int visited=0;
  void insert(Options& out,Action t,int cap) {
    if(out.n==cap && t.rough<=out.a[out.n-1].rough)return;
    int k=out.n;
    for(int i=0;i<out.n;i++) {
      if(samePlace(out.a[i],t)) {
        if(t.rough<=out.a[i].rough)return;
        k=i;
        break;
      }
    }
    if(k==out.n) {
      if(k==cap)--k;
      else out.n++;
    }
    while(k>0&&out.a[k-1].rough<t.rough) {
      out.a[k]=out.a[k-1];
      --k;
    }
    out.a[k]=t;
  }
  // 種類の影響が表れる前でも、将来のチェスで自分の駒が働く場所を同評価のとき優先。
  int latent(const State& s,u16 m) {
    if(!isPlace(m) || !s.chessAhead())return 0;
    int k=(m>>6)&7,i=m&63;
    if(k==pK)return (T.king[i]&s.occ[s.turn^1])?-20:2;
    if(k==pP)return 1;
    u64 reach=k==pN?T.knight[i]:0;
    if(k==pQ||k==pR)reach|=rookAtt(i,s.all());
    if(k==pQ||k==pB)reach|=bishAtt(i,s.all());
    return popc(reach&~s.occ[s.turn])-(k==pQ?10:k==pR?7:4);
  }
  Options order(const State& s,bool root) {
    Options hold,fire;
    int cap=root?width:std::max(2,(width+1)/2);
    int actor=s.turn;
    u16 list[MAXMOVES];
    int n=s.moves(list);
    if(s.stage==CHANGE) {
      for(int j=0;j<n;++j) {
        State t=s;
        t.apply(list[j]);
        ++visited;
        insert(list[j]==KEEP?hold:fire,{-1,int(list[j]),leaf(t,actor)},cap);
      }
    } else {
      // 同じマスに置く異なる種類でその時点の評価が同じなら、後で使う種類の優先度で選べる。
      for(int i=0;i<n;i++) {
        u16 m=list[i];
        State t=s;
        t.apply(m);
        bool optional=false;
        if(t.stage==CHANGE) {
          u16 change[4];
          int k=t.moves(change);
          for(int j=0;j<k;j++) {
            if(change[j]==KEEP) { optional=true; continue; }
            State u=t;
            u.apply(change[j]);
            ++visited;
            insert(fire,{int(m),int(change[j]),leaf(u,actor)},cap);
          }
          if(!optional)continue;
          t.apply(KEEP);
        }
        ++visited;
        int q=leaf(t,actor);
        if(t.stage!=OVER && s.mode!=CHESS)q+=latent(s,m);
        insert(hold,{int(m),optional?int(KEEP):-1,q},cap);
      }
    }
    for(int j=0;j<fire.n;j++)hold.a[hold.n++]=fire.a[j];
    std::sort(hold.a,hold.a+hold.n,[](const Action& x,const Action& y){
      if(x.rough!=y.rough)return x.rough>y.rough;
      if(x.move!=y.move)return x.move<y.move;
      return x.after<y.after;
    });
    return hold;
  }
  int search(const State& s,int depth,int alpha,int beta) {
    if(depth==0 || s.stage==OVER)return leaf(s,s.turn);
    auto list=order(s,false);
    int top=-INF;
    for(int i=0;i<list.n;i++) {
      State t=s;
      play(t,list.a[i]);
      int q=(depth==1||t.stage==OVER)?leaf(t,s.turn)
        :t.turn==s.turn?search(t,depth-1,alpha,beta):-search(t,depth-1,-beta,-alpha);
      top=std::max(top,q);
      alpha=std::max(q,alpha);
      if(alpha>=beta)break;
    }
    return top;
  }
  Options evaluate(const State& s,int depth) {
    // 宣言ノード単独の検査では、いま指した一手を深さから引かない。
    auto q=order(s,true);
    depth-=s.stage==MOVE;
    for(int i=0;i<q.n;++i) {
      State t=s;
      play(t,q.a[i]);
      int v=depth==0||t.stage==OVER?leaf(t,s.turn):search(t,depth,-INF,INF)*(s.turn==t.turn?1:-1);
      q.a[i].score=v;
    }
    std::stable_sort(q.a,q.a+q.n,[](const Action& x,const Action& y){
      if(x.score!=y.score)return x.score>y.score;
      // 任意宣言で全く同じなら温存。
      if(x.move==-1 && y.move==-1)return x.after<y.after;
      return x.rough>y.rough;
    });
    return q;
  }
};

bool load(State& s,const Rules* rule,int start,const u16* line,int len) {
  if(start<0||start>2||len<0||len>MAXPLY*2)return false;
  s.init(rule,start);
  u16 legal[MAXMOVES];
  for(int j=0;j<len;j++){
    int n=s.moves(legal);
    if(std::find(legal,legal+n,line[j])==legal+n)return false;
    s.apply(line[j]);
  }
  return true;
}
}

#define READAPI extern "C" __declspec(dllexport)
READAPI int reader_rank(const float* param,int start,const u16* line,int len,int depth,int width,int* out,int size) {
  using namespace shortread;
  if(depth<0||depth>6||width<2||width>LIMIT)return -1;
  Rules rule;
  std::memcpy(rule.v,param,sizeof(rule.v));
  State s;
  if(!load(s,&rule,start,line,len)||s.stage==OVER||(!depth && s.stage!=CHANGE))return -2;
  Reader r{width};
  auto list=r.evaluate(s,depth);
  if(!list.n||4*list.n+1>size)return -3;
  *out++=r.visited;
  for(int i=0;i<list.n;++i) {
    auto a=list.a[i];
    *out++=a.move; *out++=a.after; *out++=a.rough; *out++=a.score;
  }
  return list.n;
}

READAPI int reader_match(const float* param,int start,const u16* line,int len,int first,int second,int width,
                         int varied,unsigned seed,int* out,int size) {
  using namespace shortread;
  if(first<1||first>5||second<1||second>5||width<2||width>LIMIT||!seed)return -1;
  Rules rule;
  std::memcpy(rule.v,param,sizeof(rule.v));
  State s;
  if(!load(s,&rule,start,line,len)||s.stage!=MOVE)return -2;
  int n=0;
  long long work=0;
  while(s.stage!=OVER) {
    if(s.stage!=MOVE)return -3;
    Reader r{width};
    auto list=r.evaluate(s,s.turn==s.first?first:second);
    if(!list.n || n+10>size)return -4;
    int best=0;
    if(s.ply<varied) {
      int highest=-INF;
      for(int i=0;i<list.n;i++) {
        seed^=seed<<13; seed^=seed>>17; seed^=seed<<5;
        int priority=list.a[i].score+int(seed%1801)-900;
        if(priority>highest){best=i;highest=priority;}
      }
    }
    auto a=list.a[best];
    out[8+n++]=a.move;
    if(a.after>=0)out[8+n++]=a.after;
    play(s,a);
    work+=r.visited;
  }
  out[0]=s.winner;out[1]=s.reason;out[2]=s.ply;out[3]=s.mode;
  out[4]=s.phase;out[5]=s.len[0];out[6]=s.len[1];out[7]=(int)std::min(work,2147483647LL);
  return n;
}
