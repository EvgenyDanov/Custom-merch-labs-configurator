import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {analyzeScreenRgba,screenSourceInks, screenDeltaE2000, screenRgbToLab, type ScreenAnalysis, type ScreenAnalysisOptions, type ScreenInkSample} from '../../shared/screenAnalysis';

type RGB=readonly [number,number,number];
type Pixel=readonly [number,number,number,number];
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const clear:Pixel=[0,255,255,0];
const hex=(rgb:readonly number[])=>'#'+rgb.map(v=>clamp(v).toString(16).padStart(2,'0')).join('');
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as [number,number,number];
function hsv(h:number,s:number,v:number):RGB {
  const f=(n:number)=>{const k=(n+h/60)%6;return clamp(255*v*(1-s*Math.max(0,Math.min(k,4-k,1))));};
  return [f(5),f(3),f(1)];
}
const hue=(c:RGB)=>{const [r,g,b]=c,m=Math.max(...c),d=m-Math.min(...c);return d?((m===r?(g-b)/d:m===g?(b-r)/d+2:(r-g)/d+4)*60+360)%360:0;};
const hueDelta=(a:number,b:number)=>Math.min(Math.abs(a-b),360-Math.abs(a-b));
function hash(seed:number,x:number,y:number,n=0):number {
  let z=Math.imul(seed+31,0x6ac690c5)^Math.imul(x+0x9e3779b9,0x85ebca6b)^Math.imul(y+0x165667b1,0xc2b2ae35)^Math.imul(n+1,0x27d4eb2d);
  z=Math.imul(z^(z>>>16),0x7feb352d);z=Math.imul(z^(z>>>15),0x846ca68b);
  return ((z^(z>>>16))>>>0)/4294967295;
}
function rgba(w:number,h:number,fn:(x:number,y:number)=>Pixel){
  const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(fn(x,y),(y*w+x)*4);return d;
}
const book:ScreenInkSample[]=[];
// Synthetic, evenly spaced swatches. No proprietary book or user colors.
for(let h=0;h<360;h+=15)for(const [s,v] of [[.85,.9],[.75,.48],[.35,.95],[.42,.65]])book.push({name:`TEST ${h}/${s}/${v}`,hex:hex(hsv(h,s,v))});
for(const v of [0,20,45,75,105,145,185,225,255])book.push({name:`TEST gray ${v}`,hex:hex([v,v,v])});
const opts:ScreenAnalysisOptions={fabricHex:'#171717',technology:'plastisol',maxForms:9,book};
const ink=(a:ScreenAnalysis)=>screenSourceInks(a.inks);
const nearHue=(a:ScreenAnalysis,h:number,tol=24)=>ink(a).some(i=>{const c=rgb(i.sourceHex),max=Math.max(...c),min=Math.min(...c);return max-min>=23&&hueDelta(hue(c),h)<=tol;});
const neutral=(a:ScreenAnalysis)=>ink(a).some(i=>{const c=rgb(i.sourceHex);return Math.max(...c)-Math.min(...c)<=17;});
const nearest=(a:ScreenAnalysis,c:RGB)=>Math.min(...ink(a).map(i=>screenDeltaE2000(screenRgbToLab(c),screenRgbToLab(rgb(i.sourceHex)))));
const brief=(a:ScreenAnalysis)=>JSON.stringify({status:a.status,mode:a.mode,inks:a.inks.map(x=>[x.role,x.sourceHex,x.tonalRole]),reason:a.reason});
function general(a:ScreenAnalysis,fabricHex:string,maxForms:number){
  assert.notEqual(a.status,'empty',brief(a));assert.equal(a.inks.filter(x=>x.role==='underbase').length,fabricHex==='#ffffff'?0:1,brief(a));
  if(a.status==='ok')assert.ok(a.inks.length<=maxForms,brief(a));
}
function expectedHues(a:ScreenAnalysis,hues:readonly number[],requireNeutral=false){
  // Only an automatic estimate can underquote. A manual result preserves the
  // analysis but requires a technologist; it is not an erroneous low price.
  if(a.status!=='ok')return;
  for(const h of hues)assert.ok(nearHue(a,h),`missing independent hue ${h}: ${brief(a)}`);
  if(requireNeutral)assert.ok(neutral(a),`missing neutral ink: ${brief(a)}`);
}
function textured(seed:number,x:number,y:number,h:number,tinted:boolean):Pixel{
  const anchor=hsv(h,.68+.23*hash(seed,0,0),.78+.18*hash(seed,1,1));
  const field=(Math.sin(x*.117+Math.cos(y*.071)*1.2)+Math.cos(y*.139))*0.22+hash(seed,x,y)*.56;
  const t=Math.max(0,Math.min(1,.5+field));
  const base=tinted&&t>.67?anchor.map(v=>v+(255-v)*(t-.67)*2.65):anchor.map(v=>v*(.18+.82*t));
  const grain=(hash(seed,x,y,2)-.5)*7;
  const c=base.map((v,i)=>clamp(v+grain*(i===0?1:.6))) as [number,number,number];
  const alpha=hash(seed,x,y,3)<.03?clamp(12+243*hash(seed,x,y,4)):255;
  return [...c,alpha];
}
function gray(seed:number,x:number,y:number):Pixel{
  const shape=Math.sin((x+seed%9)*.103)*.55+Math.cos(y*.121+Math.sin(x*.045))*.45;
  const v=clamp(124+119*Math.tanh(shape*3)+(hash(seed,x,y)-.5)*40);
  return [v,v,v,255];
}
function graphic(seed:number,hues:readonly number[],o:{tint:boolean;white?:boolean;gray?:boolean;accent?:number;opaqueBlack?:boolean}):{w:number;h:number;d:Uint8ClampedArray} {
  const w=256,h=224,rows=hues.length+(o.gray?1:0),bandH=Math.floor(192/rows);
  const d=rgba(w,h,(x,y)=>{
    const bg:Pixel=o.opaqueBlack?[0,0,0,255]:clear;
    if(o.accent!==undefined&&y>=205&&y<213&&x>=210&&x<220)return [...hsv(o.accent,.94,.98),255];
    if(o.white&&x>=18&&x<38&&y>=202&&y<218)return [255,255,255,255];
    if(x<12||x>=244||y<8||y>=8+bandH*rows)return bg;
    const r=Math.floor((y-8)/bandH),localY=(y-8)%bandH;
    if(localY<3||localY>=bandH-3||x%61<4)return bg;
    if(r===hues.length)return gray(seed,x,y);
    return textured(seed+r*11,x,y,hues[r],o.tint);
  });return {w,h,d};
}
function analyze(g:{w:number;h:number;d:Uint8ClampedArray},o:Partial<ScreenAnalysisOptions>={}){return analyzeScreenRgba(g.d,g.w,g.h,{...opts,...o});}

