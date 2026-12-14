// 感想を予測するための、説明できる小さい読み手。強いAIの勝率や人の心理を表す値ではない。
// api.cpp の Box、ルール、利きの計算だけを利用。教師や学習済みネットを使わない。
#pragma once

namespace observer {

constexpr int VIEW = 18, PROBE = 26;

inline float side(float white, int c) { return c ? 1-white : white; }
inline float perspective(float signedValue) { return .5f + .5f * std::tanh(signedValue); }

inline float surface(const State& s, bool positional) {
  if (s.stage==OVER) return s.winner==2 ? .5f : s.winner==WHITE ? 1.f : 0.f;
  auto diff = [&](u64 area) { return popc(area & s.occ[0]) - popc(area & s.occ[1]); };
  if (s.mode==CHESS) {
    int value[6] = {0,9,5,3,3,1};
    float mat=0;
    for (int k=1;k<6;k++) mat += value[k]*diff(s.kind[k]);
    if (positional) {
      const u64 w=attacks(s,0), b=attacks(s,1);
      for (int k=1;k<6;k++) {
        mat += .42f*value[k]*(popc(s.kind[k]&s.occ[1]&w&~b)-popc(s.kind[k]&s.occ[0]&b&~w));
      }
      mat += .7f*(s.inCheck(1)-s.inCheck(0));
    }
    return perspective(mat/4.5f);
  }
  if (s.mode==GO) {
    float points[2];
    s.countGo(points);
    float material=diff(s.all())+s.forWhite(s.ru->v[KOMI]);
    if (positional) {
      float territory=points[0]-points[1]-material, risk=0;
      for (int c=0;c<2;c++)
        for (u64 b=s.occ[c];b;) {
          u64 gr=flood(b&-b,s.occ[c]);
          b &= ~gr;
          int lib=popc(nb4(gr)&~s.all());
          risk += (c ? 1.f : -1.f)*(lib==1 ? .9f : lib==2 ? .25f : 0.f)*popc(gr);
        }
      if (s.occ[0] && s.occ[1]) material += .8f*territory;
      material += risk;
    }
    return perspective(material/9.f);
  }
  float d=diff(s.all()), komi=s.forWhite(s.ru->v[REVKOMI]);
  if (!positional) return perspective((d+komi)/15.f);
  int mobility=popc(revMoves(s.occ[0],s.occ[1]))-popc(revMoves(s.occ[1],s.occ[0]));
  int corners=diff(0x8100000000000081ull);
  float end=std::clamp((popc(s.all())-48)/16.f,0.f,1.f);
  return perspective(((.1f+.9f*end)*d + (1-end)*(1.25f*mobility+8*corners)+komi)/13.f);
}

// 選択肢を水増ししない。配置駒の記号だけが違う手は同じ場所を1回だけ数える。
// 昇格駒違いも同じ移動を1回にまとめる。読む手を選ぶときは宣言の可能性も含める。
inline int group(u16 m) {
  if (isPlace(m)) return m&63;
  if (m==PASS) return 64;
  return m&4095;
}
inline float best(float a, float b, int who) { return who==WHITE ? std::max(a,b) : std::min(a,b); }
inline float init(int who) { return who==WHITE ? -1.f : 2.f; }

struct Pick {
  u16 move;
  float q;
};

inline float quick(const State& s) {
  if (s.stage!=CHANGE) return surface(s,true);
  u16 mv[MAXMOVES];
  int n=s.moves(mv);
  float v=init(s.turn);
  for (int i=0;i<n;i++) {
    State t=s;
    t.apply(mv[i]);
    v=best(v,surface(t,true),s.turn);
  }
  return v;
}

inline int rank(const State& s, Pick* buf, int width) {
  u16 moves[MAXMOVES];
  int n=s.moves(moves), k=0;
  int used[65]={};
  for (int i=0;i<n;i++) {
    State t=s;
    t.apply(moves[i]);
    float q=side(quick(t),s.turn);
    if (s.mode!=CHESS) {
      auto& a=used[group(moves[i])];
      if (a) {
        if (buf[a-1].q<q) buf[a-1]={moves[i],q};
        continue;
      }
      a=k+1;
    } else if (moves[i]>>12) {
      int a=k-1;
      while (a>=0 && group(buf[a].move)!=group(moves[i])) a--;
      if (a>=0) {
        if (buf[a].q<q) buf[a]={moves[i],q};
        continue;
      }
    }
    buf[k++]={moves[i],q};
  }
  auto compare=[](Pick a, Pick b) { return a.q==b.q ? a.move<b.move : a.q>b.q; };
  std::partial_sort(buf,buf+std::min(k,width),buf+k,compare);
  return k;
}

// 宣言の有無は手数に入れない。各手番では静的評価の上位 width 手だけ、その後の宣言は全て読む。
inline float value(const State& s, int depth, int width, float alpha=-1, float beta=2) {
  if (s.stage==OVER || depth<=0) return quick(s);
  float v=init(s.turn);
  bool change=s.stage==CHANGE;
  Pick choices[MAXMOVES];
  int n;
  if (change) {
    u16 mv[MAXMOVES];
    n=s.moves(mv);
    for (int i=0;i<n;i++) choices[i]={mv[i],0};
  } else {
    n=std::min(width,rank(s,choices,width));
    if (depth==1) return side(choices[0].q,s.turn);
  }
  for (int i=0;i<n;i++) {
    State t=s;
    t.apply(choices[i].move);
    v=best(v,value(t,depth-!change,width,alpha,beta),s.turn);
    if (s.turn==WHITE) alpha=std::max(alpha,v);
    else beta=std::min(beta,v);
    if (alpha>=beta) break;
  }
  return v;
}

// 実験用の意思決定。通常の盤上の手は同じAIのまま、変更の判断だけを短い読みに置き換える。
inline int decide(const State& s, const u16* moves, int n, int depth) {
  float target=0;
  int selected=0;
  for (int j=0;j<n;j++) {
    State t=s;
    t.apply(moves[j]);
    const float q=side(value(t,depth,2),s.turn);
    if (!j) target=q+.1f; // 見送りを0.10以上上回る候補だけ
    else if (q>target || (!selected && q==target)) target=q,selected=j;
  }
  return selected;
}

// 2手先の選択。上位6手に対し相手が直後に返せる最良の一手（終局、変更を含む）を調べる。
inline void choices(const State& s, float* out) {
  if (s.stage!=MOVE) { std::fill_n(out,5,-1.f); return; }
  Pick moves[MAXMOVES];
  int count=rank(s,moves,6), n=std::min(6,count);
  float q[6], lo=1, high=0;
  for (int i=0;i<n;i++) {
    State t=s;
    t.apply(moves[i].move);
    q[i]=side(value(t,1,2),s.turn);
    high=std::max(high,q[i]);
    lo=std::min(lo,q[i]);
  }
  int good=0;
  for (int i=0;i<n;i++) good += q[i]>=.2f && q[i]>=high-.100001f;
  out[0]=(float)count;
  out[1]=(float)good;
  out[2]=high;
  out[3]=high-lo;
  out[4]=(float)n;
}

inline void removeOption(State& s, Rules& r, int c) {
  if (s.phase==1) r.v[RIGHT1]=c==s.first ? 0.f : 1.f;
  r.v[RIGHT2]=-1;
  s.ru=&r;
}

} // namespace observer

