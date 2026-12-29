// AI対局で現れた5局面を正式ルールで初期盤から再生する。分岐は解説用の参考手順。
// 研究時のパラメータや推定勝率には依存しない。途中のルール変更も通常のエンジンで判定する。
import {
  applyMove, declareChange, newGame, parseSquare as sq, playTurn,
  type GameState, type Kind, type Mode, type Move,
} from '@three-rules/engine';
import { perform } from './read';

export const puzzleIds = ['escape', 'gate', 'capture', 'crown', 'bishop'] as const;
export type PuzzleId = typeof puzzleIds[number];

export function puzzleId(value?: string | null): PuzzleId {
  return puzzleIds.find(id => id === value) ?? 'escape';
}

const move = (from: string, to: string): Move => ({ type: 'move', from: sq(from), to: sq(to) });
const place = (at: string, kind: Kind): Move => ({ type: 'place', at: sq(at), kind });
const replay = (start: Mode, moves: number[]) => moves.reduce(perform, newGame(start));

type Option = { label: string; frames: GameState[]; square?: string };
export interface Puzzle {
  title: string;
  practice?: GameState;
  start: GameState;
  question: string;
  options: [Option, Option];
  correct: 0 | 1;
  explain: string;
}

export function puzzle(id: PuzzleId): Puzzle {
  switch (id) {
    case 'escape': {
      // trial256/2-3-000, row 679
      const start = replay('reversi', [33043,33106,32913,32930,32877,32917,32989,33108,32918,33142,33087,
        33125,33004,33141,32829,33134,33114,32894,33135,32968,49154,3389,3902]);
      const escape = move('e7', 'd6');
      const stay = playTurn(start, escape);
      return {
        title: '王の逃げ道',
        start,
        question: '白のクイーンがチェック。黒王は e7 から d6 へ逃げる一手です。次の一手で詰まされないためには？',
        options: [
          { label: 'チェスを続ける', frames: [stay, playTurn(stay, move('c5', 'c6'))] },
          { label: '囲碁に切り替える', frames: [playTurn(start, escape, 'go')] },
        ],
        correct: 1,
        explain: 'チェスなら白のルークが c5 から c6 に上がって詰みます。囲碁への変更を予約してから d6 へ逃げると、次は白が石を置く番。これが「チェックの切り返しルールチェンジ」です。',
      };
    }
    case 'gate': {
      // service-semi48/0-2-000-00, row 1099
      const start = replay('go', [32867,32894,32932,32831,33077,33134,33014,33067,32957]);
      const ready = applyMove(start, place('e4', 'P'));
      return {
        title: '六つ目の入口',
        start,
        question: '白はポーンを置いて、今すぐリバーシへ変えたい。白と黒の両方に、置ける場所が6か所以上できるのは？',
        options: [
          { label: 'e4', square: 'e4', frames: [ready, declareChange(ready, 'reversi')] },
          { label: 'c4', square: 'c4', frames: [playTurn(start, place('c4', 'P'))] },
        ],
        correct: 0,
        explain: 'c4 では白黒ともに5か所。e4 なら白は c6 にも、黒は e3 と f3 にも置けます。黒の b3 はなくなり、両者とも6か所です。盤上の印はリバーシでの候補です。',
      };
    }
    case 'capture': {
      // service-scan3/2-2-000-00, row 2422
      const start = replay('reversi', [32858,33106,32778,33003,32938,33122,32940,32898,33097,32912,33024,
        32997,49154,2412,386,640,528,2218,346]);
      const take = move('f5', 'e5');
      const frames = [applyMove(start, take), playTurn(start, take, 'go')];
      return {
        title: '一手で二枚',
        start,
        question: 'チェックを受けた黒王は f5 から e5 へ移動し、囲碁に切り替えます。盤から消える白い駒は何枚？',
        options: [
          { label: 'e5 の1枚だけ', frames },
          { label: 'e5 と d5 の2枚', frames },
        ],
        correct: 1,
        explain: 'チェスの手で e5 を取り、その瞬間に d5 の上下左右がすべて黒に。囲碁に変わると呼吸点のない d5 も消えます。チェスを続けた場合は白のルークが g5 に上がって詰みます。',
      };
    }
    case 'crown': {
      // service-final256/0-0-000-00, row 0
      const before = replay('reversi', [33114,33122,33130,33106,32787,32916,33109,32811,32842,32937,33010]);
      const start = applyMove(before, place('b7', 'Q'));
      const enter = declareChange(start, 'chess');
      const reply = playTurn(enter, move('c7', 'd8'));
      const frames = [enter, reply, playTurn(reply, move('b7', 'd7'))];
      return {
        title: '王冠の行方',
        practice: before,
        start,
        question: '白が b7 にクイーンを置いた直後です。ここでチェスに変わると、白のキングはどちらにいますか？',
        options: [
          { label: 'd6 のキング', square: 'd6', frames },
          { label: 'e3 のルーク', square: 'e3', frames },
        ],
        correct: 1,
        explain: 'd6 は黒のビショップ c7 の利き。c7 を黒王に替えても隣り合うので、白王の継承が必要です。白は e3、黒は c7 が王を継ぎ、前の王はポーンになります。移行時のチェックには早い切り返しが使えず、黒王が d8 に逃げると白の Qd7 で詰みます。',
      };
    }
    case 'bishop': {
      // service-final64/2-2-000-01, row 1736
      const start = replay('reversi', [33114,33106,32778,32939,32941,33117,32862,32977,32930,33113,32984,
        33104,33011,32864,33065,32899,49153,33026]);
      const enter = playTurn(start, place('d3', 'B'), 'chess');
      const reply = playTurn(enter, move('c2', 'c3'));
      const other = playTurn(start, place('h4', 'K'), 'chess');
      return {
        title: '返す枚数より大事なこと',
        start,
        question: '白が一手打ってチェスへ。黒の合法手を一つに絞り、次の白の手で詰ませられるのは？',
        options: [
          { label: 'd3 にビショップ', square: 'd3', frames: [enter, reply, playTurn(reply, move('b4', 'b5'))] },
          { label: 'h4 にキング', square: 'h4', frames: [other, playTurn(other, move('c2', 'b2'))] },
        ],
        correct: 0,
        explain: 'h4 は5枚を返せますが、黒王には b2 への逃げ道があります。d3 は1枚。それでも a3 の白い駒が王を継ぎ、b2 を押さえます。黒王が c3 を取ると、白の b4–b5 でクイーンの利きが通って詰みです。',
      };
    }
  }
}
