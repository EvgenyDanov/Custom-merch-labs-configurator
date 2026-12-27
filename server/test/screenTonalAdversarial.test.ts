import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {analyzeScreenRgba, screenDeltaE2000, screenRgbToLab, type ScreenAnalysis, type ScreenAnalysisOptions, type ScreenInkSample} from '../../shared/screenAnalysis';

type Pixel = readonly [number, number, number, number];
const book:ScreenInkSample[] = [
  {name:'TEST red',hex:'#ef1814'}, {name:'TEST red shadow',hex:'#86170e'},
  {name:'TEST blue',hex:'#205be0'}, {name:'TEST blue shadow',hex:'#12346f'},
  {name:'TEST cream',hex:'#e2d9c6'}, {name:'TEST burnt orange',hex:'#c87921'},
  {name:'TEST black',hex:'#080808'}, {name:'TEST gray',hex:'#454545'},
  {name:'TEST silver',hex:'#999999'}, {name:'TEST white',hex:'#ebebeb'},
  {name:'TEST lime',hex:'#3fe02c'}, {name:'TEST purple',hex:'#a423c8'},
  {name:'TEST teal',hex:'#02acc6'}, {name:'TEST pink',hex:'#ef859a'},
];
const opts:ScreenAnalysisOptions={fabricHex:'#191919',technology:'plastisol',maxForms:6,book};
const clear:Pixel=[0,255,255,0];
const clamp=(v:number)=>Math.min(255,Math.max(0,Math.round(v)));
// Deterministic independent texture; this does not contain customer-image pixels.
function noise(x:number,y:number,n=0):number {
  let z=Math.imul(x+0x9e3779b9,0x85ebca6b)^Math.imul(y+0x165667b1,0xc2b2ae35)^Math.imul(n+1,0x27d4eb2d);
  z=Math.imul(z^(z>>>16),0x7feb352d);z=Math.imul(z^(z>>>15),0x846ca68b);
  return ((z^(z>>>16))>>>0)/4294967295;
}
function rgba(w:number,h:number,fn:(x:number,y:number)=>Pixel):Uint8ClampedArray {
  const d=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(fn(x,y),(y*w+x)*4);
  return d;
}
const run=(w:number,h:number,fn:(x:number,y:number)=>Pixel,o:Partial<ScreenAnalysisOptions>={})=>analyzeScreenRgba(rgba(w,h,fn),w,h,{...opts,...o});
const printInks=(result:ScreenAnalysis)=>result.inks.filter(x=>x.role==='ink');
const channels=(hex:string)=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)) as [number,number,number];
const isRed=(hex:string)=>{const [r,g,b]=channels(hex);return r>85&&r>g*1.6&&r>b*1.6;};
const isBlue=(hex:string)=>{const [r,g,b]=channels(hex);return b>60&&b>r*1.3&&b>g*1.3;};
const isLime=(hex:string)=>{const [r,g,b]=channels(hex);return g>100&&g>r*1.4&&g>b*1.4;};
const isNeutral=(hex:string)=>{const c=channels(hex);return Math.max(...c)-Math.min(...c)<=16;};
const assertBase=(a:ScreenAnalysis,n:number)=>assert.equal(a.inks.filter(x=>x.role==='underbase').length,n,JSON.stringify(a));
const assertFamily=(a:ScreenAnalysis,p:(hex:string)=>boolean,label:string)=>assert.ok(printInks(a).some(i=>p(i.sourceHex)),`${label}: ${JSON.stringify(a)}`);
const assertBounded=(a:ScreenAnalysis,min:number,max:number)=>{assert.equal(a.status,'ok',JSON.stringify(a));assert.ok(a.inks.length>=min&&a.inks.length<=max,JSON.stringify(a));};

