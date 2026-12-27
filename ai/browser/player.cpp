// 端末内の1局専用。学習用の記録、ファイル入出力、外部エンジン、通信は使わない。
#define FRONTIER_SINGLE
#include "single.hpp"
#include "sense.hpp"
#include "network.hpp"

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))
using mobile::model;
static Rules trial;
static State state;
static bool ready=false;

EXPORT(weights) void* weights() { return &model; }
EXPORT(size) int size() { return sizeof(model)/sizeof(float); }
EXPORT(prepare) void prepare() { mobile::prepare(); ready=true; }
#ifdef FRONTIER_CHECK_REPLY
EXPORT(checkReply) int checkReply() { return 1; }
#endif
#ifdef FRONTIER_TWIN
EXPORT(quietKing) int quietKing() { return 1; }
static constexpr int lastOption=3;
#else
static constexpr int lastOption=2;
#endif
#ifdef FRONTIER_REPLIES
EXPORT(replyRules) int replyRules() { return 1; }
#ifdef FRONTIER_SINGLE_FLIP
EXPORT(singleFlip) int singleFlip() { return 1; }
#endif
#endif
EXPORT(openGame) int openGame(int start,int least,int safe,int natural,int first,int second,int flips,int spots,float komi,int response) {
#ifdef FRONTIER_CHECK_REPLY
  // 王手応答の研究専用。旧版には誤って読み込ませない。
  if (response!=3 || natural || safe || first || !flips || !second) return 0;
#elif defined(FRONTIER_REPLIES)
  // frontier.even_build と同じ符号。初手での切り返し、または枚数差による例外。
  if (response<0 || response>2) {
#ifdef FRONTIER_TWIN
    const bool extra=response==-603 && least==13 && first==0 && second==23 && !safe && spots==5 && komi==2.5f;
#elif defined(FRONTIER_SINGLE_FLIP)
    const bool extra=response<=-401 && response>=-431;
#else
    const bool extra=false;
#endif
    if (natural || flips || (response < -331 && !extra) || response==3 || response>7) return 0;
    if (response<0 && (!((-response)%2) || (-response)%100>31)) return 0;
  } else if (response && !flips) return 0;
#else
  if (unsigned(response)>2 || (response && !flips)) return 0;
#endif
  if (!ready || unsigned(start)>2 || least<1 || least>32 || unsigned(first)>64 || unsigned(second)>64 ||
      unsigned(flips)>32 || spots<1 || spots>60 || !std::isfinite(komi) || std::abs(komi)>64) return 0;
  trial=Rules();
  trial.v[KOMI]=komi; trial.v[HOLD1]=first; trial.v[HOLD2]=second;
  trial.v[RIGHT1]=2; trial.v[RIGHT2]=3; trial.v[SAFE]=spots+1;
  trial.v[ORDER]=1; trial.v[KPASS]=1; trial.v[CROWN]=least;
  trial.v[SPARK]=flips; trial.v[NOCHECK]=!!safe; trial.v[HEIRS]=!!natural;
  trial.v[RESPONSE]=response;
#ifdef FRONTIER_TWIN
  if(response==-603)trial.v[KPASS]=2;
#endif
#ifdef FRONTIER_LARGE
  trial.v[LEGACY_INPUT]=2; // cycle-2。従来のB40はcycle-1のまま再現できるようにする。
#endif
  state.init(&trial,start);
  return 1;
}
static int apply(int move) {
  if (state.stage==OVER || move<0 || move>TO+lastOption) return -1;
  u16 legal[MAXMOVES];
  int n=state.moves(legal);
  if (std::find(legal,legal+n,move)==legal+n) {
    // チェスに入る余地がないフェーズで、探索が同じ場所の駒種をまとめているとき。
    if (move<0x8000 || move>=0x8180 || state.chessAhead()) return -1;
    move=(0x8000|(pP<<6)|(move&63));
    if (std::find(legal,legal+n,move)==legal+n) return -1;
  }
  state.apply(move);
  return state.stage;
}
EXPORT(put) int put(int move,int to) {
  if (!ready || state.stage!=MOVE || move>PASS || to < -2 || to>lastOption) return -1;
  const int stage=apply(move);
  if (to==-2) return stage; // 照合時だけ、宣言直前に止める
  if (stage==CHANGE) return apply(to==-1 ? KEEP : TO+to);
  return to==-1 ? stage : -1;
}
// 推論の移植精度の検算。全手の点と勝ち−負けを返す。
EXPORT(view) float* view() {
  if (!ready || state.stage==OVER) return nullptr;
  u64 pl[NPL]; float gl[NGL];
  features(state,pl,gl);
  mobile::predict(pl,gl,nullptr,NPOL,mobile::result);
  return mobile::result;
}
EXPORT(choose) int choose(int sims) {
  if (!ready || state.stage==OVER || sims<1 || sims>256) return -1;
  return think(trial,state,sims,mobile::predict);
}
EXPORT(reply) int reply(int sims) {
  if (state.stage!=MOVE) return -1;
  int first=choose(sims);
  int stage=apply(first);
  if (stage<0) return -1;
  if (stage!=CHANGE) return first;
  int answer=choose(sims);
  if (answer==KEEP) return first;
  if (answer<TO || answer>TO+lastOption) return -1;
  return first|((answer-TO+1)<<16);
}
