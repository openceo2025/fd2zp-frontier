// 研究用の棋譜を初期状態から1局ずつ検査。指さなかった手も含め、2番目の
// チェスから一度も出られない局を数える。合法性を確認する前に apply しない。
#include "rules.hpp"

enum Field {
    REACHED, OFFER, SELECTED, USED, CHECK_ONLY, CHECK_USED, ENTRY_CHECK,
    ESCAPE_WON, EARLIEST, HAS_RIGHT, FIRST_OPPORTUNITY, PAST_FIRST, WIDTH
};

extern "C" __declspec(dllexport) int service_width() { return WIDTH; }

extern "C" __declspec(dllexport) int service_replay(const float* params, const float* x,
        const u16* line, int n, int* out) {
    Rules r;
    std::memcpy(r.v,params,sizeof(r.v));
    std::fill(out,out+WIDTH,0);
    State s;
    s.init(&r,(int)x[1]);
    int modes[3]={}, who[2]={};
    for(int i=0; i<n; i++) {
        if(s.stage==OVER)return -1;
        u16 legal[MAXMOVES];
        int len=s.moves(legal);
        if(std::find(legal,legal+len,line[i])==legal+len)return i+1;
        if(s.stage==CHANGE) {
            if(line[i]!=KEEP) {
                if(s.phase>2)return -2;
                who[s.phase-1]=s.turn==s.first ? 1 : -1;
            }
            s.apply(line[i]);
            continue;
        }
        modes[s.mode]++;
        if(s.phase!=2 || s.mode!=CHESS) { s.apply(line[i]); continue; }
        out[REACHED]=1;
        if(!s.phasePly)out[ENTRY_CHECK]=s.inCheck(s.turn);
        if(!s.mayChange(s.turn,2)) { s.apply(line[i]); continue; }
        out[HAS_RIGHT]++;
        const bool first = out[HAS_RIGHT]==1;
        const bool special = r.i(RESPONSE)==3 && s.phasePly>0 && s.inCheck(s.turn)
                            && s.phasePly+1<r.i(HOLD2) && !s.taken;
        State t=s;
        t.apply(line[i]);
        const bool actual=t.stage==CHANGE;
        const bool used=actual && i+1<n && line[i+1]==TO+GO;
        bool can=actual;
        if(!can) {
            for(int j=0;j<len;j++) if(legal[j]!=line[i]) {
                State alt=s;
                alt.apply(legal[j]);
                if(alt.stage==CHANGE) { can=true; break; }
            }
        }
        if(can) {
            out[OFFER]++;
            if(!out[EARLIEST])out[EARLIEST]=s.phasePly+1;
            out[FIRST_OPPORTUNITY]+=first;
            out[PAST_FIRST]+=!first;
        }
        out[SELECTED]+=actual;
        out[USED]+=used;
        out[CHECK_ONLY]+=special && can;
        out[CHECK_USED]+=special && used;
        s=t;
    }
    if(s.stage!=OVER || s.winner<0 || s.reason!=x[4] || s.mode!=x[5])return -3;
    if(s.phase!=x[7] || s.ply!=x[8] || who[0]!=x[28] || who[1]!=x[31])return -4;
    int order=0;
    for(int i=0;i<3;i++) {
        if(s.len[i]!=x[9+i] || modes[i]!=x[12+i])return -5;
        if(i<s.phase)order+=(i==2?9:i==1?3:1)*s.order[i];
    }
    if(order!=x[6])return -6;
    int score=s.winner==2 ? 0 : s.winner==s.first ? 1 : -1;
    if(s.reason!=R_LIMIT && score!=x[3])return -7;
    if(s.reason==R_LIMIT && s.ply!=MAXPLY)return -8;
    if(out[CHECK_USED] && score==who[1])out[ESCAPE_WON]=1;
    return 0;
}