// 毎手の観測。終局までの棋譜であることをここでも検査する。
API int fr_view(const float* rule, int start, const u16* line, int n, int lastPhase, int detailed, float* out) {
  Rules r;
  std::memcpy(r.v,rule,sizeof(r.v));
  State s;
  s.init(&r,start);
  using namespace observer;
  for (int j=0;j<n;j++) {
    u16 moves[MAXMOVES];
    int k=s.moves(moves);
    if (std::find(moves,moves+k,line[j])==moves+k) return j+1;
    float* p=out+j*VIEW;
    p[0]=s.ply; p[1]=s.phasePly; p[2]=s.mode; p[3]=s.phase; p[4]=s.stage;
    p[5]=s.turn; p[6]=s.first; p[7]=(float)s.fixed(); p[8]=(float)k;
    p[9]=side(surface(s,false),s.first); p[10]=side(surface(s,true),s.first);
    p[11]=(float)(s.mayChange(s.turn,s.phase) && !s.fixed());
    p[12]=(float)(s.stage==CHANGE && moves[0]==KEEP);
    std::fill_n(p+13,5,-1.f);
    if (detailed && s.phase==lastPhase && s.stage==MOVE) choices(s,p+13);
    s.apply(line[j]);
  }
  return s.stage==OVER && s.phase==lastPhase ? 0 : -1;
}

