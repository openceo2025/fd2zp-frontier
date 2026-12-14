// 変更が消え、駒の種類も利害に関係しないリバーシの終盤だけを読む。
// スコアは現手番の最終石差。パスで空点を減らさず、両者置けない時は空点を加算しない。
namespace endings {
inline int discs(u64 me,u64 other,int alpha=-65,int beta=65) {
  u64 moves=revMoves(me,other);
  if (!moves) {
    if (!revMoves(other,me)) return popc(me)-popc(other);
    return -discs(other,me,-beta,-alpha);
  }
  int best=-65;
  while (moves) {
    int pos=pop(moves);
    u64 f=revFlips(pos,me,other);
    int v=-discs(other^f,me|f|bit(pos),-beta,-alpha);
    best=std::max(best,v);
    alpha=std::max(alpha,v);
    if (alpha>=beta) break;
  }
  return best;
}

// 候補ごとに、完全応手時の石差・相手の応手数・その中でこちらが引き分け以上/勝ちに
// なる数を返す。相手がパスまたは終局なら、次の一手での見落としはない。
inline void choice(u64 next,u64 me,int* row) {
  u64 moves=revMoves(next,me);
  if (!moves) {
    row[0]=-discs(next,me);
    row[1]=row[2]=row[3]=0;
    return;
  }
  int best=65,safe=0,won=0;
  row[1]=popc(moves);
  while (moves) {
    int pos=pop(moves);
    u64 f=revFlips(pos,next,me);
    int v=discs(me^f,next|f|bit(pos));
    best=std::min(best,v);
    safe+=v>=0;
    won+=v>0;
  }
  row[0]=best;
  row[2]=safe;
  row[3]=won;
}
}

API int st_endings(const Box* box, int* out) {
  const auto& s=box->s;
  if (s.mode!=REV || s.stage!=MOVE || !s.fixed() || s.chessAhead() || s.ru->v[REVKOMI]!=0) return -1;
  int left=64-popc(s.all());
  if (left>10 || s.ply+left*2>=MAXPLY) return -2;
  u64 me=s.occ[s.turn],other=s.occ[s.turn^1];
  u64 moves=revMoves(me,other);
  int n=0;
  for (int j=0;j<65;j++) out[j*4]=-99;
  while (moves) {
    int pos=pop(moves);
    u64 f=revFlips(pos,me,other);
    endings::choice(other^f,me|f|bit(pos),out+pos*4);
    n++;
  }
  if (!n) {
    if (!revMoves(other,me)) return -3;
    endings::choice(other,me,out+64*4);
    n=1;
  }
  return n;
}

// リバーシの一手・チェスへの宣言・相手の応手・詰み。宣言を除き3手。
// 各初手に対して全ての応手を調べ、応手ごとに少なくとも一つ詰みがあれば初手を記録。
// 一手詰の有無は合法手で検査する。利きだけの判定やエンジンの評価値を証明に使わない。
API int st_mates(const Box* box,int* out) {
  const State& s=box->s;
  if (s.mode!=REV || s.phase!=2 || s.stage!=MOVE || s.again() || !s.mayChange(s.turn,2)) return 0;
  u16 moves[MAXMOVES],replies[MAXMOVES],wins[MAXMOVES];
  int n=s.moves(moves), count=0;
  for (int i=0;i<n;i++) {
    if (moves[i]==PASS) continue;
    State t=s;
    t.apply(moves[i]);
    if (t.stage!=CHANGE || !(t.options(t.turn)&1)) continue;
    t.apply(TO+CHESS);
    if (!t.fixed() || t.stage!=MOVE) continue;
    int k=t.moves(replies);
    bool all=k>0;
    for (int j=0;j<k;j++) {
      State u=t;
      u.apply(replies[j]);
      int z=u.moves(wins);
      bool mate=false;
      for (int l=0;l<z;l++) {
        State v=u;
        v.apply(wins[l]);
        if (v.winner==s.turn && v.reason==R_MATE) {
          mate=true;
          break;
        }
      }
      if (!mate) { all=false;break; }
    }
    if (all) {
      out[2*count]=moves[i];
      out[2*count+1]=k;
      count++;
    }
  }
  return count;
}
