import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeScreenRgba,screenSourceInks,screenDeltaE2000,screenRgbToLab,type ScreenAnalysis} from '../../shared/screenAnalysis';
type RGB=readonly[number,number,number];
const palettes:RGB[][]=[[[192,160,91],[174,41,95],[11,68,95]],[[146,184,167],[173,59,12],[44,23,85]],[[173,176,198],[99,16,130],[24,55,42]]];
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const seed=(s:number,x:number,y:number,n:number)=>{let z=Math.imul(x+11451+n*173,0x85ebca6b)^Math.imul(y+s*87,0x9e3779b9);z=Math.imul(z^(z>>>16),0xc2b2ae35);return((z^(z>>>13))>>>0)/4294967295;};
function sample(palette:RGB[],s:number,accent?:number){
 const w=384,h=192,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  if(x<8||x>=w-8||y<8||y>=h-8)continue;
  const n=Math.floor(y/(h/3));if(y%(h/3)<4)continue;const color=palette[n];
  const a=seed(s,x,y,1);if(a<.1)continue;
  d.set([...color.map((v,k)=>clamp(v+(seed(s,x,y,k+5)-.5)*8)),Math.round(100+145*a)],(y*w+x)*4);
 }
 const shade=palette[2].map(v=>Math.round(v*.45)) as unknown as RGB;
 for(let n=0;n<16;n++){
  let x=18+19*n,y=150+4*(n%3);
  const pts=[[0,0,.45,64],[1,0,.65,95],[-1,0,.75,132],[0,1,.8,170],[0,-1,.86,195]];
  for(const [dx,dy,k,a] of pts)d.set([...palette[2].map(v=>Math.round(v*k)),a],((y+dy)*w+x+dx)*4);
  d.set([0,0,0,7],((y+3)*w+x+5)*4);if(n%3===0)d.set([0,0,0,7],((y+3)*w+x+6)*4);
 }
 if(accent!==undefined){
  const rgb=accent===0?shade:[0,0,0];const x=150,y=25;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)d.set([...palette[0],255],((y+dy)*w+x+dx)*4);
  d.set([...rgb,255],(y*w+x)*4);
 }
 return{d,w,h,shade}
}
const hex=(rgb:RGB)=>'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('');
const rgb=(s:string):RGB=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as [number,number,number];
const colorsOf=(a:ScreenAnalysis)=>screenSourceInks(a.inks);
function assertPrimary(a:ScreenAnalysis,palette:RGB[]){
 const inks=colorsOf(a);
 for(const target of palette)assert.ok(inks.some(i=>screenDeltaE2000(screenRgbToLab(rgb(i.sourceHex)),screenRgbToLab(target))<=4),hex(target)+' '+JSON.stringify(a));
}
test('alpha texture with dark boundary shades adds no pigment across unrelated hue families',()=>{
 for(const palette of palettes)for(const fabricHex of ['#191919','#ffffff','#405a80']){
  const p=sample(palette,43),source=p.d.slice();const book=palette.map((v,i)=>({name:'Test '+i,hex:hex(v)}));
  const result=analyzeScreenRgba(p.d,p.w,p.h,{book,technology:'plastisol',fabricHex,maxForms:4});
  assert.equal(result.status,'ok',JSON.stringify(result));assert.equal(result.inks.length,fabricHex==='#ffffff'?3:4);
  assertPrimary(result,palette);assert.deepEqual(p.d,source);assert.ok(Math.abs(colorsOf(result).reduce((s,i)=>s+i.coverage,0)-100)<.1);
 }
});
test('identical opaque dark shade and black micro accents in distressed art remain actual pigments',()=>{
 for(const palette of palettes)for(const mode of [0,1]){
  const p=sample(palette,43,mode);const accent=mode===0?p.shade:[0,0,0] as const;
  const book=[...palette,accent].map((v,i)=>({name:'Test '+i,hex:hex(v)}));
  const result=analyzeScreenRgba(p.d,p.w,p.h,{book,technology:'plastisol',fabricHex:'#191919',maxForms:6});
  assert.equal(result.status,'ok',JSON.stringify(result));assert.equal(result.inks.length,5,JSON.stringify(result));
  assertPrimary(result,palette);assert.ok(colorsOf(result).some(i=>screenDeltaE2000(screenRgbToLab(rgb(i.sourceHex)),screenRgbToLab(accent))<=3));
 }
});
