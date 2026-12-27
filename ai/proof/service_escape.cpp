// その局面まで実際に進んだ棋譜のみ。王手を解く全手と、チェス継続後の全応手を比較。
// 王手特例以外のパラメータを変えない。調査結果を対局中のAIには渡さない。
#include "../engine/rules.hpp"

enum Cell { IDX, PLY, TURN, CHOICES, OPEN, EXPOSED, ACTUAL_OPEN, ACTUAL_EXPOSED,
    SWITCHED, MATE_MOVE, ACTUAL_MATE, NCELLS };

static int mateInOne(const State &s) {
    if(s.stage!=MOVE || s.mode!=CHESS)return -1;
    u16 moves[MAXMOVES];
    const int n=s.moves(moves);
    for(int k=0;k<n;++k) {
        State t=s;
        t.apply(moves[k]);
        if(t.stage==OVER && t.reason==R_MATE && t.winner==s.turn)return moves[k];
    }
    return -1;
}

extern "C" __declspec(dllexport) int escape_width(){return NCELLS;}

extern "C" __declspec(dllexport)
int service_escape(const float* params,const u16* line,int n,int* out,int size) {
    Rules r;
    std::memcpy(r.v,params,sizeof(r.v));
    if(r.i(ORDER)!=1 || r.i(RIGHT2)!=3 || r.i(LIMIT2)!=0 || r.i(CHANGES)!=2 ||
       r.i(SPARK)<=0 || (r.i(RESPONSE)!=1 && r.i(RESPONSE)!=3))return -1;
    Rules classic=r,extra=r;
    classic.v[RESPONSE]=1;
    extra.v[RESPONSE]=3;
    State s;
    s.init(&r,REV);
    int records=0;
    for(int k=0;k<n;++k) {
        if(s.stage==OVER)return -2;
        u16 legal[MAXMOVES];
        int count=s.moves(legal);
        if(std::find(legal,legal+count,line[k])==legal+count)return -3;
        if (s.stage==MOVE && s.phase==2 && s.mode==CHESS && s.phasePly>0 && s.mayChange(s.turn,2) &&
            s.phasePly+1<r.i(HOLD2) && !s.taken && s.inCheck(s.turn)) {
            int t[NCELLS]={};
            t[IDX]=k;
            t[PLY]=s.ply+1;
            t[TURN]=s.turn==s.first ? 1 : -1;
            t[CHOICES]=count;
            t[MATE_MOVE]=-1;
            for(int i=0;i<count;++i) {
                State base=s,next=s;
                base.ru=&classic;
                next.ru=&extra;
                base.apply(legal[i]);
                next.apply(legal[i]);
                if(base.stage==CHANGE)return -4;
                if(next.stage!=CHANGE || !(next.options(next.turn)&(1<<GO)))continue;
                if(base.stage!=MOVE || base.mode!=CHESS || next.inCheck(s.turn))return -5;
                ++t[OPEN];
                const int mate=mateInOne(base);
                t[EXPOSED]+=mate>=0;
                if(legal[i]==line[k]) {
                    t[ACTUAL_OPEN]=1;
                    t[ACTUAL_EXPOSED]=mate>=0;
                    t[MATE_MOVE]=mate;
                    int following=k+1;
                    if(r.i(RESPONSE)==3) {
                        if(following>=n)return -6;
                        t[SWITCHED]=line[following++]==TO+GO;
                    }
                    if(!t[SWITCHED] && following<n) {
                        u16 replies[MAXMOVES];
                        int rn=base.moves(replies);
                        if(std::find(replies,replies+rn,line[following])==replies+rn)return -10;
                        base.apply(line[following]);
                        t[ACTUAL_MATE]=base.stage==OVER && base.reason==R_MATE;
                        if(t[ACTUAL_MATE] && mate<0)return -7;
                    }
                }
            }
            if(t[OPEN]) {
                if((records+1)*NCELLS>size)return -8;
                std::memcpy(out+records*NCELLS,t,sizeof(t));
                ++records;
            }
        }
        s.apply(line[k]);
    }
    return s.stage==OVER?records:-9;
}
