import { describe,expect,it } from 'vitest';
import { emptyBoard,isInCheck,quietSuccessor,succession,type Board,type Kind } from '../src';
import { S } from './helpers';

function position(kind:Kind):Board{
  const a=emptyBoard();
  a[S('e1')]={id:1,color:'W',kind:'K'};
  a[S('d1')]={id:2,color:'W',kind:'P'};
  a[S('a1')]={id:3,color:'W',kind};
  a[S('a8')]={id:4,color:'B',kind:'K'};
  a[S('h7')]={id:5,color:'B',kind:'P'};
  return a;
}

describe('王を替えて王手はかけられない',()=>{
  it('相手の王だけは替えられない。自分の王が次の候補で、駒の色・位置・IDは変わらない',()=>{
    const b=position('P'),s=quietSuccessor(b,'W',1)!;
    expect(s.kings).toEqual({W:S('d1'),B:S('a8')});
    expect(s.board[S('e1')]).toEqual({id:1,color:'W',kind:'P'});
    expect(s.board[S('d1')]).toEqual({id:2,color:'W',kind:'K'});
    expect(b).toEqual(position('P'));
    expect(quietSuccessor(b,'W',3)).toBeNull();
    b[S('d1')]=b[S('a1')]=null;
    expect(quietSuccessor(b,'W',1)).toBeNull();
  });
  it('通常の王手は可能。次の候補も王手なら第3候補に飛ばさない',()=>{
    const b=position('R');
    expect(isInCheck(succession(b,'W',1,false)!.board,'B')).toBe(true);
    expect(quietSuccessor(b,'W',1)).toBeNull();
    b[S('d1')]=null;
    expect(quietSuccessor(b,'W',1)!.kings.W).toBe(S('a1'));
  });
});
