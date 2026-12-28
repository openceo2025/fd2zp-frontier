// リバーシ開始に各色8枚必要。11手目からの3手だけ、着手の権利を完全に調べる。
// 先手が白の最初の機会を消せるか。消した上で黒の最初の機会を確保できるか。
#include "../engine/rules.hpp"

enum Field { ACTION, REPLIES, OPENS, ENDS, NEXT, WIDTH };

bool opensAfter(const State& s) {
    u16 list[MAXMOVES];
    int n=s.moves(list);
    for(int k=0;k<n;++k) {
        State t=s;
        t.apply(list[k]);
        if(t.stage==CHANGE) return true;
    }
    return false;
}

extern "C" __declspec(dllexport)
int initiative(const float* params, const u16* line, int len, int* out, int size) {
    Rules r;
    std::memcpy(r.v,params,sizeof(r.v));
    if(len!=10 || r.i(ORDER)!=1 || r.i(CROWN)!=8 || r.i(HEIRS) || r.i(HOLD1) ||
        r.i(RIGHT1)!=2 || r.i(CHANGES)!=2 || r.i(LIMIT1))return -1;
    State s;
    s.init(&r,REV);
    u16 a[MAXMOVES],b[MAXMOVES];
    for(int k=0;k<len;++k) {
        if(s.stage!=MOVE || s.mode!=REV)return -2;
        int n=s.moves(a);
        if(std::find(a,a+n,line[k])==a+n)return -3;
        s.apply(line[k]);
    }
    if(s.stage!=MOVE || s.ply!=10 || s.turn!=BLACK)return -4;
    int n=s.moves(a);
    if(!n || size<n*WIDTH)return -5;
    for(int i=0;i<n;++i) {
        int* row=out+i*WIDTH;
        std::fill_n(row,WIDTH,0);
        row[ACTION]=a[i];
        State t=s;
        t.apply(a[i]);
        if(t.stage==OVER)continue;
        if(t.stage!=MOVE || t.turn!=WHITE)return -6;
        row[REPLIES]=t.moves(b);
        if(!row[REPLIES])return -7;
        for(int j=0;j<row[REPLIES];++j) {
            State v=t;
            v.apply(b[j]);
            if(v.stage==CHANGE) ++row[OPENS];
            else if(v.stage==OVER) ++row[ENDS];
            else if(v.turn==BLACK && opensAfter(v)) ++row[NEXT];
        }
    }
    return n;
}
