import {
  applyMove, declareChange, declineChange, legalMoves, mustChange, nextMode, opposite,
  type Color, type GameState, type Mode, type Move,
} from '@three-rules/engine';

export interface Reply {
  move: Move;
  change?: Mode;
  next: Reply[];
}

export interface Win {
  by: Color;
  plies: number;
  moves: Reply[];
}

export interface Reading {
  /** 双方について、そこまでの強制勝ちを否定できた手数。引き分けを意味しない。 */
  clear: number;
  checked: number;
  win?: Win;
  limited?: boolean;
}

const stop = Symbol('search limit');

export const initialReading = (): Reading => ({clear:0, checked:0});

/**
 * 次の1手から双方の手を数える。ある深さで勝てることを示すには、
 * 勝つ側の一例と相手の全応手が要る。読み切れなければ、最後に完了した深さを保つ。
 * 宣言は直前の手と一体。両者の選択、強制変更、パス、終局優先は実戦と同じ。
 */
export function deepen(root: GameState, last: Reading, cap: number, expired = () => false): Reading {
  if (root.stage !== 'move' || last.win || last.limited || last.clear >= 5) throw new Error('Invalid short search');
  const plies = last.clear + 1;
  let checked = last.checked;
  function prove(s: GameState, by: Color, depth: number): Reply[] | null {
    if (s.result) return s.result.winner === by ? [] : null;
    if (!depth) return null;
    // 詰み勝ちは動かした側だけ。囲碁は2連続パスでしか終わらない。
    // リバーシの最終手や連続パスでは、指した側が負けることもある。
    if (depth === 1 && ((s.mode === 'chess' && s.turn !== by) ||
        (s.mode === 'go' && s.go!.passes === 0))) return null;
    const attacking = s.turn === by;
    const options: Move[] = depth === 1 && attacking && s.mode === 'go'
      ? [{type:'pass'}] : legalMoves(s);
    if (!options.length) throw new Error('Missing legal turn');
    const replies: Reply[] = [];
    for (const move of options) {
      if (checked >= cap || (checked % 64 === 0 && expired())) throw stop;
      checked++;
      const after = applyMove(s,move);
      if (after.stage !== 'change') {
        const next = prove(after,by,depth-1);
        if (next) {
          if (attacking) return [{move,next}];
          replies.push({move,next});
        } else if (!attacking) return null;
        continue;
      }
      if (depth === 1) {
        // Web版は宣言で終局する変更を許していない。
        if (!attacking) return null;
        continue;
      }
      const change = nextMode(after)!;
      for (const fire of mustChange(after) ? [true] : [true,false]) {
        const child = fire ? declareChange(after,change) : declineChange(after);
        const next = prove(child,by,depth-1);
        if (next) {
          const reply = fire ? {move,change,next} : {move,next};
          if (attacking) return [reply];
          replies.push(reply);
        } else if (!attacking) return null;
      }
    }
    return attacking ? null : replies;
  }
  try {
    for (const by of [root.turn,opposite(root.turn)]) {
      const moves = prove(root,by,plies);
      if (moves) return {clear:last.clear, checked, win:{by,plies,moves}};
    }
    return {clear:plies, checked};
  } catch (error) {
    if (error !== stop) throw error;
    return {clear:last.clear, checked, limited:true};
  }
}

export const doneReading = (v: Reading) => !!(v.win || v.limited || v.clear === 5);

export const decisions = ['change','keep'] as const;
export type Decision = typeof decisions[number];
export type Comparison = Record<Decision, Reading>;

/** 両方を一段ずつ読む。片側に時間がかかっても、もう一方の結果は表示できる。 */
export function compareWins(positions: Record<Decision, GameState>, send: (r: Comparison) => void,
  cap = 60000, timePerSide = 2400) {
  const time = { change:0, keep:0 };
  const pair: Comparison = { change:initialReading(), keep:initialReading() };
  for (let i=0; i<5; i++) {
    for (const key of decisions) {
      if (doneReading(pair[key])) continue;
      const start = performance.now();
      pair[key] = deepen(positions[key], pair[key], cap, () => time[key]+performance.now()-start > timePerSide);
      time[key] += performance.now()-start;
      send({...pair});
    }
  }
  return pair;
}