// The seed list and palette combinations are selected before evaluating any
// candidate implementation. They intentionally span different hue sectors.
test('holdout: six single-pigment textured graphics with dark and light tones',()=>{
  let auto=0;
  for(const [seed,h] of [[731,12],[53,69],[1247,134],[403,189],[991,252],[271,318]]){
    for(const tint of [false,true]){
      const a=analyze(graphic(seed,[h],{tint,gray:true}),{maxForms:6});general(a,opts.fabricHex,6);expectedHues(a,[h],true);
      if(a.status==='ok'){assert.ok(a.inks.length>=3,brief(a));auto++;}
    }
  }
  // Most ordinary single family graphics should be priceable; the uncertain
  // outputs may still be reviewed. Never claim every image is separable.
  assert.ok(auto>=8,`only ${auto}/12 single-hue tonal images auto-approved`);
});

test('holdout: mixed two and three shaded hue families remain distinct when auto-priced',()=>{
  for(const [seed,hues] of [[193,[27,164]],[629,[80,240]],[829,[8,128,265]],[427,[43,195,302]]] as const){
    for(const tint of [false,true]){
      const a=analyze(graphic(seed,hues,{tint,gray:true}));general(a,opts.fabricHex,9);expectedHues(a,hues,true);
      if(a.status==='ok')assert.ok(ink(a).length>=hues.length+1,brief(a));
      const restricted=analyze(graphic(seed,hues,{tint,gray:true}),{maxForms:2});assert.equal(restricted.status,'manual',brief(restricted));assert.deepEqual(restricted.inks,a.inks);
    }
  }
});

test('holdout: opaque matching black fabric remains explicit or requires review; white highlight retained',()=>{
  for(const [seed,h] of [[307,351],[809,121],[821,218]])for(const fabricHex of ['#000000','#171717']){
    const a=analyze(graphic(seed,[h],{tint:true,gray:true,white:true,opaqueBlack:true}),{fabricHex});general(a,fabricHex,9);expectedHues(a,[h],true);
    assert.ok(nearest(a,[0,0,0])<=6,`opaque black is a real ink candidate: ${brief(a)}`);
    if(a.status==='ok'){
      assert.match(a.reason??'',/(фон|ч[её]рн|непрозрач)/i,`matching opaque backdrop assumption should be explicit: ${brief(a)}`);
      assert.ok(nearest(a,[255,255,255])<=4,`explicit white highlight must remain selectable: ${brief(a)}`);
    }
  }
});

