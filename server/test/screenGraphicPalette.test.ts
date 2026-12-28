import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {analyzeScreenRgba,screenSourceInks,screenDeltaE2000,screenRgbToLab,type ScreenAnalysis} from '../../shared/screenAnalysis';

const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as [number,number,number];
const palettes=[
  ['#ffffff','#151515','#7596ab','#e9d8b8','#d59d2b','#825520'],
  ['#fffefa','#1a1517','#789269','#e4c5d6','#bf4381','#78294c'],
];
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
// Position-keyed texture: the illustrated shapes are byte-identical in the
// two variants. Only the extent of the white lettering is changed.
function noise(pixel:number,channel:number){let z=Math.imul(pixel+10291,0x85ebca6b)^Math.imul(channel+1337,0xc2b2ae35);z=Math.imul(z^(z>>>16),0x7feb352d);return ((z^(z>>>15))>>>0)/4294967295;}
function graphic(palette:readonly string[],level:number,side:number,outline:boolean,accent?:string){
  const c=createCanvas(900,760),ctx=c.getContext('2d');
  ctx.fillStyle=palette[0];ctx.strokeStyle=palette[0];ctx.lineWidth=7;ctx.font='bold 145px sans-serif';
  if(outline)ctx.strokeText('STUDIO',90,205);else ctx.fillText('STUDIO',90,205);
  ctx.fillStyle=palette[1];ctx.beginPath();ctx.ellipse(450,455,360,245,.13,0,Math.PI*2);ctx.fill();
  for(let j=2;j<5;j++){
    const offset=(j-2)*200;ctx.fillStyle=palette[j];ctx.beginPath();
    ctx.moveTo(140+offset,475);ctx.bezierCurveTo(180+offset,280,300+offset,250,310+offset,445);
    ctx.bezierCurveTo(340+(j-2)*180,650,160+offset,680,140+offset,475);ctx.fill();
  }
  if(palette[5]){ctx.fillStyle=palette[5];ctx.beginPath();ctx.moveTo(573,507);ctx.bezierCurveTo(615,516,690,495,697,462);ctx.bezierCurveTo(688,584,611,601,567,560);ctx.fill();}
  const source=ctx.getImageData(0,0,c.width,c.height);
  for(let i=0;i<source.data.length;i+=4)if(source.data[i+3])for(let k=0;k<3;k++)source.data[i+k]=clamp(source.data[i+k]+(noise(i/4,k)*2-1)*level);
  ctx.putImageData(source,0,0);
  if(accent){ctx.fillStyle=accent;ctx.fillRect(443,407,6,6);}
  const dest=createCanvas(side,Math.round(side*760/900)),dc=dest.getContext('2d');dc.drawImage(c,0,0,dest.width,dest.height);
  return {d:dc.getImageData(0,0,dest.width,dest.height).data,w:dest.width,h:dest.height};
}
function evaluate(palette:readonly string[],level:number,side:number,outline:boolean,accent?:string){const {d,w,h}=graphic(palette,level,side,outline,accent),source=d.slice();const expected=accent?[...palette,accent]:[...palette];const a=analyzeScreenRgba(d,w,h,{fabricHex:'#191919',technology:'plastisol',maxForms:12,book:expected.map((hex,i)=>({name:`Synthetic ${i}`,hex}))});assert.deepEqual(d,source);return a;}
function check(a:ScreenAnalysis,expected:readonly string[]){const inks=screenSourceInks(a.inks),used=new Set<string>();assert.notEqual(a.status,'empty',JSON.stringify(a));
  for(const hex of expected){const target=screenRgbToLab(rgb(hex));const best=inks.map(i=>({hex:i.sourceHex,d:screenDeltaE2000(target,screenRgbToLab(rgb(i.sourceHex)))})).sort((a,b)=>a.d-b.d)[0];assert.ok(best&&best.d<=7&&!used.has(best.hex),`${hex}: ${JSON.stringify(a)}`);used.add(best.hex);}
  assert.ok(inks.length<=expected.length+3,JSON.stringify(a));assert.equal(a.inks.filter(x=>x.role==='underbase').length,1);return inks.length;}

test('noisy graphic palette: filled vs outlined white lettering does not change the independent non-white inks',()=>{
  for(const palette of palettes)for(const level of [2,5])for(const side of [384,512,768]){
    const full=evaluate(palette,level,side,false),outline=evaluate(palette,level,side,true);
    const n=check(full,palette),m=check(outline,palette);assert.ok(Math.abs(n-m)<=2,JSON.stringify({full,outline}));
  }
});

test('a saturated micro accent between two less saturated palette colors must not disappear as an intermediate tint',()=>{
  const palette=['#f7f9ff','#101722','#7b8b59','#dea6bd','#8744aa'],accent='#ff3f71';
  for(const level of [0,2,5])for(const side of [512,768]){
    const a=evaluate(palette,level,side,false,accent);check(a,[...palette,accent]);
  }
});
