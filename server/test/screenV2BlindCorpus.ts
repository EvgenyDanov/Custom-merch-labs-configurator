/** Frozen synthetic ground truth, independently constructed before v2 implementation.
 * Names/counts are descriptive of authored pigments, not labels inferred from an analyzer.
 * No private or third-party artwork. Codec/resampling controls are deterministic for the
 * repository's locked canvas dependency. Corpus is imported only by the diagnostic runner. */
import {createCanvas,loadImage} from '@napi-rs/canvas';
import type {ScreenAnalysisOptions} from '../../shared/screenAnalysis';
export type RGB=readonly [number,number,number];
export type Raster={w:number;h:number;d:Uint8ClampedArray};
export type BlindKind='flat'|'close-fills'|'accent'|'thin-lines'|'compressed'|'distress'|'backdrop'|'ramp'|'photographic'|'over-limit';
export type BlindCase={id:string;kind:BlindKind;source:Raster;fabricHex:string;expected:'auto'|'review';
  /** Authored source pigments. No expectation of exact pure anchor for a continuous ramp. */
  pigments?:RGB[]; forms?:{min:number;max:number}; matchTolerance?:number};
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const sat=(v:number)=>Math.max(0,Math.min(1,v));
const hex=(rgb:readonly number[])=>'#'+rgb.map(v=>clamp(v).toString(16).padStart(2,'0')).join('');
const rnd=(seed:number,x:number,y:number,n=0)=>{
 let z=Math.imul(seed+31,0x243f6a89)^Math.imul(x+0x9ca7,0x6a09e667)^Math.imul(y+0x721b,0x7f4a7c15)^Math.imul(n+1,0x85ebca6b);
 z=Math.imul(z^(z>>>16),0x7feb352d);z=Math.imul(z^(z>>>15),0x846ca68b);
 return ((z^(z>>>16))>>>0)/4294967295;
};
function hsv(h:number,s:number,v:number):RGB{
 h=(h%360+360)%360;
 const f=(n:number)=>{const k=(n+h/60)%6;return clamp(255*v*(1-s*Math.max(0,Math.min(k,4-k,1))));};return [f(5),f(3),f(1)];
}
function raster(w:number,h:number,pixel:(x:number,y:number)=>readonly number[]):Raster{
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(pixel(x,y).map(clamp),(y*w+x)*4);
 return {w,h,d};
}
function canvasFor(g:Raster){const c=createCanvas(g.w,g.h),ctx=c.getContext('2d'),im=ctx.createImageData(g.w,g.h);im.data.set(g.d);ctx.putImageData(im,0,0);return c;}
function resize(g:Raster,w:number,h:number,smooth=true):Raster{
 const out=createCanvas(w,h),oc=out.getContext('2d');oc.imageSmoothingEnabled=smooth;oc.drawImage(canvasFor(g),0,0,w,h);return {w,h,d:oc.getImageData(0,0,w,h).data};
}
async function jpeg(g:Raster,quality:number):Promise<Raster>{
 const jpg=canvasFor(g).toBuffer('image/jpeg',quality),image=await loadImage(jpg),out=createCanvas(g.w,g.h),oc=out.getContext('2d');
 oc.drawImage(image,0,0);return {w:g.w,h:g.h,d:oc.getImageData(0,0,g.w,g.h).data};
}
function noise(g:Raster,seed:number,amount:number,block:number):Raster{
 return raster(g.w,g.h,(x,y)=>{
  const i=(y*g.w+x)*4,a=g.d[i+3];if(!a)return [rnd(seed,x,y)*255,rnd(seed,x,y,1)*255,rnd(seed,x,y,2)*255,0];
  const luma=(rnd(seed,x,y)-.5)*amount,macro=(rnd(seed,x>>3,y>>3,6)-.5)*block;
  return [g.d[i]+luma+macro+(rnd(seed,x,y,1)-.5)*amount*.6,g.d[i+1]+luma-macro*.5,g.d[i+2]+luma+macro*.8+(rnd(seed,x,y,2)-.5)*amount*.6,a];
 });
}
const white:RGB=[255,255,255],black:RGB=[9,12,15];
const dark='#25313f';
const physical=(palette:RGB[],fabricHex:string)=>palette.length+(fabricHex.toLowerCase()!=='#ffffff'&&!palette.some(c=>c.every(v=>v>=248))?1:0);
const book=Array.from({length:36},(_,i)=>i*10).flatMap(h=>[[.78,.85],[.67,.43],[.38,.9],[.55,.65]].map(([s,v])=>({name:'LAB synthetic '+[h,s,v].join('/'),hex:hex(hsv(h,s,v))})));
for(const v of [0,20,40,61,83,106,129,151,179,201,223,246,255])book.push({name:'LAB gray '+v,hex:hex([v,v,v])});
export const blindOptions:ScreenAnalysisOptions={fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book};
// Curved diagonal panel boundaries, deliberate holes and distinct independent fills.
// This is quite different from rectangle or quadrant histogram controls.
function shield(palette:RGB[],w:number,h:number,opaque?:RGB):Raster{
 return raster(w,h,(x,y)=>{
  const u=(x+.5)/w,v=(y+.5)/h;
  const d=((u-.5)/.43)**2+((v-.49)/.43)**2;
  const hole=((u-.28)/.061)**2+((v-.31)/.089)**2<1;
  if(d>1||hole||(v>.71&&u<.22+v*.08))return opaque?[...opaque,255]:[75,13,181,0];
  const strip=Math.min(palette.length-1,Math.max(0,Math.floor((u+.13*Math.sin(v*7.9)) * palette.length)));
  return [...palette[strip],255];
 });
}
// All accents are real independent coherent patches in homogeneous surrounding ink.
// Both are <0.1% visible area. No low-area rule is acceptable for these.
function microArt(w:number,h:number,base:RGB[],accents:RGB[]):Raster{
 return raster(w,h,(x,y)=>{
  const u=(x+.5)/w,v=(y+.5)/h;
  if(u<.045||u>.955||v<.04||v>.96)return [61,138,248,0];
  for(const [j,c] of accents.entries()){
   const cx=.22+j*.56,cy=.53+j*.18;
   if(Math.abs(x+.5-cx*w)<w*.011&&Math.abs(y+.5-cy*h)<h*.011)return [...c,255];
  }
  if(v<.48+.034*Math.sin(u*19))return [...base[0],255];
  return [...base[1],255];
 });
}
function lineArt(w:number,h:number,palette:RGB[]):Raster {
 return raster(w,h,(x,y)=>{
  const u=(x+.5)/w,v=(y+.5)/h;
  if(u<.05||u>.95||v<.055||v>.945)return [213,87,11,0];
  // Long disconnected narrow coherent stripes, deliberately narrower than 5px at output.
  const spine=.27+.17*u+.05*Math.sin(u*12);
  const other=.73-.11*u+.025*Math.sin(u*18);
  if(Math.abs(v-spine)<.005&&u>.12&&u<.87)return [...palette[2],255];
  if(Math.abs(v-other)<.006&&u>.24&&u<.82)return [...palette[3],255];
  return [...palette[v<.52?0:1],255];
 });
}
// Real alpha distress: RGB remains a pigment family; pattern and coverage vary independently.
// Premultiplied-like corruption variant emulates badly exported/interpolated transparent pixels.
function distress(w:number,h:number,palette:RGB[],seed:number,mode:'alpha'|'premul'|'mixed'):Raster{
 return raster(w,h,(x,y)=>{
  const v=(y+.5)/h,u=(x+.5)/w;
  if(u<.04||u>.96||v<.04||v>.96||Math.abs(v-.35)<.012||Math.abs(v-.65)<.012)return [81,220,17,0];
  const c=palette[v<.35?0:v<.65?1:2];
  const grain=rnd(seed,x,y),island=rnd(seed,Math.floor(x/4),Math.floor(y/3),8);
  if(island<.13||grain<.04)return [29,113,201,0];
  const a=grain>.38?255:24+231*grain/.38;
  let rgb:readonly number[]=c;
  if(mode==='premul'&&a<250)rgb=c.map(ch=>ch*a/255);
  if(mode==='mixed'&&a<250)rgb=c.map((ch,k)=>ch*a/255+(k===1?24:7)*(1-a/255));
  return [...rgb,a];
 });
}
function tint(w:number,h:number,p:RGB):Raster{
 return raster(w,h,(x,y)=>{
  const u=(x+.5)/w,v=(y+.5)/h;
  if(u<.08||u>.92||v<.08||v>.92)return [23,45,213,0];
  const t=sat(.06+.86*u+.06*Math.sin(v*Math.PI*4)+.04*Math.sin(v*11+u*5));
  return [...p.map(c=>255+(c-255)*t),255];
 });
}
function continuous(w:number,h:number,seed:number,base:number,span:number,cut:boolean):Raster{
 return raster(w,h,(x,y)=>{
  const u=(x+.5)/w,v=(y+.5)/h,dx=(u-.51)/.48,dy=(v-.5)/.47,rad=dx*dx+dy*dy;
  if(cut&&rad>1.04)return [242,41,12,0];
  const light=sat(.13+.61*Math.sqrt(Math.max(0,1-Math.min(.99,rad*.81)))+.16*Math.sin(u*13-v*4)+.07*Math.cos(v*17+u*9));
  // Independent warm/cool pigments/lighting, fine surface variation, no predeclared ink count.
  const hue=base+span*(.34*Math.sin(u*9-v*5)+.28*Math.cos(v*9+u*7)) + .07*span*Math.sin(u*26+v*21);
  const saturation=sat(.48+.27*Math.sin(v*13-u*3)+.19*Math.cos(u*11+v*20));
  const col=hsv(hue,saturation,light),texture=(rnd(seed,x,y)-.5)*11+3*Math.sin(x*1.1+y*.3);
  const reflection=.21*Math.exp(-((u-.34)**2*58+(v-.41)**2*32));
  return [...col.map((ch,k)=>ch*(1-reflection)+[239,232,218][k]*reflection+texture),cut?255*sat((1.04-rad)*28):255];
 });
}
function fullGradient(w:number,h:number,corner:RGB[]):Raster{
 return raster(w,h,(x,y)=>{
  const u=x/(w-1),v=y/(h-1);
  return [0,1,2].map(k=>corner[0][k]*(1-u)*(1-v)+corner[1][k]*u*(1-v)+corner[2][k]*(1-u)*v+corner[3][k]*u*v).concat(255);
 });
}
export async function makeBlindCorpus():Promise<BlindCase[]>{
 const cases:BlindCase[]=[];
 const add=(id:string,kind:BlindKind,g:Raster,pigments:RGB[],fabricHex='#ffffff',tolerance=6)=>{
  const n=physical(pigments,fabricHex);cases.push({id,kind,source:g,fabricHex,expected:n<=blindOptions.maxForms?'auto':'review',pigments,forms:{min:n,max:n},matchTolerance:tolerance});
 };
 // Exact spot controls; includes a real opaque white ink sharing dark underbase.
 for(const [i,p] of ([[[198,70,42]],[[42,136,172],[221,167,34],black],[[219,46,74],[244,177,73],[57,66,167],white],[[130,63,171],[46,152,115],[230,183,59],[235,233,220],black]] as RGB[][]).entries()){
  const g=shield(p,288,224);
  add('solid-'+i+'-light','flat',g,p);add('solid-'+i+'-dark','flat',g,p,dark);
 }
 // Distinct near hues, including two highlights that are explicitly separate uniform plates.
 for(const [i,p] of ([[[48,91,124],[74,127,162],[210,132,43],[225,191,143]],[[116,47,105],[160,82,145],[221,194,163],[246,215,95]],[[53,99,51],[100,143,71],[179,165,101],[228,203,162]]] as RGB[][]).entries()){
  const g=shield(p,432,336);add('close-'+i+'-exact','close-fills',g,p);add('close-'+i+'-aa','close-fills',resize(g,257,200),p,dark);
 }
 for(const [i,p] of ([[[67,96,44],[146,166,99],[212,26,38],[38,97,219]],[[86,93,142],[173,172,196],[181,70,23],[8,176,132]]] as RGB[][]).entries()){
  const g=microArt(640,512,p.slice(0,2),p.slice(2));
  add('tiny-'+i+'-exact','accent',resize(g,320,256,false),p);
  add('tiny-'+i+'-aa','accent',resize(g,281,225),p,dark,8);
 }
 for(const [i,p] of ([[[215,170,75],[242,222,171],[22,104,161],[126,31,83]],[[69,122,131],[121,160,169],[214,61,30],[22,35,102]]] as RGB[][]).entries()){
  const g=lineArt(660,500,p);add('lines-'+i+'-exact','thin-lines',resize(g,330,250,false),p);
  add('lines-'+i+'-aa','thin-lines',resize(g,275,208),p,dark,8);
 }
 // Noise changes frequencies, not authored pigments. Use AA at different sample densities.
 for(const [i,p] of ([[[94,139,49],[193,174,76],[19,48,66],[210,45,46]],[[61,72,147],[172,146,209],[222,188,127],[34,135,121]]] as RGB[][]).entries()){
  const native=shield(p,528,414);
  const noisy=noise(native,17011+i*392,11,8);
  add('noisy-'+i+'-small','compressed',resize(noisy,208,163),p,dark,8);
  add('noisy-'+i+'-large','compressed',resize(noisy,416,326),p,'#ffffff',8);
 }
 // Actual codec on intentionally opaque background; background is a genuine printed color.
 for(const [i,p] of ([[[201,48,72],[222,176,55],[42,94,156]],[[51,102,91],[119,157,120],[201,139,89]]] as RGB[][]).entries()){
  const bg=i?white:black;const clean=shield(p,360,280,bg);
  const codec=await jpeg(clean,68);
  add('jpeg-'+i+'-native','compressed',codec,[...p,bg],'#ffffff',9);
  add('jpeg-'+i+'-scaled','compressed',resize(codec,198,154),[...p,bg],dark,9);
 }
 for(const [i,p] of ([[[182,101,39],[39,143,136],[119,41,125]],[[230,207,138],[46,82,137],[201,39,66]]] as RGB[][]).entries())for(const mode of ['alpha','premul','mixed'] as const){
  const g=distress(300,220,p,3329+i*631,mode);
  add('worn-'+i+'-'+mode,'distress',mode==='alpha'?g:resize(g,223,164),p,dark,8);
 }
 for(const [i,bg] of [black,white].entries()){
  const p:RGB[]=[[117,155,56],[224,171,89],[97,55,147]];
  for(const fabric of ['#ffffff',dark])add('backdrop-'+i+'-'+fabric,'backdrop',shield(p,284,213,bg),[...p,bg],fabric);
 }
 for(const [i,p] of ([[31,31,31],[186,43,65],[37,115,171],[51,121,55]] as RGB[]).entries()){
  // Single ink on white; no independent white plate (ramp generated only from substrate + pigment).
  const g=tint(280,216,p);cases.push({id:'limited-ramp-'+i,kind:'ramp',source:g,fabricHex:'#ffffff',expected:'auto',forms:{min:1,max:1}});
 }
 // >6 forms are independently authored even if the palette is visually harmonious.
 const over:RGB[]=[[25,48,84],[66,108,159],[75,146,112],[215,183,89],[234,111,46],[185,42,81],[117,63,162]];
 add('many-real-fills','over-limit',shield(over,336,256),over);
 add('six-plus-base','over-limit',shield(over.slice(0,6),296,224),over.slice(0,6),dark);
 const overSmall:RGB[]=[[48,91,151],[193,174,82],[39,166,116],[207,52,43],[153,48,151],[64,29,81],[230,190,224]];
 add('seven-separated-similar','over-limit',noise(shield(overSmall,352,272),4931,7,5),overSmall,'#ffffff',8);
 // No known finite spot palette: narrow-related hues and very broad chromatic phenomena.
 for(const [seed,h,span] of [[16913,29,21],[17207,190,23],[1279,310,31],[827,45,210],[3491,133,125]])for(const cut of [false,true]){
  const g=continuous(286,220,seed,h,span,cut);
  cases.push({id:'natural-'+seed+'-'+cut,kind:'photographic',source:cut?resize(g,211,162):g,fabricHex:cut?dark:'#ffffff',expected:'review'});
 }
 for(const [i,c] of ([[[229,52,27],[59,191,119],[47,83,216],[218,179,48]],[[142,83,59],[67,114,153],[201,137,156],[175,187,78]]] as RGB[][]).entries()){
  cases.push({id:'continuum-'+i,kind:'photographic',source:fullGradient(280,214,c),fabricHex:'#ffffff',expected:'review'});
 }
 return cases;
}