test('holdout: coherent gray swatch outside photographic neutrals is distinct or reviewed',()=>{
  const seed=1349,h=146,g=graphic(seed,[h],{tint:true,gray:true});
  // The swatch is spatially independent; the same gray may also occur as
  // a transient tonal value inside the photograph. Histograms alone cannot
  // declare that the intentionally flat spot plate is unnecessary.
  for(let y=200;y<219;y++)for(let x=45;x<72;x++)g.d.set([113,113,113,255],(y*g.w+x)*4);
  const a=analyze(g,{maxForms:9});general(a,opts.fabricHex,9);expectedHues(a,[h],true);
  if(a.status==='ok')assert.ok(nearest(a,[113,113,113])<=6,`missing independent gray swatch: ${brief(a)}`);
});

test('holdout: several real grey plates are not a single textured neutral ramp',()=>{
  for(const [seed,levels] of [[733,[34,88,142,201]],[439,[22,61,99,137,176,213]]] as const){
    const w=levels.length*44,h=109;
    const d=rgba(w,h,(x,y)=>{
      const band=Math.floor(x/44);if(x%44<5||x%44>38||y<7||y>=102)return clear;
      const v=clamp(levels[band]+(hash(seed,Math.floor(x/5),Math.floor(y/5))-.5)*8);return [v,v,v,255];
    });
    const a=analyze({w,h,d},{fabricHex:'#ffffff'});general(a,'#ffffff',9);
    if(a.status==='ok')for(const level of levels)assert.ok(nearest(a,[level,level,level])<=6,`${level}: ${brief(a)}`);
  }
});

test('holdout: tiny independent opposite hue and alpha/compression edges',async()=>{
  for(const [seed,h,accent] of [[523,33,213],[677,140,320],[927,271,91]]){
    const g=graphic(seed,[h],{tint:true,gray:true,accent}),a=analyze(g);general(a,opts.fabricHex,9);expectedHues(a,[h,accent],true);
    const c=createCanvas(g.w,g.h),ctx=c.getContext('2d');const image=ctx.createImageData(g.w,g.h);image.data.set(g.d);ctx.putImageData(image,0,0);
    const proxy=createCanvas(200,175),pc=proxy.getContext('2d');pc.drawImage(c,0,0,200,175);
    const p=analyze({w:200,h:175,d:pc.getImageData(0,0,200,175).data});general(p,opts.fabricHex,9);expectedHues(p,[h,accent],true);
    // Opaque JPEG explicitly flattening onto nonmatching black-ish gray.
    const flattened=createCanvas(g.w,g.h),fc=flattened.getContext('2d');fc.fillStyle='#252525';fc.fillRect(0,0,g.w,g.h);fc.drawImage(c,0,0);
    const jpeg=await loadImage(flattened.toBuffer('image/jpeg',82));const jc=createCanvas(200,175),j=jc.getContext('2d');j.drawImage(jpeg,0,0,200,175);
    const q=analyze({w:200,h:175,d:j.getImageData(0,0,200,175).data});general(q,opts.fabricHex,9);expectedHues(q,[h,accent],true);
  }
});

test('holdout: simple flats exact form count, photographic rainbow requires review',()=>{
  for(const seed of [313,853,1019]){
    const hues=[(seed*7)%360,(seed*7+112)%360,(seed*7+229)%360];
    const w=132,h=64;const d=rgba(w,h,(x)=>[...hsv(hues[Math.floor(x/44)],.89,.9),255]);
    const a=analyze({w,h,d},{maxForms:4});general(a,opts.fabricHex,4);assert.equal(a.status,'ok',brief(a));assert.equal(a.inks.length,4,brief(a));expectedHues(a,hues);
    const photo=rgba(160,160,(x,y)=>[clamp(hash(seed,x,y)*255),clamp(hash(seed,x,y,2)*255),clamp(hash(seed,x,y,3)*255),255]);
    const b=analyze({w:160,h:160,d:photo},{maxForms:6});assert.equal(b.status,'manual',brief(b));
  }
});

