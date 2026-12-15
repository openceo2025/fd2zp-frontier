// 固定した4×4の内側だけで呼吸点と返せる場所が保証できる図を数える。
// Node 単体で動く。node browser/tiles.mjs --report
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {setPriority,constants} from 'node:os';
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function prepared(n) {
  assert.ok(Number.isInteger(n)&&n>0&&n<=4);
  const size=1<<(n*n),all=size-1,adj=new Uint16Array(size),bits=new Uint8Array(size);
  const moves=[];
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
    if(!(dx||dy))continue;
    const step=new Uint16Array(size);
    for(let i=0;i<n*n;i++){
      const a=i%n+dx,b=Math.floor(i/n)+dy;
      if(a>=0&&a<n&&b>=0&&b<n)step[1<<i]=1<<(a+n*b);
    }
    for(let s=1;s<size;s++){
      step[s]=step[s&(s-1)]|step[s&-s];
      if(!dx||!dy)adj[s]|=step[s];
    }
    moves.push(step);
  }
  for(let s=1;s<size;s++)bits[s]=1+bits[s&(s-1)];
  function live(color,air){
    let seen=color&air;
    while(seen!==color){
      const more=adj[seen]&color&~seen;
      if(!more)return false;
      seen|=more;
    }
    return true;
  }
  function place(self,other,empty){
    let out=0;
    for(let d=0;d<8;d++){
      const shift=moves[d];
      const one=shift[self]&other;
      // 長さ4までの直線で、間に石は高々2個。
      if(one)out|=shift[one | (shift[one]&other)];
    }
    return out&empty;
  }
  return {size,all,adj,bits,live,place};
}

export function histogram(n=4,limit=5) {
  const {size,all,adj,bits,live,place}=prepared(n);
  const base=limit+1;
  const hist=new Uint32Array((n*n+1)**2*base**2);
  let tried=0,valid=0;
  for(let b=0;b<size;b++){
    const rest=all^b;
    for(let w=rest;;w=(w-1)&rest){
      const empty=rest^w,air=adj[empty];
      tried++;
      if(live(b,air)&&live(w,air)){
        const p=Math.min(limit,bits[place(b,w,empty)]);
        const q=Math.min(limit,bits[place(w,b,empty)]);
        hist[((bits[b]*(n*n+1)+bits[w])*base+p)*base+q]++;
        valid++;
      }
      if(!w)break;
    }
  }
  assert.equal(tried,3**(n*n));
  const classes=[];
  for(let i=0;i<hist.length;i++){
    if(!hist[i])continue;
    const bw=Math.floor(i/base**2);
    classes.push([Math.floor(bw/(n*n+1)),bw%(n*n+1),Math.floor(i/base)%base,i%base,hist[i]]);
  }
  assert.equal(classes.reduce((sum,v)=>sum+v[4],0),valid);
  return {tried,valid,classes};
}

// 2区画をまとめるまでの合計は3^32 = 1,853,020,188,851,841 以下で整数精度内。
// 左右・上下は区別し、回転・鏡映で同一視しない。
export function combine({classes},limit=5){
  const size=33,base=limit+1;
  const half=new Float64Array(size**2*base**2);
  for(const [b,w,p,q,n]of classes)for(const [d,e,u,v,m]of classes){
    const j=((b+d)*size+w+e)*base**2+Math.min(limit,p+u)*base+Math.min(limit,q+v);
    half[j]+=n*m;
  }
  const pieces=new Map();
  for(let j=0;j<half.length;j++)if(half[j]){
    const k=Math.floor(j/base**2),b=Math.floor(k/size),w=k%size;
    if(!pieces.has(b-w))pieces.set(b-w,[]);
    assert.ok(Number.isSafeInteger(half[j]));
    pieces.get(b-w).push([b+w,Math.floor(j/base)%base,j%base,BigInt(half[j])]);
  }
  const ans=new Map();
  for(const [z,a]of pieces)for(const delta of [0,1]){
    const other=pieces.get(delta-z);
    if(!other)continue;
    for(const [s,p,q,n]of a)for(const [t,u,v,m]of other){
      if(p+u<limit||q+v<limit)continue;
      ans.set(s+t,(ans.get(s+t)??0n)+m*n);
    }
  }
  return ans;
}

const fact=[1n];
for(let i=1;i<=64;i++)fact.push(fact[i-1]*BigInt(i));

export function pieces(n){
  // 各色のキングは必ず1個。残りの手番で使う内訳は互いに重ならない。
  let sum=0n;
  for(let q=0;q<=1;q++)for(let r=0;r<=2;r++)for(let b=0;b<=2;b++)for(let h=0;h<=2;h++){
    const p=n-1-q-r-b-h;
    if(p>=0)sum+=fact[n]/(fact[q]*fact[r]*fact[b]*fact[h]*fact[p]);
  }
  return sum;
}

export function count(limit=5){
  const {classes,tried,valid}=histogram(4,limit);
  const digest=createHash('sha256').update(JSON.stringify(classes)).digest('hex');
  const rows=[];
  let total=0n,histories=0n;
  for(const [plies,colors]of [...combine({classes},limit)].sort((a,b)=>a[0]-b[0])){
    if(plies<16)continue;
    const b=Math.ceil(plies/2),w=Math.floor(plies/2);
    const boards=colors*pieces(b)*pieces(w);
    const orders=boards*fact[b-1]*fact[w-1];
    total+=boards;
    histories+=orders;
    rows.push({plies,colors:String(colors),black:String(pieces(b)),white:String(pieces(w)),boards:String(boards)});
  }
  assert.ok(total>0n);
  return {limit,tried,valid,bins:classes.length,digest,rows,total:String(total),histories:String(histories)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL);
  const result=count();
  const best=result.rows.toSorted((a,b)=>Number(BigInt(b.boards)-BigInt(a.boards)))[0];
  console.log(result.tried,result.valid,result.bins,result.total,result.histories,best);
  if(process.argv.includes('--report')){
    const path=new URL('../reports/frontier-next/tiles.json',import.meta.url);
    const json=JSON.stringify(result,null,2)+'\n';
    if(existsSync(path))assert.equal(readFileSync(path,'utf8').replaceAll('\r',''),json);
    else writeFileSync(path,json);
  }
}
