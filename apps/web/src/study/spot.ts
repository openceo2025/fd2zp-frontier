import {
  BETA1_ID, hasChange, legalMoves, newGame, nextMode, playTurn, type GameState,
} from '@three-rules/engine';
import { token } from './study-move';
import type { SwitchLine, SwitchSearch } from './switch-search';

// β1の初期配置からの108通り中、黒3手読み × 白A50の64・256探索。元棋譜はcold.jsonの3・21番（0始まり）。
const same = [32851,33122,33004,33141,33012,33125,33069,33108,33050,32828,33117,
  33106,33131,33126,33134,33138,32905,32879,33149,33086,33147];
const games = {
  64: [...same,32906,33151,32896,33142,33054,32810,33001,32897,2349,3070,3307],
  256:[...same,32970,33151,32896,33142,32917,32819,33066,32926,2349,2932],
};

export function playExample(budget: keyof typeof games) {
  const frames = [newGame('reversi',BETA1_ID)];
  for (const code of games[budget]) {
    const s = frames.at(-1)!;
    const move = legalMoves(s).find(m=>token(m)===code);
    if (!move) throw Error('Invalid A50 move');
    frames.push(playTurn(s,move,frames.length === 29 ? 'chess' : undefined));
  }
  return frames;
}

export interface Spot {
  root: GameState;
  played: GameState['log'][number];
  budget?: number;
}

export function spots(source?: readonly GameState[]): Spot[] {
  if (source) return source.slice(0,-1).flatMap((s,i)=>s.stage==='move' && hasChange(s)
    ? [{root:s,played:source[i+1]!.log.at(-1)!}] : []);
  const a=playExample(64), b=playExample(256);
  const at=(path:GameState[],n:number,budget:number):Spot=>({
    root:path[n-1]!,played:path[n]!.log.at(-1)!,budget,
  });
  return [at(a,25,64),at(b,25,256),at(b,29,256),at(a,29,64)];
}

export function solution(root: GameState, win: SwitchLine, reply: number) {
  const switched = playTurn(root,win.move,nextMode(root)!);
  const response=win.proof.moves[reply];
  if (!response) throw Error('Missing reply');
  const after=playTurn(switched,response.move,response.change);
  const finish=response.next[0];
  const line=[root,switched,after];
  if (finish) line.push(playTurn(after,finish.move,finish.change));
  if (line.at(-1)!.result?.winner!==root.turn) throw Error('Unproved line');
  return line;
}

// 端末の時間上限に達していたら未探索の手に不正解を付けない。
export function assess(root: GameState, result: SwitchSearch, code: number) {
  const win=result.wins.findIndex(item=>token(item.move)===code);
  if (win>=0) return {kind:'win',index:win} as const;
  const i=legalMoves(root).findIndex(m=>token(m)===code);
  if (i<0 || i>=result.tested) return {kind:'unknown'} as const;
  return {kind:'other'} as const;
}