// A neutral photographic tone range with both shadows and highlights; spatially
// continuous shading, roughened by a fine noisy dot texture rather than flat stripes.
function neutralPortrait(x:number,y:number):Pixel {
  const px=(x%274)/274,py=(y%85)/85;
  const field=Math.sin(px*Math.PI*5+Math.cos(py*4))*0.55+Math.sin(py*Math.PI*2.7)*0.45;
  const stipple=(noise(x,y)-.5)*.24+((x+y)%3===0?-.08:.04);
  const tone=clamp(125+Math.tanh((field+stipple)*2.8)*120+(noise(x,y,3)-.5)*16);
  return [tone,tone,tone,255];
}
function distressedRed(x:number,y:number):Pixel {
  // Deliberately use many distinct tonal values but approximately constant hue.
  const shadow=.45+.55*noise(x,y,5),r=clamp(246*shadow),g=clamp(9*shadow+noise(x,y,1)*5),b=clamp(6*shadow+noise(x,y,2)*5);
  if(noise(x,y,7)<.025)return [r,g,b,32+Math.round(100*noise(x,y,8))];
  return [r,g,b,255];
}
function tonalArtwork(x:number,y:number):Pixel {
  if(x<8||x>=280||y<8||y>=376)return clear;
  if((y>=8&&y<76)||(y>=188&&y<250))return x%49<7?clear:distressedRed(x,y);
  if((y>=80&&y<165)||(y>=254&&y<339))return neutralPortrait(x,y);
  if(y>=345&&y<376&&x>=110&&x<178)return [239,18,14,255];
  return clear;
}

test('тональный принт: текстурный красный с нейтральным изображением на тёмной ткани — формы по краскам, не по уровням яркости',()=>{
  const a=run(288,384,tonalArtwork);
  // Exact separation masks/technological underbase sharing remain production
  // decisions. A plausible 3–6 total forms includes neutral and red tones and
  // the required distinct underbase. Counting every gray value is erroneous.
  assertBounded(a,3,6);assertBase(a,1);assertFamily(a,isRed,'красная краска');assertFamily(a,isNeutral,'нейтральная краска');
});

test('реальный растр после уменьшения и премультипликации альфы сохраняет тональные семейства',()=>{
  const w=288,h=384,source=createCanvas(w,h),ctx=source.getContext('2d');
  const image=ctx.createImageData(w,h);image.data.set(rgba(w,h,tonalArtwork));ctx.putImageData(image,0,0);
  for(const height of [192,288,512]){
    const width=Math.round(w*height/h),proxy=createCanvas(width,height),p=proxy.getContext('2d');
    p.drawImage(source,0,0,width,height);const a=analyzeScreenRgba(p.getImageData(0,0,width,height).data,width,height,opts);
    assertBounded(a,3,6);assertBase(a,1);assertFamily(a,isRed,`red at ${width}×${height}`);assertFamily(a,isNeutral,'neutral');
  }
});

test('сходная тональная структура у зелёной, синей, пурпурной, золотистой и бирюзовой красок',()=>{
  const anchors=[
    [28,225,57], [30,95,235], [166,40,230], [234,166,21], [20,200,195],
  ] as const;
  for(const anchor of anchors){
    const a=run(288,384,(x,y)=>{
      const p=tonalArtwork(x,y);
      if(!p[3]||p[0]<=85||p[0]<=p[1]*1.6||p[0]<=p[2]*1.6)return p;
      const k=p[0]/246;
      return [clamp(anchor[0]*k),clamp(anchor[1]*k),clamp(anchor[2]*k),p[3]];
    });
    assertBounded(a,3,6);assertBase(a,1);assertFamily(a,isNeutral,'neutral');
    const norm=(c:readonly number[])=>{const m=Math.max(...c); return c.map(v=>v/m);};
    const n=norm(anchor);
    assertFamily(a,hex=>{
      const c=channels(hex);if(Math.max(...c)-Math.min(...c)<30)return false;
      const d=norm(c);return d.every((v,i)=>Math.abs(v-n[i])<.17);
    },String(anchor));
  }
});

test('нейтральный растровый полутон на белой ткани оценивается как печатная краска, а не десятки RGB-цветов',()=>{
  const a=run(274,85,neutralPortrait,{fabricHex:'#ffffff'});
  assertBounded(a,1,3);assertBase(a,0);assert.ok(printInks(a).every(i=>isNeutral(i.sourceHex)),JSON.stringify(a));
});

test('нейтральный полутон на тёмной ткани сохраняет подложку и разумное число нейтральных форм',()=>{
  const a=run(274,85,neutralPortrait);
  assertBounded(a,2,4);assertBase(a,1);assert.ok(printInks(a).every(i=>isNeutral(i.sourceHex)),JSON.stringify(a));
});

test('дискретные нейтральные плашки не превращаются в один полутон',()=>{
  const levels=[20,83,151,226];
  const a=run(160,96,(x)=>{const v=levels[Math.floor(x/40)];return [v,v,v,255];},{fabricHex:'#ffffff'});
  assert.equal(a.status,'ok',JSON.stringify(a));assertBase(a,0);
  assert.equal(printInks(a).length,levels.length,JSON.stringify(a));
});