// 変更、温存、温存後の権利消滅を、同じ盤で比較。
API int st_probe(Box* b, int to, int width, float* out) {
  using namespace observer;
  const State& s=b->s;
  if (width<1 || width>6 || s.stage!=CHANGE || to<TO || to>TO+2) return 0;
  u16 mv[MAXMOVES];
  int n=s.moves(mv);
  if (mv[0]!=KEEP || std::find(mv,mv+n,to)==mv+n) return 0;
  State now=s, hold=s;
  now.apply((u16)to);
  hold.apply(KEEP);
  State lost=hold;
  Rules copy=*s.ru;
  removeOption(lost,copy,s.turn);
  out[0]=side(surface(s,false),s.turn);
  out[1]=side(surface(s,true),s.turn);
  int k=2;
  for (auto t : {&now,&hold,&lost}) {
    out[k++]=side(surface(*t,true),s.turn);
    for (int h : {2,3,5}) out[k++]=side(value(*t,h,width),s.turn);
  }
  choices(hold,out+14);
  choices(lost,out+19);
  out[24]=(float)now.fixed();
  out[25]=(float)hold.fixed();
  return 1;
}

// 棋譜の上に現れなかった宣言機会も含める。その手番の全合法手を順に試し、1つ見つければ十分。
// R で残存Kと手元Kが合計2未満、または盤上のKが隣接なら、従来のK規則ではその後の反転でも直らない。
static int accessByPeriod(const float* rule,int start,const u16* line,int n,int* out,int* periods,float* turns=nullptr) {
  Rules r;
  std::memcpy(r.v,rule,sizeof(r.v));
  State s;
  s.init(&r,start);
  constexpr int STRIDE=25;
  std::fill_n(out,STRIDE*2,0);
  if (periods) std::fill_n(periods,2*2*3*3*6,0);
  for (int j=0;j<n;j++) {
    u16 ms[MAXMOVES];
    int len=s.moves(ms);
    if (std::find(ms,ms+len,line[j])==ms+len) return j+1;
    if (s.phase>2 || s.fixed() || s.stage!=MOVE) { s.apply(line[j]); continue; }
    int* p=out+STRIDE*(s.phase-1);
    p[0]=1;
    p[1]=s.mode;
    p[2]++;
    auto oldBlock=[](const State& t) {
      if (t.mode!=REV || !t.follows(REV,CHESS,t.phase) || (t.used&1)) return 0;
      u64 kings=t.kind[pK];
      bool lost=popc(kings)+t.res[0][pK]+t.res[1][pK]<2;
      bool adjacent=popc(kings)==2 && (T.king[lsb(kings)]&kings);
      return lost ? 1 : adjacent ? 2 : 0;
    };
    if (int block=oldBlock(s)) {
      p[12]=block;
      if (!p[13]) p[13]=s.phasePly+1;
    }
    if (!s.mayChange(s.turn,s.phase)) { s.apply(line[j]); continue; }
    p[3]++;
    int ply=s.phasePly+1;
    int limit=r.i(s.phase==1?LIMIT1:LIMIT2);
    bool due=limit>0 && ply>=limit;
    bool live=ply>=r.i(s.phase==1?HOLD1:HOLD2) || s.captureThreshold();
    State after=s;
    after.apply(line[j]);
    bool actual=after.stage==CHANGE;
    bool can=actual;
    bool early=ply<r.i(s.phase==1?HOLD1:HOLD2);
    if (live && !actual) {
      for (int i=0;i<len;i++) if (ms[i]!=line[j]) {
        State alt=s;
        alt.apply(ms[i]);
        if (alt.stage==CHANGE) { can=true; break; }
      }
    }
    p[4]+=can;
    p[5]+=actual;
    p[6]+=can&&!due;
    if (can && !p[7]) {
      p[7]=ply;
      p[8]=s.turn==s.first ? 1 : -1;
    }
    if (can) p[9]=ply;
    if (can && !actual && due && after.stage!=OVER) p[10]++;
    if (can && !actual && after.stage==OVER) p[11]++;
    bool switched=actual && j+1<n && line[j+1]>=TO;
    if (periods || turns) {
      // 宣言する手を選ぶ前に形勢を分類する。後の勝者を分類に使わない。
      float strength=observer::side(observer::surface(s,true),s.turn);
      int risk=strength<=.35f?0:strength>=.65f?2:1;
      int window=ply<=15?0:ply<=30?1:2;
      if (periods) {
        int offset=(((s.phase-1)*2+(s.turn!=s.first))*3+window)*3+risk;
        int* q=periods+offset*6;
        q[0]++;
        q[1]+=can&&!due;
        q[2]+=actual&&!due;
        q[3]+=switched&&!due;
        q[4]+=switched&&due;
        q[5]+=can&&due;
      }
      if (turns) {
        float* q=turns+j*15;
        q[0]=1; q[1]=s.turn; q[2]=s.phase; q[3]=s.mode; q[4]=ply; q[5]=risk; q[6]=window;
        q[7]=strength; q[8]=due; q[9]=can; q[10]=actual; q[11]=switched;
        q[12]=1; q[13]=s.ply; q[14]=after.stage==OVER;
        if (due && can) {
          bool delay=false;
          for (int i=0;i<len && !delay;i++) {
            State t=s; t.apply(ms[i]); delay=t.stage==MOVE;
          }
          q[12]=delay;
        }
      }
    }
    if (switched) {
      p[14]=ply;
      p[15]=s.turn==s.first ? 1 : -1;
    }
    bool old=p[12]!=0;
    // 隣接する王を置いて直ちに切り替えたときも、直前の盤を検査する。
    if (actual && !old) {
      p[12]=oldBlock(after);
      if (p[12]) p[13]=ply;
    }
    if ((can && old) || (actual && p[12])) p[16]++;
    if (switched && line[j+1]==TO+CHESS && p[12]) p[17]++;
    p[18]+=early && can;
    p[19]+=early && switched;
    if (can && !due) p[s.turn==s.first ? 20 : 21]++;
    p[22]+=!early;
    if (switched && line[j+1]==TO+CHESS && r.i(CROWN) && !after.chessOk(s.turn)) {
      p[23]+=!early;
      p[24]++;
    }
    s=after;
  }
  return s.stage==OVER ? 0 : -1;
}

API int fr_access(const float* rule,int start,const u16* line,int n,int* out) {
  return accessByPeriod(rule,start,line,n,out,nullptr);
}
API int fr_periods(const float* rule,int start,const u16* line,int n,int* out,int* periods) {
  return accessByPeriod(rule,start,line,n,out,periods);
}
API int fr_premove(const float* rule,int start,const u16* line,int n,float* turns) {
  int out[50]={};
  std::fill_n(turns,15*n,0.f);
  return accessByPeriod(rule,start,line,n,out,nullptr,turns);
}
