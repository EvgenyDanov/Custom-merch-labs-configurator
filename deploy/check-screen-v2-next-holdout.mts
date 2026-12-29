/** Independently authored follow-up holdout (frozen before phase 2 implementation).
 * No original/private or external artwork. Textured controls have known pigment
 * endpoints; continuously shaded controls have no discrete palette ground truth.
 * Run: node --import tsx deploy/check-screen-v2-next-holdout.mts [--engine-root=/tmp/baseline]
 * Exit status is informational unless --strict is supplied. Strict rejects wrong
 * confirmed counts/pigment loss or auto-pricing a continuous-tone control; a
 * conservative refusal is measured separately, not counted as a correct auto.
 */
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import type {ScreenAnalysisOptions, ScreenInk} from '../shared/screenAnalysis.ts';

type RGB=readonly [number,number,number];
type Raster={w:number,h:number,d:Uint8ClampedArray};
type Family={id:string,kind:'independent'|'raster-mix'|'alpha-distress'|'photo',src:Raster,pigments?:RGB[],fabricHex:string,tolerance:number};
type Case=Omit<Family,'src'>&{family:string,src:Raster,variant:string};
const clamp=(v:number)=>Math.round(Math.max(0,Math.min(255,v)));
const sat=(v:number)=>Math.max(0,Math.min(1,v));
function rnd(x:number,y:number,n:number){
 let q=Math.imul(x+0x34ed,0xe34f12bb)^Math.imul(y+0xff37,0x927afe15)^Math.imul(n+0x341e,0x8bef1533);
 q=Math.imul(q^(q>>>16),0x7feb352d);q=Math.imul(q^(q>>>15),0x846ca68b);return ((q^(q>>>16))>>>0)/4294967295;
}
function render(w:number,h:number,sample:(u:number,v:number,x:number,y:number)=>readonly number[]):Raster{
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(sample((x+.5)/w,(y+.5)/h,x,y).map(clamp),(y*w+x)*4);
 return {w,h,d};
}
function canvas(g:Raster){
 const c=createCanvas(g.w,g.h),ctx=c.getContext('2d'),im=ctx.createImageData(g.w,g.h);im.data.set(g.d);ctx.putImageData(im,0,0);return c;
}
function resize(g:Raster,w:number,h:number,smooth:boolean):Raster{
 const c=createCanvas(w,h),ctx=c.getContext('2d');ctx.imageSmoothingEnabled=smooth;ctx.imageSmoothingQuality='high';ctx.drawImage(canvas(g),0,0,w,h);return {w,h,d:ctx.getImageData(0,0,w,h).data};
}
async function jpegRestoreAlpha(s:Raster,quality:number):Promise<Raster>{
 const c=canvas(s),ctx=c.getContext('2d');ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#eeeeed';ctx.fillRect(0,0,s.w,s.h);
 const image=await loadImage(c.toBuffer('image/jpeg',quality)),oc=createCanvas(s.w,s.h).getContext('2d');oc.drawImage(image,0,0);
 const d=oc.getImageData(0,0,s.w,s.h).data;for(let i=3;i<d.length;i+=4)d[i]=s.d[i];return {w:s.w,h:s.h,d};
}
const hex=(c:RGB)=>'#'+c.map(x=>clamp(x).toString(16).padStart(2,'0')).join('');
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as unknown as RGB;
function mix(a:RGB,b:RGB,t:number):RGB{return a.map((q,k)=>clamp(q+(b[k]-q)*t)) as unknown as RGB}
const invisible=[239,42,207,0];
const WH=[672,504] as const;
function badge(p:RGB[],axis:number,seed:number){
 return render(...WH,(u,v,x,y)=>{
  const dx=(u-.51)/.45,dy=(v-.5)/.43,th=Math.atan2(dy,dx),r=Math.hypot(dx,dy);
  if(r>1+.045*Math.cos(th*9)||((u-.24)/.039)**2+((v-.41)/.064)**2<1)return invisible;
  // Author explicitly allocates all three adjacent related pigments to
  // separate filled panels; no blend is used for these panels.
  const col=axis===0?u+.12*Math.sin(v*6.8):v+.12*Math.sin(u*7.7);
  let index=col<.375?0:col<.61?1:2;
  if(r>.81&&r<.875)index=3;
  // Distinct small detail with persistent interior at lowest scale.
  if(Math.hypot((u-.63)/.013,(v-.33)/.016)<1)index=4;
  const c=p[index],j=(rnd(x,y,seed)-.5)*3+2*(rnd(x>>4,y>>3,seed+1)-.5);
  return [...c.map(k=>k+j),255];
 });
}
function trueMix(p:RGB[],seed:number){
 return render(...WH,(u,v,x,y)=>{
  if(Math.abs(u-.5)>.457||Math.abs(v-.5)>.43||Math.hypot((u-.7)/.045,(v-.68)/.058)<1)return invisible;
  const local=(u-.5)+.07*Math.sin(v*11),d=.105;
  // Two endpoint inks plus a real third mark; intervening region is
  // mathematically generated with a variable local two-ink mixture. Model
  // may conservatively refuse; it must not claim each blend step as an ink.
  let c:RGB;
  if(local < -d)c=p[0];else if(local>d)c=p[1];
  else{
   const t=sat((local+d)/(2*d)),grid=((x%6)*3+(y%5)*7)%19/18;
   // At source the raster is binary near endpoints; area averaging yields
   // mixtures at smaller sizes, rather than a ladder of independent colors.
   const exact=grid<t?1:0;c=mix(p[0],p[1],t*.65+exact*.35);
  }
  if(Math.abs(u-.26)<.023&&Math.abs(v-(.6+.1*Math.sin(u*20)))<.07)c=p[2];
  return [...c.map(k=>k+(rnd(x,y,seed)-.5)*4),255];
 });
}
function alphaDensity(p:RGB[],seed:number){
 return render(...WH,(u,v,x,y)=>{
  if(((u-.51)/.445)**2+((v-.5)/.434)**2>1)return invisible;
  const tone=p[u<.32?0:u<.68?1:2];
  const r=rnd(x,y,seed),cell=rnd(x>>3,y>>2,seed+1);
  if(cell<.09||r<.06)return invisible;
  const a=r>.45?255:40+215*r/.45;
  // Synthetic export defect, correlated color/pixel coverage (not separate inks).
  return [...tone.map(k=>k*(a/255)),a];
 });
}
function continuous(seed:number,p:RGB[],monochrome=false){
 return render(...WH,(u,v,x,y)=>{
  const dx=(u-.49)/.47,dy=(v-.51)/.445,r=Math.hypot(dx,dy);
  if(r>1.015)return invisible;
  const a=sat(.49+.33*Math.sin(u*6.8+v*11)+.13*Math.cos(v*20-u*7));
  const b=sat(.53+.26*Math.cos(v*10.4-u*6)+.16*Math.sin(u*18+v*17));
  const z=sat(.24+.54*Math.sqrt(Math.max(0,1-Math.min(1,r*r)))+.10*Math.sin(13*u+8*v));
  const pigment=mix(mix(p[0],p[1],a),p[2],b),texture=(rnd(x,y,seed)-.5)*8+3*Math.sin(x*.43+y*.91);
  // No authored discrete fills; several smoothly changing independent
  // components even when saturation and overall hue range are low.
  const reflection=.14*Math.exp(-((u-.34)**2*130+(v-.41)**2*57));
  const out=pigment.map((k,i)=>k*(.55+z*.55)*(1-reflection)+[245,239,231][i]*reflection+texture);
  return [...out,255*sat((1.015-r)*35)];
 });
}
const groups:Family[]=[];
const pa:RGB[]=[[87,63,138],[117,89,166],[154,125,194],[232,188,128],[29,171,126]];
const pb:RGB[]=[[41,90,66],[64,117,82],[93,146,101],[230,217,180],[207,55,78]];
const pc:RGB[]=[[138,66,33],[175,88,49],[209,126,69],[72,113,154],[215,224,237]];
for(const [i,p] of [pa,pb,pc].entries())groups.push({id:'related-panels-'+i,kind:'independent',src:badge(p,i%2,5321+i*31),pigments:p,fabricHex:i===1?'#25313f':'#ffffff',tolerance:5});
for(const [i,p] of ([[[67,105,167],[218,158,78],[183,44,124]],[[110,46,99],[228,175,153],[42,155,116]]] as RGB[][]).entries())groups.push({id:'local-mix-'+i,kind:'raster-mix',src:trueMix(p,1710+i*79),pigments:p,fabricHex:i?'#272526':'#ffffff',tolerance:7});
const pd:RGB[]=[[217,128,56],[39,111,125],[185,165,116]];
groups.push({id:'alpha-density',kind:'alpha-distress',src:alphaDensity(pd,24712),pigments:pd,fabricHex:'#30323f',tolerance:6});
for(const [i,p] of ([[[57,112,148],[158,112,86],[194,179,128]],[[101,80,62],[169,134,103],[207,186,154]],[[65,99,109],[111,147,153],[162,175,169]]] as RGB[][]).entries())groups.push({id:'continuous-'+i,kind:'photo',src:continuous(2479+i*71,p),fabricHex:i===1?'#ffffff':'#25222e',tolerance:0});
const cases:Case[]=[];
for(const group of groups){
 const {id,src,...rest}=group;
 const variants:[string,Raster][]=[
  ['large',src],['medium',resize(src,384,288,true)],['small',resize(src,224,168,true)],['nearest',resize(src,256,192,false)],
 ];
 // For independently authored panels, codec damage may be safely refused
 // when the proof is weak, but surviving true flat cores remain measurable.
 if(group.kind==='independent')variants.push(['jpeg',await jpegRestoreAlpha(resize(src,384,288,true),79)]);
 for(const [variant,g] of variants)cases.push({...rest,id:id+'/'+variant,family:id,variant,src:g});
}
const args=new Map(process.argv.slice(2).map(s=>s.split('=',2) as [string,string|undefined]));
const digest=createHash('sha256');for(const c of cases){digest.update(JSON.stringify({...c,src:{w:c.src.w,h:c.src.h}}));digest.update(c.src.d)}
console.log(JSON.stringify({corpus:'screen-v2-next-independent',cases:cases.length,manifestSha256:digest.digest('hex'),generatorSha256:createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')}));
if(args.has('--manifest-only'))process.exit(0);
const engineRoot=args.get('--engine-root');
const path=(file:string)=>engineRoot?pathToFileURL(resolve(engineRoot,'shared',file)).href:new URL('../shared/'+file,import.meta.url).href;
const {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000}=await import(path('screenAnalysis.ts'));
const {analyzeScreenRgbaV2}=await import(path('screenAnalysisV2.ts'));
const book=[...new Set(groups.flatMap(g=>g.pigments??[]).map(hex))].map(h=>({hex:h,name:'Independent test '+h}));
const options:ScreenAnalysisOptions={fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book};
function match(expected:RGB[],source:ScreenInk[],tol:number){
 const labs=source.map(s=>screenRgbToLab(rgb(s.sourceHex)));
 const d=expected.map(c=>labs.map(l=>screenDeltaE2000(screenRgbToLab(c),l)));
 const owner=new Array(source.length).fill(-1);
 function assign(i:number,seen:Set<number>):boolean{
  for(const {e,j} of d[i].map((e:number,j:number)=>({e,j})).filter((x:{e:number})=>x.e<=tol).sort((a:{e:number},b:{e:number})=>a.e-b.e)){
   if(seen.has(j))continue;seen.add(j);if(owner[j]===-1||assign(owner[j],seen)){owner[j]=i;return true;}
  }return false;
 }
 for(let i=0;i<expected.length;i++)assign(i,new Set());
 const matched=new Set(owner.filter(i=>i>=0));
 return {matched:matched.size,total:expected.length,missing:expected.filter((_,i)=>!matched.has(i)).map(hex),nearest:d.map(dd=>+Math.min(...dd).toFixed(2))};
}
const engines=args.has('--v1')?{v1:analyzeScreenRgba}:args.has('--both')?{v1:analyzeScreenRgba,v2:analyzeScreenRgbaV2}:{v2:analyzeScreenRgbaV2};
let fails=0;
for(const [name,fn] of Object.entries(engines)){
 const rows:any[]=[];
 for(const c of cases){
  const before=createHash('sha256').update(c.src.d).digest('hex'),start=performance.now();
  const a=fn(c.src.d,c.src.w,c.src.h,{...options,fabricHex:c.fabricHex}),ms=performance.now()-start;
  const source=screenSourceInks(a.inks);
  const check=c.pigments?match(c.pigments,source,c.tolerance):null;
  const count=c.pigments?c.pigments.length+(c.fabricHex!=='#ffffff'?1:0):null;
  const confirmed=a.status==='ok'||a.status==='manual'&&!a.formCountsUnconfirmed&&a.reviewCodes?.includes('form-limit');
  const valid=count===null?a.status==='manual':a.status==='ok'&&!a.formCountsUnconfirmed&&a.inks.length===count&&check?.matched===check?.total;
  const unsafe=count===null?a.status!=='manual':confirmed&&(a.inks.length!==count||check?.matched!==check?.total);
  const mutated=before!==createHash('sha256').update(c.src.d).digest('hex');
  const row={name,id:c.id,family:c.family,kind:c.kind,width:c.src.w,height:c.src.h,expectedForms:count,status:a.status,count:a.inks.length,unconfirmed:!!a.formCountsUnconfirmed,confirmed:!!confirmed,codes:a.reviewCodes??[],check,palette:source.map((s:ScreenInk)=>s.sourceHex),valid,unsafe,mutated,ms:+ms.toFixed(2)};
  rows.push(row);console.log(JSON.stringify(row));
 }
 const graphic=rows.filter(r=>r.kind!=='photo'),photo=rows.filter(r=>r.kind==='photo'),times=rows.map(r=>r.ms).sort((a,b)=>a-b);
 const byFamily=Object.fromEntries(groups.map(g=>{const rr=rows.filter(r=>r.family===g.id);return [g.id,{cases:rr.length,correct:rr.filter(r=>r.valid).length,counts:[...new Set(rr.map(r=>r.count))],confirmedCounts:[...new Set(rr.filter(r=>r.confirmed).map(r=>r.count))],unsafe:rr.filter(r=>r.unsafe).length,matched:rr.reduce((n,r)=>n+(r.check?.matched??0),0),spots:rr.reduce((n,r)=>n+(r.check?.total??0),0)}]}));
 const summary={name,graphics:graphic.length,correctAuto:graphic.filter(r=>r.valid).length,confirmedGraphic:graphic.filter(r=>r.confirmed).length,unconfirmedGraphic:graphic.filter(r=>r.unconfirmed).length,wrongPhoto:graphic.filter(r=>r.codes.includes('photo')).length,photos:photo.length,photosSafe:photo.filter(r=>r.valid).length,unsafe:rows.filter(r=>r.unsafe).length,mutated:rows.filter(r=>r.mutated).length,spotRecall:graphic.reduce((n,r)=>n+r.check.matched,0),authoredSpots:graphic.reduce((n,r)=>n+r.check.total,0),p50:times[Math.floor(times.length*.5)],p95:times[Math.ceil(times.length*.95)-1],byFamily};
 console.log(JSON.stringify({summary}));
 if(name==='v2')fails+=summary.unsafe+summary.mutated;
}
if(args.has('--strict')&&fails)process.exitCode=1;
