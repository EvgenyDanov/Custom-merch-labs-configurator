import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findGrayPlateaus} from '../../shared/screenGrayPlateaus';
const w=512,h=512;
function raster(fn:(x:number,y:number)=>readonly [number,number]){
  const d=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const [gray,alpha]=fn(x,y),i=(y*w+x)*4;d.set([gray,gray,gray,alpha],i);
  }
  return d;
}
test('observed recurrent discrete flat cores retain both gray source modes',()=>{
  const d=raster((x,y)=>[(x%64>8&&x%64<49&&y%64>9&&y%64<50)?((Math.floor(x/64)+Math.floor(y/64))%2?184:77):0,255]);
  const before=d.slice();const modes=findGrayPlateaus(d,w,h,()=>true);
  assert.deepEqual(modes.map(m=>m.tone).sort((a,b)=>a-b),[77,184]);
  assert.ok(modes.every(m=>m.components>=4&&m.prominence>=10));
  assert.deepEqual(d,before);
});
test('smooth opaque linear, radial, sigmoid and clipped ramps supply no repeated plateau evidence',()=>{
  for(const fn of [(x:number,y:number)=>30+200*x/w,(x:number,y:number)=>30+170*Math.hypot(x-256,y-256)/362,(x:number,y:number)=>65+125/(1+Math.exp(-(x-256)/25)),(x:number,y:number)=>Math.min(184,Math.max(77,20+240*x/w))]){
    const d=raster((x,y)=>[fn(x,y),255]);
    assert.deepEqual(findGrayPlateaus(d,w,h,()=>true),[]);
  }
});
test('varying authored alpha, halftone binary dots and caller family exclusion do not add gray modes',()=>{
  const alpha=raster((x,y)=>[184,x/2]);
  const dots=raster((x,y)=>[(x%7-3)**2+(y%7-3)**2<7*x/w?184:0,255]);
  assert.deepEqual(findGrayPlateaus(alpha,w,h,()=>true),[]);
  assert.deepEqual(findGrayPlateaus(dots,w,h,()=>true),[]);
  const patches=raster((x,y)=>[x%64<32&&y%64<32?184:77,255]);
  assert.deepEqual(findGrayPlateaus(patches,w,h,()=>false),[]);
});
