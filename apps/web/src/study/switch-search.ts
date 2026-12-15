import {
  applyMove, declareChange, declineChange, legalMoves, mustChange, nextMode,
  type GameState, type Move,
} from '@three-rules/engine';
import { deepen, initialReading, type Reply, type Win } from '@three-rules/engine/reading';

export interface SwitchLine {
  move: Move;
  proof: Win;
}

export interface SwitchSearch {
  options: number;
  tested: number;
  switches: number;
  checked: number;
  wins: SwitchLine[];
  stops: { move: Move; reply: Reply }[];
}

/** 対局後、実戦の着手の前から調べる。宣言は着手と一体。
 * 宣言で終局しない決まりなので、相手が指した時点での勝敗と次の一手だけで判定できる。
 * 勝ちには全応手を、勝ちを阻む側には反例を1手残す。上限に達したら未判定のまま止める。 */
export function findSwitchWins(root: GameState, cap = 80000, expired = () => false): SwitchSearch {
  if (root.stage !== 'move' || root.result) throw Error('Expected a live turn');
  const all = legalMoves(root);
  const result: SwitchSearch = { options: all.length, tested: 0, switches: 0, checked: 0, wins: [], stops: [] };
  for (const move of all) {
    if (result.checked >= cap || expired()) break;
    const choice = applyMove(root, move);
    result.checked++;
    if (choice.stage === 'change') {
      const after = declareChange(choice, nextMode(choice)!);
      const moves: Reply[] = [];
      let stop: Reply|undefined;
      responses: for (const m of legalMoves(after)) {
        if (result.checked >= cap || expired()) return result;
        const s = applyMove(after, m);
        result.checked++;
        const rules = s.stage === 'change' ? (mustChange(s) ? [true] : [true,false]) : [false];
        for (const fire of rules) {
          const change = fire ? nextMode(s)! : undefined;
          const child = change ? declareChange(s,change) : s.stage==='change' ? declineChange(s) : s;
          const reply: Reply = change ? {move:m,change,next:[]} : {move:m,next:[]};
          if (child.result) {
            if (child.result.winner !== root.turn) { stop=reply; break responses; }
          } else {
            if (child.turn !== root.turn) throw Error('Unexpected turn after reply');
            const one = deepen(child, initialReading(), cap-result.checked, expired);
            result.checked += one.checked;
            if (one.limited) return result;
            if (one.win?.by !== root.turn) { stop=reply; break responses; }
            reply.next=one.win.moves;
          }
          moves.push(reply);
        }
      }
      if (stop) result.stops.push({move,reply:stop});
      else {
        if (!moves.length) throw Error('Missing reply after switch');
        result.wins.push({move,proof:{by:root.turn,plies:moves.some(r=>r.next.length)?2:1,moves}});
      }
      result.switches++;
    }
    result.tested++;
  }
  return result;
}
