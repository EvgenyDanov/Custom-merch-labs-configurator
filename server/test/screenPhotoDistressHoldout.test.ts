import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000,type ScreenAnalysisOptions,type ScreenAnalysis} from '../../shared/screenAnalysis';

type RGB=readonly [number,number,number];
type Raster={w:number;h:number;d:Uint8ClampedArray};
type Case={id:string;kind:'photo'|'halftone'|'distress'|'accent';source:Raster;fabric:string;expected?:RGB[];max?:number};
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const sat=(v:number)=>Math.max(0,Math.min(1,v));
const hex=(rgb:readonly number[])=>'#'+rgb.map(v=>clamp(v).toString(16).padStart(2,'0')).join('');
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as [number,number,number];
const hash=(seed:number,x:number,y:number,n=0)=>{
  let z=Math.imul(seed+17,0x243f6a89)^Math.imul(x+0x9c01f337,0x6a09e667)^Math.imul(y+0x221b65c7,0x7f4a7c15)^Math.imul(n+1,0x85ebca6b);
  z=Math.imul(z^(z>>>16),0x7feb352d);z=Math.imul(z^(z>>>15),0x846ca68b);
  return ((z^(z>>>16))>>>0)/4294967295;
};
function hsv(h:number,s:number,v:number):RGB {
  const f=(n:number)=>{const k=(n+h/60)%6;return clamp(255*v*(1-s*Math.max(0,Math.min(k,4-k,1))));};
  return [f(5),f(3),f(1)];
}
function raster(w:number,h:number,pixel:(x:number,y:number)=>readonly number[]):Raster{
  const d=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(pixel(x,y).map(clamp),(y*w+x)*4);
  return {w,h,d};
}
function resized(g:Raster,w:number,h:number):Raster{
  const c=createCanvas(g.w,g.h),ctx=c.getContext('2d'),im=ctx.createImageData(g.w,g.h);im.data.set(g.d);ctx.putImageData(im,0,0);
  const out=createCanvas(w,h),oc=out.getContext('2d');oc.drawImage(c,0,0,w,h);return {w,h,d:oc.getImageData(0,0,w,h).data};
}
const book=Array.from({length:36},(_,i)=>i*10).flatMap(h=>[[.82,.85],[.67,.38],[.35,.90],[.52,.62]].map(([s,v])=>({name:'TEST '+[h,s,v].join('/'),hex:hex(hsv(h,s,v))})));
for(const v of [0,16,31,59,91,127,162,200,234,255])book.push({name:'TEST gray '+v,hex:hex([v,v,v])});
const options:ScreenAnalysisOptions={fabricHex:'#222222',technology:'plastisol',maxForms:6,book};
function nearest(a:ScreenAnalysis,color:RGB){
  return Math.min(...screenSourceInks(a.inks).map(c=>screenDeltaE2000(screenRgbToLab(rgb(c.sourceHex)),screenRgbToLab(color))));
}
// Independent physically-inspired smooth shading: coherent surface curvature,
// multiple material fields and colored lighting/reflections. Hue, value and
// saturation vary independently; not a single pigment scaled toward white/black.
function surface(seed:number,center:number,hueSpan:number,alphaCut:boolean):Raster{
  const w=260,h=212;
  return raster(w,h,(x,y)=>{
    const u=(x+.5)/w,v=(y+.5)/h,dx=(u-.51)/.49,dy=(v-.52)/.48;
    const r2=dx*dx+dy*dy;
    if(alphaCut&&r2>1.02)return [98,31,170,0];
    const shape=Math.sqrt(Math.max(0,1-Math.min(1,r2*.9)));
    const shadow=.48+.31*Math.sin(u*6.8+v*1.1)+.14*Math.sin(v*17+2*Math.cos(u*7));
    const weave=Math.sin(x*.83+Math.sin(y*.13)*2)*.018+Math.cos(y*.96)*.016;
    const hueField=.45*Math.sin(u*9+v*5)+.28*Math.cos(v*10+u*2)+.18*Math.sin(v*31-u*6);
    const saturation=sat(.49+.28*Math.cos(u*5-v*9)+.12*Math.sin(u*18+v*4)+.04*shape);
    const value=sat(.16+.48*shape+.30*shadow+.10*Math.sin(v*4-u*13)+weave);
    const color=hsv((center+hueSpan*hueField+360)%360,saturation,value);
    const fine=(hash(seed,x,y,1)-.5)*7;
    const blueReflection=11*sat(Math.sin(u*5.2-v*6.4));
    let out=color.map((c,i)=>c+fine*(1+i*.07)+(i===2?blueReflection:0));
    // Bright speculars and a colored reflected light alter natural saturation beyond shadow gradients.
    const spot=Math.exp(-((u-.34)**2*27+(v-.28)**2*55))*.3;
    out=out.map((c,i)=>c*(1-spot)+(i===0?250:i===1?238:211)*spot);
    return [...out,alphaCut?255*sat((1.02-r2)*28):255];
  });
}
// A deliberately difficult class: several related material hues within a
// narrow color range, strong detail texture and independent saturation vs
// lightness. Each band is still a full continuous material, not one ink tint.
function closeMaterial(seed:number,hue:number,transparent:boolean):Raster{
  const w=256,h=224;
  return raster(w,h,(x,y)=>{
    const u=x/w,v=y/h,dx=(u-.51)/.49,dy=(v-.52)/.48;
    const r2=dx*dx+dy*dy;
    if(transparent&&r2>=1.02)return [22,199,125,0];
    const material=.5+.3*Math.cos(v*9+u*5)+.2*Math.sin(u*19-v*6);
    const depth=sat(.5+.27*Math.sin(u*12-v*8)+.24*Math.cos(v*10+u*3)+.12*Math.sin(v*25-u*13));
    const hField=hue+13*Math.sin(u*5+v*11)+4*Math.sin(u*29-v*3);
    const saturation=sat(.50+.29*material+.05*Math.sin(u*9-v*2));
    const value=sat(.15+.73*depth+.10*material+.13*(hash(seed,x,y,3)-.5));
    const a=transparent?255*sat((1.02-r2)*28):255;
    return [...hsv((hField+360)%360,saturation,value),a];
  });
}
function limited(seed:number,colors:RGB[],neutral:boolean):Raster{
  const w=248,h=204;
  return raster(w,h,(x,y)=>{
    const u=x/w,v=y/h;
    if(x<8||x>=w-8||y<8||y>=h-8||y%95<4)return [22,199,125,0];
    const pigment=colors[Math.min(colors.length-1,Math.floor(v*colors.length))];
    const field=sat(.54+.24*Math.sin(u*15+v*6)+.19*Math.cos(v*18+u*2)+(hash(seed,x,y)-.5)*.24);
    const changed=neutral?pigment.map(c=>c+(255-c)*field):pigment.map(c=>c*(.30+.7*field));
    return [...changed,255];
  });
}
function worn(seed:number,palette:RGB[],edge:'clean'|'mixed'|'premul',accent?:RGB,opaqueBlack=false):Raster{
  const w=286,h=164;
  return raster(w,h,(x,y)=>{
    const u=x/w,v=y/h;
    const row=Math.min(2,Math.floor(v*3));
    const outside=x<7||x>=w-7||y%55<6||((x-21)%79<4&&y%27<18);
    if(outside)return opaqueBlack?[0,0,0,255]:[19,55,210,0];
    if(accent&&x>=w-20&&x<w-12&&y>=61&&y<69)return [...accent,255];
    const color=palette[row];
    const n=hash(seed,x,y),chunk=hash(seed,Math.floor(x/4),Math.floor(y/3),2);
    if(n<.10||chunk<.075)return [0,0,0,0];
    const alpha=n<.30||chunk<.23?Math.round(20+210*hash(seed,x,y,3)):255;
    const grain=(hash(seed,x,y,4)-.5)*5;
    let c=color.map(v=>v+grain);
    if(alpha<255&&edge==='premul')c=c.map(v=>v*(alpha/255));
    if(alpha<255&&edge==='mixed')c=c.map((v,i)=>v*(alpha/255)+(i===1?18:5)*(1-alpha/255));
    return [...c,alpha];
  });
}
const p1:RGB[]=[[196,155,64],[201,42,62],[7,83,64]];
const p2:RGB[]=[[218,211,185],[54,40,130],[29,120,176]];
const p3:RGB[]=[[211,118,33],[33,154,113],[42,50,151]];
// Frozen before any candidate implementation, seeded independently of the
// two user examples. Synthetic ground truth is intended ink families, not a
// claimed ability to automatically separate arbitrary photographic imagery.
const cases:Case[]=[];
for(const [seed,h,span] of [[3383,21,34],[10061,38,28],[4147,197,36],[773,307,45],[9251,127,192]] as const)for(const cut of [false,true]){
  const source=surface(seed,h,span,cut);
  cases.push({id:'natural-'+seed+'-'+cut,kind:'photo',source:cut?resized(source,195,159):source,fabric:cut?'#283344':'#ffffff'});
}
for(const [seed,h] of [[8641,17],[16747,213],[9677,326],[6067,76]] as const)for(const cut of [false,true]){
  const source=closeMaterial(seed,h,cut);
  cases.push({id:'related-materials-'+seed+'-'+cut,kind:'photo',source:cut?resized(source,199,174):source,fabric:cut?'#283344':'#ffffff'});
}
for(const [seed,pigment] of [[11399,[47,47,47]],[8527,[174,45,24]],[5519,[26,89,141]]] as [number,RGB][])for(const two of [false,true]){
  const colors=two?[pigment,[128,128,128] as RGB]:[pigment];
  const source=limited(seed,colors,true);
  cases.push({id:'limited-'+seed+'-'+two,kind:'halftone',source:two?resized(source,196,161):source,fabric:'#ffffff'});
}
for(const [seed,palette] of [[5021,p1],[7039,p2],[10453,p3]] as [number,RGB[]][])for(const edge of ['clean','mixed','premul'] as const){
  const source=worn(seed,palette,edge);
  cases.push({id:'worn-'+seed+'-'+edge,kind:'distress',source:edge==='clean'?source:resized(source,212,121),fabric:'#191919',expected:palette,max:6});
}
for(const [seed,palette,accent] of [[2017,p1,[5,23,19]],[3413,p2,[19,10,42]],[9923,p3,[0,0,0]]] as [number,RGB[],RGB][])for(const mode of ['small','opaque-background']){
  const source=worn(seed,palette,'clean',mode==='small'?accent:undefined,mode==='opaque-background');
  cases.push({id:'guard-'+seed+'-'+mode,kind:'accent',source,fabric:'#292929',expected:[...palette,mode==='small'?accent:[0,0,0]],max:6});
}
const report=process.env.CML_HOLDOUT_REPORT==='1';
test('independent photographic and distressed-art holdout',()=>{
  let falseAuto=0,limitedAuto=0,distressAuto=0,distressExact=0,accentAuto=0,lost=0;
  const rows:string[]=[];
  for(const c of cases){
    const a=analyzeScreenRgba(c.source.d,c.source.w,c.source.h,{...options,fabricHex:c.fabric});
    const errors=c.expected?.map(col=>Number(nearest(a,col).toFixed(2)))??[];
    rows.push([c.id,c.kind,a.status,a.inks.length,a.mode??'-',a.reviewCodes?.join(',')??'-',errors.join(','),screenSourceInks(a.inks).map(i=>i.sourceHex).join(',')].join('\t'));
    if(c.kind==='photo'&&a.status==='ok')falseAuto++;
    if(c.kind==='halftone'&&a.status==='ok')limitedAuto++;
    if(c.kind==='distress'&&a.status==='ok'&&a.inks.length<=c.max!)distressAuto++;
    if(c.kind==='distress'&&a.status==='ok'&&a.inks.length===4)distressExact++;
    if(c.kind==='accent'&&a.status==='ok')accentAuto++;
    if(c.expected&&a.status==='ok'&&errors.some(d=>d>8))lost++;
  }
  console.log(rows.join('\n')+'\nSUMMARY '+JSON.stringify({cases:cases.length,falseAuto,limitedAuto,distressAuto,distressExact,accentAuto,lost}));
  if(report)return;
  // Physically independent appearance characteristics are more important than
  // a fixed RGB count. Require no unsafe automatic estimates while keeping
  // representative true limited-ink layouts automatic.
  assert.equal(falseAuto,0,'photographic surfaces cannot receive confident spot-price estimates');
  assert.ok(limitedAuto>=4,'non-photographic monochrome/duotone raster must not all be routed away');
  assert.ok(distressAuto>=6,'distressed three-ink sources should usually price automatically');
  assert.ok(distressExact>=6,'most genuinely three-ink layouts should produce exactly four physical forms with the white base');
  assert.ok(accentAuto>=5,'do not route all genuine dark accents to manual review');
  assert.equal(lost,0,'no automatic estimate can discard a genuinely independent source accent');
});
