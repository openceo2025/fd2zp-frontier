// 王手の応手が少ない手を人と検討する。変えてからはチェスだけ。
// 宣言を数えず5手。相手の2手目と4手目だけは候補を一つも落とさない。
// 攻めが見つからないときは、他の枝にある詰みの有無を断定しない。
#pragma once
namespace five {
inline int finish(const State& s,int c) {
  if(s.stage!=MOVE || s.turn!=c) return -1;
  u16 moves[MAXMOVES];
  int n=s.moves(moves);
  for(int i=0;i<n;i++) {
    State t=s;
    t.apply(moves[i]);
    if(t.winner==c && t.reason==R_MATE)return moves[i];
  }
  return -1;
}

// 3手目、相手の応手数、（相手の応手、詰ませる5手目）×応手数。
inline int continueWith(const State& s,int c,int* out) {
  if(s.stage!=MOVE || s.turn!=c)return 0;
  int now=finish(s,c);
  if(now>=0){
    out[0]=now;
    out[1]=0;
    return 2;
  }
  u16 moves[MAXMOVES],defenses[MAXMOVES];
  int n=s.moves(moves);
  for(int i=0;i<n;i++) {
    State p=s;
    p.apply(moves[i]);
    if(p.stage!=MOVE || !p.inCheck(c^1)) continue;
    int k=p.moves(defenses);
    if(k<1 || k>4) continue;
    out[0]=moves[i];out[1]=k;
    int j=0;
    for(;j<k;j++) {
      State q=p;
      q.apply(defenses[j]);
      int v=finish(q,c);
      if(v<0)break;
      out[2+2*j]=defenses[j];
      out[3+2*j]=v;
    }
    if(j==k)return 2+2*k;
  }
  return 0;
}
}

// 先頭は置いた駒、白黒を問わず相手の応手数。各応手にその後の1〜3手をつなげる。
// 出力は最大2+3*(1+2+2*4)=35個。3手詰みの除外は別の全初手検査を使う。
API int st_five(const Box* box,int* out) {
  const State& s=box->s;
  if(s.phase!=2 || s.mode!=REV || s.stage!=MOVE || s.again() || !s.mayChange(s.turn,2)
     || s.ply+5>=MAXPLY)return 0;
  if(s.phasePly+1<s.ru->i(HOLD2) && !s.captureThreshold())return 0;
  u16 moves[MAXMOVES],choices[MAXMOVES];
  int c=s.turn;
  int n=s.moves(moves);
  for(int i=0;i<n;i++) {
    if(moves[i]==PASS)continue;
    State t=s;
    t.apply(moves[i]);
    if(t.stage!=CHANGE || !(t.options(c)&1))continue;
    t.apply(TO+CHESS);
    if(!t.fixed() || t.stage!=MOVE || !t.inCheck(c^1))continue;
    int k=t.moves(choices);
    if(k<1 || k>3) continue;
    out[0]=moves[i];out[1]=k;
    int at=2,j=0;
    for(;j<k;j++) {
      State u=t;
      u.apply(choices[j]);
      out[at++]=choices[j];
      int size=five::continueWith(u,c,out+at);
      if(!size)break;
      at+=size;
    }
    if(j==k)return at;
  }
  return 0;
}
