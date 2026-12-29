import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractV2Regions,type V2Rgb} from '../../shared/screenV2Regions';
import {reduceV2Palette} from '../../shared/screenV2Reduction';
const K:V2Rgb=[17,19,21],PAPER:V2Rgb=[220,204,181],A:V2Rgb=[23,57,139],B:V2Rgb=[229,176,35],G:V2Rgb=[43,145,98];
const mid=(a:V2Rgb,b:V2Rgb):V2Rgb=>[Math.round((a[0]+b[0])/2),Math.round((a[1]+b[1])/2),Math.round((a[2]+b[2])/2)];
function hash(n:number){n=Math.imul(n^0x9e3779b9,0x85ebca6b);n=Math.imul(n^(n>>>13),0xc2b2ae35);return (n^(n>>>16))>>>0;}
function diagnostic(n:number,paint:(x:number,y:number,i:number)=>V2Rgb){
 const d=new Uint8Array(n*n*4);
 for(let i=0;i<n*n;i++)d.set([...paint((i%n+.5)/n,(Math.floor(i/n)+.5)/n,i),255],4*i);
 const r=extractV2Regions(d,n,n),labels=r.labels.slice(),rgb=d.slice(),q=reduceV2Palette(d,n,n,r,'#ffffff');
 assert.deepEqual(d,rgb);assert.deepEqual(r.labels,labels);
 return {r,q};
}
test('exact interleaved diffuse accent only revokes certainty, does not remove a candidate',()=>{
 const M=mid(K,PAPER),{r,q}=diagnostic(512,(_x,_y,i)=>hash(i)%11<6?K:hash(i)%11<9?PAPER:M);
 assert.equal(r.candidates.find(c=>c.rgb.join(',')===M.join(','))?.kind,'accent');
 assert.deepEqual(q.ambiguousDependent,[M]);assert.deepEqual(q.removed,[]);
 assert.equal(q.reconstruction.palette.length,3);
});
test('binary texture, independent midpoint isolated marks, thin curve and separate chromatic detail are not vetoed by this extension',()=>{
 const M=mid(A,B);
 const binary=diagnostic(512,(_x,_y,i)=>hash(i+801)%19<9?A:B);
 assert.deepEqual(binary.q.ambiguousDependent,[]);
 for(const c of [M,G]){
  const dots=diagnostic(c===M?512:256,(u,v)=>[.58,.65,.76,.87].some((cx,j)=>Math.hypot(u-cx,v-.35-j*.11)<.0038)?c:u<.47?A:B);
  assert.deepEqual(dots.q.ambiguousDependent,[]);
 }
 const curve=diagnostic(512,(u,v)=>Math.abs(v-(.52+.22*Math.sin(13*u)))<.0035?M:u<.45?A:B);
 assert.deepEqual(curve.q.ambiguousDependent,[]);
});