// Blind seed matrix: generator, cases and acceptance criteria were fixed before
// running the candidate implementation. Kept independent of the cases above.
// This includes more difficult hue drift, mixed tint/shade ranges, and flat
// swatches whose RGB bin may also be populated by unrelated photographic tones.
function blindRandom(seed:number,x:number,y:number,n=0):number {
  let d=Math.imul(seed+31,0xc2b2ae35)^Math.imul(x+0x9e3779b9,0x27d4eb2d)^Math.imul(y+0x165667b1,0x85ebca6b)^Math.imul(n+1,0x7feb352d);
  d=Math.imul(d^(d>>>16),0x846ca68b);return ((d^(d>>>15))>>>0)/4294967295;
}
const blindHue=(seed:number)=>Math.round(blindRandom(seed,9,17)*359);
function blindTone(seed:number,x:number,y:number,h:number):Pixel {
  const u=(Math.sin(x*.163+y*.081)+Math.cos(y*.137-x*.06))*0.24+blindRandom(seed,x,y,1)*.52;
  const t=Math.max(0,Math.min(1,.51+u));
  const s=.40+.40*blindRandom(seed,2,4),vv=.84+.14*blindRandom(seed,7,5);
  const anchor=hsv((h+(t-.5)*38+(blindRandom(seed,x,y,2)-.5)*12+360)%360,s,vv);
  const light=t>.70,shade=.18+.82*t;
  const col=anchor.map(v=>clamp(light?v+(255-v)*(t-.7)*2.65:v*shade)) as [number,number,number];
  return [...col,blindRandom(seed,x,y,4)<.045?clamp(10+245*blindRandom(seed,x,y,5)):255];
}
function blindMono(seed:number,x:number,y:number):Pixel {
  const base=Math.sin(x*.09+Math.cos(y*.14))*Math.sin(y*.064+seed*.01);
  const v=clamp(127+117*Math.tanh(base*4)+(blindRandom(seed,x,y,8)-.5)*45);return [v,v,v,255];
}
function blindGraphic(seed:number,hs:number[],o:{accent?:number;opaque?:boolean;white?:boolean;flats?:RGB[]}={}) {
  const w=240,h=208,span=hs.length===1?150:Math.floor(152/hs.length);
  const d=rgba(w,h,(x,y)=>{
    const bg:Pixel=o.opaque?[0,0,0,255]:[9,215,166,0];
    if(o.white&&x>194&&x<220&&y>178&&y<199)return [255,255,255,255];
    if(o.accent!==undefined&&x>17&&x<26&&y>183&&y<193)return [...hsv(o.accent,.95,.94),255];
    if(o.flats&&y>174&&y<201&&x>41&&x<41+o.flats.length*37&&x%37>8)return [...o.flats[Math.min(o.flats.length-1,Math.floor((x-41)/37))],255];
    if(x>=178&&x<230&&y>=10&&y<168)return blindMono(seed,x,y);
    if(x>=11&&x<161&&y>=8&&y<8+span*hs.length){
      const j=Math.floor((y-8)/span),ry=(y-8)%span;if(ry<4||ry>span-4)return bg;
      const yy=ry/span*2-1,xx=(x-86)/75;if(xx*xx+yy*yy>1)return bg;
      return blindTone(seed+j*173,x,y,hs[j]);
    }
    return bg;
  });return {w,h,d};
}

