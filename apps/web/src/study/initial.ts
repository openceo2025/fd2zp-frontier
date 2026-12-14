import { BETA1_ID, legalMoves, newGame, parseSquare, playTurn, type GameState, type Kind } from '@three-rules/engine';

// ai/browser/line.mjs frontier-b1 a8 --verify で配信中のAIが全ての白手を再現する。
// 初手は指定。黒3〜25手目はA50の8回探索。黒27手目からは変更時の全応手読み。
const placements = [
  'Pc4 Pc3 Pd3 Pc5 Pf6 Pe3 Pe2 Rf1 Pc2 Rc1',
  'Pb2 Ke6 Bd6 Qa1 Rb1 Pe7 Rd8 Nf8 Bd7 Pc7',
  'Nc6 Nb5 Qc8 Pb7 Nb6 Pg7 Kg6',
].join(' ').split(' ');

export function openingLine() {
  const frames = [newGame('reversi', BETA1_ID)];
  for (const [i,m] of placements.entries()) {
    const last = frames.at(-1)!;
    const put = {type:'place', kind:m[0] as Kind, at:parseSquare(m.slice(1))} as const;
    frames.push(playTurn(last,put,i===26 ? 'chess' : undefined));
  }
  const pawn=playTurn(frames[26]!,{type:'place',kind:'P',at:parseSquare('g6')},'chess');
  frames.push(playTurn(frames[27]!,{type:'move',from:parseSquare('d7'),to:parseSquare('e8')}));
  frames.push(playTurn(frames[28]!,{type:'move',from:parseSquare('d8'),to:parseSquare('e8')}));
  return {frames,pawn,replyCount:legalMoves(pawn).length};
}

export function followsLine(game:GameState,frames:GameState[]) {
  return game.log.length===29 && game.log.every((m,i)=>{
    const ref=frames[i+1]!.log[i]!;
    return m.text===ref.text && m.change?.to===ref.change?.to;
  });
}
