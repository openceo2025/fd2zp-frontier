import {
  BETA1_ID, declareChange, declineChange, legalMoves, newGame, parseSquare, playTurn, type GameState,
} from '@three-rules/engine';
import a8 from '../../../../ai/reports/frontier-next/line-frontier-b1-a8.json';
import b8 from '../../../../ai/reports/frontier-next/line-frontier-b1-b8.json';
import b64 from '../../../../ai/reports/frontier-next/line-frontier-b1-b64.json';
import a64 from '../../../../ai/reports/frontier-next/line-frontier-b1-a64.json';
import b256 from '../../../../ai/reports/frontier-next/line-frontier-b1-b256.json';
import a256 from '../../../../ai/reports/frontier-next/line-frontier-b1-a256.json';
import { perform } from './read';

// ai/browser/line.mjs frontier-b1 {a8,b8,b64,a64,b256,a256} --verify で初手から終局まで元のAIを再現。
// 指定初手と途中の黒手を区別し、A50が実際に指した応手を常に分岐の先頭に置く。
interface RecordLine {
  where: number;
  turns: (number|null)[][];
  proof: {lines: Partial<Record<string,number[]>>};
}

export const records = [a8,b8,b64,a64,b256,a256].flatMap(file=>file.wins.map((line:RecordLine)=>({
  line, player: file.spec.method[0]==='a' ? 'A50' : 'B40', sims: Number(file.spec.method.slice(1)),
})));

function advance(s:GameState,move:number,to:number|null=null) {
  const after=perform(s,move);
  if (to===0) return declareChange(after,'chess');
  if (to!==null) throw new Error('Unexpected switch in opening record');
  return after.stage==='change' ? declineChange(after) : after;
}

export function openingLine(index=0) {
  const {line,player,sims}=records[index]!;
  const pivot=line.where, end=pivot+2;
  const frames=[newGame('reversi', BETA1_ID)];
  for (const [token,to] of line.turns) frames.push(advance(frames.at(-1)!,token!,to));
  const from=frames[pivot-1]!;
  const position=frames[pivot]!;
  const replies=line.proof.lines;
  const actual=line.turns[pivot]![0]!;
  const answer=line.turns[pivot+1]![0]!;
  if (!replies[actual]?.includes(answer) || !frames[end]?.result)
    throw new Error('Mismatch between reference and mate tree');
  const other=Object.keys(replies).map(Number).filter(t=>t!==actual)
    .sort((a,b)=>replies[a]!.length-replies[b]!.length || a-b);
  const tree=[actual,...other].map(t=>{
    const after=advance(position,t);
    const answers=replies[t]!.slice();
    if (t===actual) answers.unshift(...answers.splice(answers.indexOf(answer),1));
    return {after,mates:answers.map(m=>advance(after,m))};
  });
  const pawn=index===0 ? playTurn(from,{type:'place',kind:'P',at:parseSquare('g6')},'chess') : null;
  const count=(color:string)=>from.board.filter(p=>p?.color===color).length;
  return {frames,tree,pivot,end,pawn,replyCount:pawn?legalMoves(pawn).length:0,
    player,sims,black:count('B'),white:count('W')};
}

export function followsLine(game:GameState,frames:GameState[]) {
  return game.log.length===frames.length-1 && game.log.every((m,i)=>{
    const ref=frames[i+1]!.log[i]!;
    return m.text===ref.text && m.change?.to===ref.change?.to;
  });
}