test('frozen blind matrix: 42 varied synthetic graphics never auto-price missing independent plates',()=>{
  type Case={kind:string;seed:number;w:number;h:number;d:Uint8ClampedArray;fabric:string;maxForms:number;hues?:number[];neutral?:boolean;exact?:RGB[];expectManual?:boolean;min?:number;max?:number;expectAuto?:boolean};
  const cases:Case[]=[];
  const seeds=[64127,17389,9323,41909,7789,27919,60133,4337,31973,82529,29063,57047,10759,33791,92173,21991,76631,22859,67409,10957,8807,70841,33751,16061,27529,71549,38593,16217,66071,70237,10037,97241,22613,89753,16069,50891,29071,63079];
  const blindBook:ScreenInkSample[]=[];
  for(let h=2;h<360;h+=11)for(const [s,v]of [[.87,.88],[.67,.43],[.38,.93],[.48,.61]])blindBook.push({name:`SYN ${h}/${s}/${v}`,hex:hex(hsv(h,s,v))});
  for(const v of [0,19,42,73,109,146,194,228,255])blindBook.push({name:`SYN ${v}`,hex:hex([v,v,v])});
  for(let i=0;i<12;i++){
    const seed=seeds[i],h=blindHue(seed);cases.push({kind:'tonal-1',seed,...blindGraphic(seed,[h]),fabric:'#1b1b1b',maxForms:7,hues:[h],neutral:true,min:3});
  }
  for(let i=12;i<18;i++){
    const seed=seeds[i],h=blindHue(seed),other=(h+97+Math.round(blindRandom(seed,3,9)*48))%360;
    cases.push({kind:'tonal-2',seed,...blindGraphic(seed,[h,other]),fabric:'#141414',maxForms:9,hues:[h,other],neutral:true,min:4});
  }
  for(let i=18;i<24;i++){
    const seed=seeds[i],h=blindHue(seed),flats=[hsv((h+90)%360,.91,.91),hsv((h+179)%360,.68,.76),[87,87,87]as const];
    cases.push({kind:'independent',seed,...blindGraphic(seed,[h],{flats}),fabric:'#171717',maxForms:12,hues:[h],neutral:true,exact:flats,min:6});
  }
  for(let i=24;i<28;i++){
    const seed=seeds[i],h=blindHue(seed);cases.push({kind:'black-match',seed,...blindGraphic(seed,[h],{opaque:true,white:true}),fabric:'#000000',maxForms:8,hues:[h],neutral:true,exact:[[0,0,0],[255,255,255]]});
  }
  for(let i=28;i<34;i++){
    const seed=seeds[i],h=blindHue(seed),accent=(h+173)%360,g=blindGraphic(seed,[h],{accent});
    const c=createCanvas(g.w,g.h),ctx=c.getContext('2d'),img=ctx.createImageData(g.w,g.h);img.data.set(g.d);ctx.putImageData(img,0,0);
    const w=156,hp=135,p=createCanvas(w,hp),pc=p.getContext('2d');pc.drawImage(c,0,0,w,hp);
    cases.push({kind:'minor-alpha',seed,w,h:hp,d:pc.getImageData(0,0,w,hp).data,fabric:'#1b1b1b',maxForms:9,hues:[h,accent],neutral:true,min:4});
  }
  for(let i=34;i<38;i++){
    const seed=seeds[i],w=168,h=112;
    cases.push({kind:'photographic',seed,w,h,d:rgba(w,h,(x,y)=>[clamp(blindRandom(seed,x,y,1)*255),clamp(blindRandom(seed,x,y,2)*255),clamp(blindRandom(seed,x,y,3)*255),255]),fabric:'#1b1b1b',maxForms:6,expectManual:true});
    const hues=[blindHue(seed),(blindHue(seed)+122)%360,(blindHue(seed)+241)%360];
    cases.push({kind:'simple-flat',seed,w,h,d:rgba(w,h,x=>[...hsv(hues[Math.floor(x/56)],.87,.92),255]),fabric:'#1b1b1b',maxForms:4,hues,expectAuto:true,min:4,max:4});
  }
  assert.equal(cases.length,42);
  let auto=0;
  for(const c of cases){
    const a=analyze(c,{book:blindBook,maxForms:c.maxForms,fabricHex:c.fabric}),label=`${c.kind}/${c.seed}: ${brief(a)}`;
    general(a,c.fabric,c.maxForms);
    if(c.expectManual)assert.equal(a.status,'manual',label);
    if(c.expectAuto)assert.equal(a.status,'ok',label);
    if(a.status!=='ok')continue;
    auto++;
    if(c.hues)for(const h of c.hues)assert.ok(ink(a).some(i=>{const col=rgb(i.sourceHex),m=Math.max(...col),n=Math.min(...col);return m-n>=22&&hueDelta(hue(col),h)<=31;}),`missing hue ${h}: ${label}`);
    if(c.neutral)assert.ok(neutral(a),`missing neutral ink: ${label}`);
    if(c.exact)for(const flat of c.exact)assert.ok(nearest(a,flat)<=6,`missing independent flat ${hex(flat)}: ${label}`);
    if(c.min!==undefined)assert.ok(a.inks.length>=c.min,`under-count: ${label}`);
    if(c.max!==undefined)assert.ok(a.inks.length<=c.max,`over-count: ${label}`);
  }
  // Avoid a vacuous safety pass by classifying all useful artwork as manual.
  // Do not demand identical counts for tonal art: ambiguity warrants review.
  assert.ok(auto>=30,`only ${auto}/42 blind cases auto-approved`);
});
