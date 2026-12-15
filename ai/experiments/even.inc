// C++/Web双方の研究用E3、ほか枚数条件の対照。取り・反転後、宣言の直前に判定。
// RESPONSE = -(100 * 比較 + 手数)。0 自分が相手以下、1 少ない、2 多い、3 無条件。
  int rescue() const {
    return ru->i(RESPONSE)<0 && !ru->i(SPARK) ? -ru->i(RESPONSE) : 0;
  }
  bool evenNow(int c) const {
    int code=rescue();
    if(!code || phase!=2 || c!=turn || !mayChange(c,2) || phasePly<code%100) return false;
    int d=popc(occ[c])-popc(occ[c^1]);
    switch(code/100) {
      case 0:return d<=0;
      case 1:return d<0;
      case 2:return d>0;
      case 3:return true;
      default:return false;
    }
  }
  // 手を選ぶ前。枚数は着手後にしか分からないので、検査を省略しない。
  bool earlyPossible() const {
    return phase==2 && ((rescue() && phasePly+1>=rescue()%100) ||
        (!phasePly && special(mode)));
  }
