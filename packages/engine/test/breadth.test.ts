import { expect, test } from 'vitest';
import {
  BETA, BETA_ID, newGame, parseSquare, playTurn, type Kind,
} from '../src/index';
import { reversiLegalPoints } from '../src/reversi';

// docs/FRONTIER_BREADTH.md の証明の前提を確かめる。すべての図を列挙する必要はない。
const gaps = new Set('b1 f1 d2 h2 a3 g3 c4 e4 c5 h5 a6 f6 d7 h7 b8 f8'.split(' ').map(parseSquare));
const cells = Array.from({length:64}, (_,i)=>i).filter(i => !gaps.has(i));
const segments = ['f1 e2 d3 c4','h2 h3 h4 h5','a3 a4 a5 a6','e4 f5 g6 h7','c5 d6 e7 f8'];
const extra = ['b1 c1 d1','d2 e3 f4','g3 g4 g5','f6 g7 h8','d7 c7 b7','b8 c8 d8'];
const rays = [...segments,...extra].map(s=>s.split(' ').map(parseSquare));

function choose(n:number,k:number):bigint {
  let a = 1n;
  for(let j=1; j<=k; j++) a = a * BigInt(n+1-j)/BigInt(j);
  return a;
}

test('48か所のどこに置いても、常に隣に空きがある。端の折り返しや斜めは不可', () => {
  expect(cells.length).toBe(48);
  for(const c of cells) {
    expect([...gaps].some(h => Math.abs((c%8)-(h%8))+Math.abs((c>>3)-(h>>3)) === 1)).toBe(true);
  }
  const touched = new Set<number>();
  for (const ray of rays) {
    const a=ray[0]!, b=ray[1]!;
    for(const [i,s] of ray.entries()) {
      expect(touched.has(s)).toBe(false);
      touched.add(s);
      expect(gaps.has(s)).toBe(i===0 || i===3);
      expect(s%8).toBe((a%8)+i*((b%8)-(a%8)));
      expect(s>>3).toBe((a>>3)+i*((b>>3)-(a>>3)));
    }
  }
  const kinds = choose(24,1)*choose(23,1)*choose(22,2)*choose(20,2)*choose(18,2);
  expect(kinds).toBe(3706773840n);
  const count = (q:number) => 32n*choose(2*q,q)*choose(38-4*q,19-2*q)*kinds**2n;
  expect(choose(48,24)*kinds**2n).toBe(443087630897200567046087679360000n);
  expect(count(0)).toBe(15540800468257870555314216960000n);
  expect(count(2)).toBe(409217558724402492820783104000n);
});

test('最初の5本すべての向きについて実際に48手再生し、両色に8か所以上残せる例を作る', () => {
  expect(BETA.reversiPoints).toBeLessThanOrEqual(8);
  expect(BETA.firstFrom).toBeLessThanOrEqual(48);
  for(let mask=0;mask<32;mask++) {
    const black:number[]=[],white:number[]=[];
    for(const [j,r] of rays.entries()) {
      const flip = j<5 ? !!(mask&(1<<j)) : j%2===1;
      black.push(r[flip?1:2]!);
      white.push(r[flip?2:1]!);
    }
    const rest=cells.filter(c=>!black.includes(c) && !white.includes(c));
    black.push(...rest.slice(0,13));
    white.push(...rest.slice(13));
    const kinds = 'KQRRBBNN'+'P'.repeat(16);
    for (const version of [undefined, BETA_ID]) {
      let s=newGame('go',version);
      for(let i=0;i<48;i++) {
        const at=(i%2 ? white : black)[i>>1]!;
        s=playTurn(s,{type:'place',at,kind:kinds[i>>1] as Kind},i===47?'reversi':undefined);
      }
      expect(s.log).toHaveLength(48);
      expect(s.removed).toHaveLength(0);
      expect(s.mode).toBe('reversi');
      for(const side of ['W','B'] as const) expect(reversiLegalPoints(s.board,side).length).toBeGreaterThanOrEqual(8);
    }
  }
});
