// 1=リバーシで切り返せる手が必要、2=すべて初手解禁、要確認はリバーシのみ、
  // 3=すべて初手解禁と要確認、4=すべて初手解禁のみ。0 は通常どおり。
  int window() const {
    return ru->i(RESPONSE)>=4 && !ru->i(SPARK) ? ru->i(RESPONSE)-3 : 0;
  }
  bool special(int target) const {
    return window() && (window()!=1 || target==REV);
  }
  bool mayReplyNow() const {
    return phase==2 && phasePly==1 && special(mode);
  }
  bool givesReply(int m,int c) const {
    const int k=window();
    if (!k || phase!=1 || k==4 || (k<3 && m!=REV))return true;
    State t=*this;
    t.turn=(u8)c;
    t.doChange(m,true);
    if (t.stage!=MOVE || t.phase!=2 || t.turn==c || !t.mayChange(t.turn,2))return false;
    u16 moves[MAXMOVES];
    const int n=t.moves(moves);
    for(int j=0;j<n;j++){
      State p=t;
      p.apply(moves[j]);
      // 第2局面からの再変更可否を読む。phase!=1 なので、ここからは再帰しない。
      if(p.stage==CHANGE)return true;
    }
    return false;
  }
