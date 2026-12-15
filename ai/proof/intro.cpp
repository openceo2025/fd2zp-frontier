// 囲碁→リバーシ直後、3手目解禁の場合だけ。守備側の応手を全幅で調べる。
// 1局中で手数と終局理由の条件が異なるので、指し手ごとに二つの勝ち方を分ける。
#include "../engine/rules.hpp"

namespace {
enum Goal { MATE=1, DISCS=2, WIN=4 };
enum Col {
    N, BYMATE, BYDISC, BYEITHER, CHOSEN, REPLIES, SAVE_MATE, SAVE_DISC, SAVE_WIN, ACTUAL,
    EXAMPLE, SHIELD, CHOICE_MATE, CHOICE_DISC, CHOICE_WIN, QUIET_FIRST, WIDTH
};

bool mateOne(const State& s) {
    u16 buf[MAXMOVES];
    int n=s.moves(buf);
    for(int i=0;i<n;i++) {
        State t=s;
        t.apply(buf[i]);
        if(t.stage==OVER && t.reason==R_MATE && t.winner==s.turn) return true;
    }
    return false;
}

bool everyReply(const State& s) {
    if(s.mode!=CHESS || s.stage!=MOVE || s.phase!=3) return false;
    u16 buf[MAXMOVES];
    int n=s.moves(buf);
    for(int i=0;i<n;i++) {
        State t=s;
        t.apply(buf[i]);
        if(t.stage!=MOVE || !mateOne(t)) return false;
    }
    return n>0;
}

// 4手目で守備側は宣言権がなく、5手目の宣言はそれだけで勝ちにならない。
// この2手での石数勝負は色と場所だけで決まる。置く種類で同じマスを重複探索しない。
// ポーンは無尽蔵で、Kしか置けない時は必ず未使用のKがある。
bool counts(const State& s,int us,int left) {
    if(s.stage==OVER) return s.reason==R_REV && s.winner==us;
    if(left==0) return false;
    bool own=s.turn==us;
    u16 buf[MAXMOVES];
    int n=s.moves(buf);
    int last=-1;
    for(int i=0;i<n;i++) {
        int square=buf[i]==PASS ? 64 : buf[i]&63;
        if(last==square) continue;
        last=square;
        State t=s;
        t.apply(buf[i]);
        if(counts(t,us,left-1)==own) return own;
    }
    return !own;
}

int thirdMove(const State& s,int us,int& chess,int& disc) {
    if(s.stage==OVER) return s.winner==us ? DISCS|WIN : 0;
    u16 buf[MAXMOVES];
    int n=s.moves(buf);
    int mask=0,last=-1;
    for(int i=0;i<n;i++) {
        State t=s;
        t.apply(buf[i]);
        int square=buf[i]==PASS ? 64 : buf[i]&63;
        if(!(mask&DISCS) && last!=square) {
            State r=t;
            if(r.stage==CHANGE) r.apply(KEEP);
            if(counts(r,us,2)) {
                mask|=DISCS|WIN;
                disc=buf[i];
            }
            last=square;
        }
        if(!(mask&MATE) && t.stage==CHANGE) {
            t.apply(TO+CHESS);
            if(everyReply(t)) {
                mask|=MATE|WIN;
                chess=buf[i];
            }
        }
        if((mask&(DISCS|MATE))==(DISCS|MATE)) break;
    }
    return mask;
}

int secondMove(const State& s,int us,int reply,int* row,bool detail,int* cert,int stride) {
    if(s.stage==OVER) return s.winner==us ? DISCS|WIN : 0;
    u16 buf[MAXMOVES];
    int n=s.moves(buf);
    int all=MATE|DISCS|WIN;
    if(detail) row[REPLIES]=n;
    if(cert && n>stride) return -15;
    for(int i=0;i<n;i++) {
        State t=s;
        t.apply(buf[i]);
        int chess=-1,disc=-1;
        int mask=thirdMove(t,us,chess,disc);
        if(cert) {
            cert[4*i]=buf[i];
            cert[4*i+1]=mask;
            cert[4*i+2]=chess;
            cert[4*i+3]=disc;
        }
        if(detail) {
            if(!(mask&MATE)) row[SAVE_MATE]++;
            if(!(mask&DISCS)) row[SAVE_DISC]++;
            if(!(mask&WIN)) {
                if(row[SHIELD]<0) row[SHIELD]=buf[i];
                row[SAVE_WIN]++;
            }
            if(buf[i]==reply) {
                row[ACTUAL]=mask;
                row[CHOICE_MATE]=chess;
                row[CHOICE_DISC]=disc;
            }
        }
        all&=mask;
        if(!all && !detail && !cert) break;
    }
    return all;
}
}

#define RAPI extern "C" __declspec(dllexport)
RAPI int intro_width() {return WIDTH;}
RAPI int intro(const float* param,const u16* prefix,int len,int first,int second,
               int* row,int width,int* cert,int cap) {
    if(!row || width!=WIDTH || len<1 || len>2*MAXPLY || cap<0) return -1;
    Rules ru;
    std::memcpy(ru.v,param,sizeof ru.v);
    if(ru.i(ORDER)!=1 || ru.i(CHANGES)!=2 || ru.i(AGAIN) || ru.i(RIGHT1)!=2 ||
       ru.i(RIGHT2)!=3 || ru.i(FREE2) || ru.i(LIMIT1) || ru.i(LIMIT2) || ru.i(HOLD2)!=3 ||
       ru.i(SPARK) || ru.i(CDRAW) || !ru.i(KPASS) || !ru.i(CROWN) || ru.i(SAFE)<2) return -2;
    State s;
    s.init(&ru,GO);
    u16 buf[MAXMOVES];
    for(int i=0;i<len;i++) {
        int count=s.moves(buf);
        if(std::find(buf,buf+count,prefix[i])==buf+count) return -3;
        s.apply(prefix[i]);
    }
    if(s.stage!=MOVE || s.mode!=REV || s.phase!=2 || s.phasePly!=0 || s.turn==s.by ||
       s.ply+5>=MAXPLY || s.res[0][pP]<1 || s.res[1][pP]<1) return -4;
    int n=s.moves(buf);
    std::fill(row,row+WIDTH,0);
    row[CHOSEN]=row[ACTUAL]=row[EXAMPLE]=row[SHIELD]=row[CHOICE_MATE]=row[CHOICE_DISC]=row[CHOICE_WIN]=-1;
    row[QUIET_FIRST]=-1;
    row[N]=n;
    for(int i=0;i<n;i++) {
        bool detail=buf[i]==first;
        State t=s;
        t.apply(buf[i]);
        if(t.stage==CHANGE) return -5;
        int mask=secondMove(t,s.turn,second,row,detail,detail?cert:nullptr,cap);
        if(mask<0) return mask;
        if(detail) row[CHOSEN]=mask;
        if(mask&MATE) {
            ++row[BYMATE];
            if(row[EXAMPLE]<0) row[EXAMPLE]=buf[i];
        }
        if(mask&DISCS) ++row[BYDISC];
        if(mask&WIN) {
            ++row[BYEITHER];
            if(row[CHOICE_WIN]<0) row[CHOICE_WIN]=buf[i];
        } else if(row[QUIET_FIRST]<0) row[QUIET_FIRST]=buf[i];
    }
    if(first>=0 && row[CHOSEN]<0) return -6;
    if(second>=0 && row[ACTUAL]<0) return -7;
    return 0;
}
