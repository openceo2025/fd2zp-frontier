// 呼出位置は反転・駒取り後。taken は自分がこの手で返した枚数。パスなら0。
      case 4:return mode==REV && taken==1;
      case 5:return mode==REV ? taken==1 : d<=0;
      case 6:return d<=0 || (mode==REV && taken==1);
      case 7:return mode==REV && phasePly==3 && taken==1;
      case 8:return d<=0 || (mode==REV && phasePly==3 && taken==1);
      case 9:return mode==REV && taken ? d<=1+2*taken : d<=0;