test('раздельные серые плашки с небольшой текстурой остаются отдельными оттенками',()=>{
  for(const levels of [[21,75,143,224],[21,56,91,126,161,196,231]]){
    const a=run(levels.length*56,110,(x,y)=>{
      const i=Math.floor(x/56),inside=x%56>=3&&x%56<51&&y>=8&&y<=101;
      if(!inside||i>=levels.length)return clear;
      const v=clamp(levels[i]+Math.round((noise(Math.floor(x/6),Math.floor(y/6),11)-.5)*5));
      return [v,v,v,255];
    },{fabricHex:'#ffffff',maxForms:9});
    assert.notEqual(a.status,'empty',JSON.stringify(a));assertBase(a,0);
    // In a confident estimate each distinct spatial island must retain its own ink.
    if(a.status==='ok'){
      const observed=printInks(a).map(i=>channels(i.sourceHex)[0]);
      for(const level of levels)assert.ok(observed.some(v=>Math.abs(v-level)<=8),JSON.stringify(a));
    }
  }
});

test('два намеренно разных красных цвета сохраняются даже рядом с растровым фрагментом',()=>{
  const a=run(288,384,(x,y)=>y>=350&&x>=20&&x<70?[239,92,98,255]:y>=350&&x>205&&x<268?[155,50,45,255]:tonalArtwork(x,y),{maxForms:9});
  assert.notEqual(a.status,'empty',JSON.stringify(a));assertBase(a,1);
  // If the independency cannot be established, the correct fallback is manual
  // review. A positive estimate must retain two distinct red printing shades.
  if(a.status==='ok'){
    const candidates=printInks(a),used=new Set<string>();
    for(const flat of ['#ef5c62','#9b322d']){
      const target=screenRgbToLab(channels(flat));
      const near=candidates.map(i=>({hex:i.sourceHex,d:screenDeltaE2000(target,screenRgbToLab(channels(i.sourceHex)))})).sort((a,b)=>a.d-b.d)[0];
      assert.ok(near&&near.d<=5&&!used.has(near.hex),`${flat}: ${JSON.stringify(a)}`);used.add(near.hex);
    }
  }
});

test('несколько цветовых семейств в текстурном макете не сливаются под один Pantone',()=>{
  const a=run(288,360,(x,y)=>{
    if(x<4||x>283||y<4||y>355)return clear;
    if(y<120)return distressedRed(x,y);
    if(y<240){const k=.48+.52*noise(x,y,10);return [clamp(32*k),clamp(91*k),clamp(224*k),255];}
    return neutralPortrait(x,y);
  },{maxForms:9});
  assert.notEqual(a.status,'empty',JSON.stringify(a));assertBase(a,1);
  assertFamily(a,isRed,'red');assertFamily(a,isBlue,'blue');assertFamily(a,isNeutral,'neutral');
  if(a.status==='ok')assert.ok(a.inks.length<=8,JSON.stringify(a));
});

test('маленький независимый яркий акцент не исчезает в тональной текстуре',()=>{
  const a=run(288,384,(x,y)=>x>=18&&x<26&&y>=350&&y<356?[45,235,30,255]:tonalArtwork(x,y),{maxForms:8});
  assert.notEqual(a.status,'empty',JSON.stringify(a));assertBase(a,1);
  // A separately placed saturated color must stay a candidate even in manual
  // mode, rather than disappear to satisfy the form budget.
  assertFamily(a,isLime,'lime accent');
});

test('неограниченная многоцветная фотографическая текстура остаётся ручным расчётом',()=>{
  const a=run(256,256,(x,y)=>[clamp(noise(x,y,1)*255),clamp(noise(x,y,2)*255),clamp(noise(x,y,3)*255),255]);
  assert.equal(a.status,'manual',JSON.stringify(a));assertBase(a,1);
});

test('тональное распознавание не отключает проверку предела форм, ткани и книги',()=>{
  const above=run(288,384,tonalArtwork,{maxForms:2});assert.equal(above.status,'manual',JSON.stringify(above));assertBase(above,1);
  const unconstrained=run(288,384,tonalArtwork,{maxForms:32});
  assert.deepEqual(above.inks,unconstrained.inks,'physical candidates cannot be compressed to satisfy a configured equipment limit');
  const water=run(288,384,tonalArtwork,{technology:'water'});assert.equal(water.status,'manual',JSON.stringify(water));assertBase(water,0);
  const emptyBook=run(288,384,tonalArtwork,{book:[]});assert.equal(emptyBook.status,'manual',JSON.stringify(emptyBook));
});
