/** Fresh phase-2 validation, separately authored after first frozen holdout.
 * No external/private inputs. Authored logo and distressed inks are known;
 * continuous-tone fields have no discrete ink count. --strict fails only
 * incorrect confirmed counts/missing or invented plates, non-manual
 * continuous-tone fields, or input mutation. Conservative manual is tracked.
 * node --import tsx deploy/check-screen-v2-next-fresh.mts [--engine-root=DIR]
 */
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import type {ScreenAnalysisOptions,ScreenInk} from '../shared/screenAnalysis.ts';
type RGB=readonly [number,number,number];
type Raster={w:number,h:number,d:Uint8ClampedArray};
type Family={id:string;kind:'flat-logo'|'distressed'|'continuous';src:Raster;pigments?:RGB[];fabricHex:string;tol:number};
type Case=Family&{group:string;variant:string};
const clamp=(v:number)=>Math.round(Math.max(0,Math.min(255,v)));
const unit=(v:number)=>Math.max(0,Math.min(1,v));
const hex=(c:RGB)=>'#'+c.map(x=>clamp(x).toString(16).padStart(2,'0')).join('');
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as unknown as RGB;
function noise(x:number,y:number,n:number){
 let q=Math.imul(x+0x9d1,0x899e179b)^Math.imul(y+0xd84,0x12fa3e57)^Math.imul(n+0x16b9,0x6ab6f913);
 q=Math.imul(q^(q>>>15),0x795eca77);q=Math.imul(q^(q>>>16),0x9edfb1cf);return ((q^(q>>>16))>>>0)/4294967295;
}
function render(w:number,h:number,sample:(u:number,v:number,x:number,y:number)=>readonly number[]):Raster{
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(sample((x+.5)/w,(y+.5)/h,x,y).map(clamp),(y*w+x)*4);
 return {w,h,d};
}
function canvas(g:Raster){
 const c=createCanvas(g.w,g.h),ctx=c.getContext('2d'),im=ctx.createImageData(g.w,g.h);im.data.set(g.d);ctx.putImageData(im,0,0);return c;
}
function resize(g:Raster,w:number,h:number,smooth=true):Raster{
 const c=createCanvas(w,h),ctx=c.getContext('2d');ctx.imageSmoothingEnabled=smooth;ctx.imageSmoothingQuality='high';ctx.drawImage(canvas(g),0,0,w,h);return {w,h,d:ctx.getImageData(0,0,w,h).data};
}
async function encode(s:Raster,quality:number):Promise<Raster>{
 const c=canvas(s),ctx=c.getContext('2d');ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#deddda';ctx.fillRect(0,0,s.w,s.h);
 const image=await loadImage(c.toBuffer('image/jpeg',quality)),oc=createCanvas(s.w,s.h).getContext('2d');oc.drawImage(image,0,0);
 const d=oc.getImageData(0,0,s.w,s.h).data;for(let i=3;i<d.length;i+=4)d[i]=s.d[i];return {w:s.w,h:s.h,d};
}
const invisible=[15,203,177,0];
const WH=[620,420] as const;
function logoOne(p:RGB[]){
 // Angular interlocking letterform plus small rectangular wordmark. All
 // areas intentionally separate, and blank holes are truly transparent.
 return render(...WH,(u,v)=>{
  if(u>.12&&u<.79&&v>.12&&v<.78){
   const y=v-.12,x=u-.12;
   if(x<.11||y<.12||Math.abs(x-.16-y*.54)<.065)return [...p[0],255];
   if(x>.39&&(y>.49||x>.57||Math.abs(x-.61+y*.28)<.065))return [...p[1],255];
  }
  if(v>.83&&v<.875&&u>.15&&u<.87&&Math.floor((u-.15)/.055)%3!==2)return [...p[1],255];
  return invisible;
 });
}
function logoTwo(p:RGB[]){
 // Three filled vector regions (opaque white badge, dark strokes, orange mark).
 // White ink on dark cloth shares the physical underbase.
 return render(...WH,(u,v)=>{
  const x=(u-.51)/.43,y=(v-.5)/.43;
  if(Math.abs(x)+Math.abs(y)*.78>1.12||Math.abs(y)>1)return invisible;
  if(Math.abs(x)+Math.abs(y)*.78>1.02||Math.abs(y)>.94)return [...p[1],255];
  if(Math.abs(x-.2*y)<.11&&Math.abs(y)<.68||Math.abs(y+.45)<.085&&Math.abs(x)<.57)return [...p[1],255];
  if((x-.39)**2+(y-.34)**2<.16**2)return [...p[2],255];
  return [...p[0],255];
 });
}
function logoThree(p:RGB[]){
 // A one-color emblem with a tiny coherent distinct registration-like accent,
 // deliberately separated by transparent gutters. This is not a noise spike.
 return render(...WH,(u,v)=>{
  const x=(u-.53)/.41,y=(v-.49)/.42,r=Math.hypot(x,y),theta=Math.atan2(y,x);
  if(r<.85&&(r>.70||r<.61&&r>.22&&Math.sin(theta*5)>-.3))return [...p[0],255];
  if(Math.abs(u-.135)<.012&&Math.abs(v-.735)<.019)return [...p[1],255];
  return invisible;
 });
}
function distressed(p:RGB[],seed:number,mode:'grain'|'soft'){
 return render(...WH,(u,v,x,y)=>{
  const dx=(u-.49)/.455,dy=(v-.5)/.405;
  if(Math.abs(dx)+Math.abs(dy)*.62>1.14||Math.abs(dy)>1||Math.abs(v-.5)<.013)return invisible;
  const c=p[u+.075*Math.cos(v*9)<.48?0:1];
  const r=noise(x,y,seed),hole=noise(x>>2,y>>2,seed+21);
  const local=unit(.64+.25*Math.sin(u*19-v*6));
  if(hole<.14||r<.09)return invisible;
  const alpha=mode==='grain'?(r<.39?25+230*r/.39:255):(r<local?Math.max(20,255*(r/local)**.59):255);
  const alphaRgb=mode==='soft'&&r<local&&noise(x,y,seed+71)<.85;
  return [...c.map(k=>alphaRgb?k*alpha/255:k),alpha];
 });
}
function continuous(seed:number,mode:'warm'|'muted'){
 // Two procedural rounded, fabric-like surfaces: continuously varying
 // pigment/lighting and fine texture; no authored plates or hard color fills.
 return render(...WH,(u,v,x,y)=>{
  const dx=(u-.49)/.46,dy=(v-.51)/.46,r=Math.hypot(dx,dy);
  if(r>1.015)return invisible;
  const hills=unit(.52+.28*Math.sin(v*9+u*5)+.19*Math.sin(u*15-v*3));
  const coating=unit(.53+.33*Math.cos(u*11+v*3)+.09*Math.sin(v*21));
  const shade=unit(.26+.60*Math.sqrt(Math.max(0,1-Math.min(r,.999)**2))+.1*Math.cos(v*23+u*7));
  const warm=mode==='warm'?[[173,121,88],[195,163,138],[134,82,59]]:[[101,122,118],[147,149,141],[88,107,117]];
  const speck=(noise(x,y,seed)-.5)*9+2.3*Math.sin(x*2.7+y*.48);
  const seam=.11*Math.exp(-((u-.39)**2*57+(v-.41)**2*12));
  const c=warm[0].map((k,i)=>(k*(1-hills)+warm[1][i]*hills)*(1-coating*.52)+warm[2][i]*coating*.52);
  return [...c.map((k,i)=>(k*(.47+shade*.64)+speck)*(1-seam)+[232,225,213][i]*seam),255*unit((1.015-r)*30)];
 });
}
const G:Family[]=[];
const pa:RGB[]=[[32,55,77],[218,161,39]];
const pb:RGB[]=[[255,255,255],[34,42,53],[228,98,36]];
const pc:RGB[]=[[49,118,166],[196,51,127]];
G.push({id:'interlocking-monogram',kind:'flat-logo',src:logoOne(pa),pigments:pa,fabricHex:'#ffffff',tol:5});
G.push({id:'white-badge',kind:'flat-logo',src:logoTwo(pb),pigments:pb,fabricHex:'#293243',tol:6});
G.push({id:'two-mark-emblem',kind:'flat-logo',src:logoThree(pc),pigments:pc,fabricHex:'#ffffff',tol:6});
const pd:RGB[]=[[172,145,88],[42,102,83]];
const pe:RGB[]=[[210,86,67],[57,113,166]];
G.push({id:'density-grain',kind:'distressed',src:distressed(pd,57218,'grain'),pigments:pd,fabricHex:'#30323b',tol:6});
G.push({id:'density-soft',kind:'distressed',src:distressed(pe,73919,'soft'),pigments:pe,fabricHex:'#ffffff',tol:6});
G.push({id:'weathered-warm',kind:'continuous',src:continuous(537991,'warm'),fabricHex:'#222228',tol:0});
G.push({id:'weathered-muted',kind:'continuous',src:continuous(94211,'muted'),fabricHex:'#ffffff',tol:0});
const cases:Case[]=[];
for(const group of G){
 const variants:[string,Raster][]=[['original',group.src],['smooth',resize(group.src,310,210)],['nearest',resize(group.src,244,165,false)]];
 if(group.kind==='flat-logo')variants.push(['jpeg',await encode(resize(group.src,310,210),87)]);
 for(const [variant,src] of variants)cases.push({...group,id:group.id+'/'+variant,group:group.id,src,variant});
}
const args=new Map(process.argv.slice(2).map(s=>s.split('=',2) as [string,string|undefined]));
const digest=createHash('sha256');for(const c of cases){digest.update(JSON.stringify({...c,src:{w:c.src.w,h:c.src.h}}));digest.update(c.src.d)}
console.log(JSON.stringify({corpus:'screen-v2-next-fresh',cases:cases.length,manifestSha256:digest.digest('hex'),generatorSha256:createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')}));
if(args.has('--manifest-only'))process.exit(0);
const er=args.get('--engine-root'),path=(f:string)=>er?pathToFileURL(resolve(er,'shared',f)).href:new URL('../shared/'+f,import.meta.url).href;
const {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000}=await import(path('screenAnalysis.ts'));
const {analyzeScreenRgbaV2}=await import(path('screenAnalysisV2.ts'));
const book=[...new Set(G.flatMap(g=>g.pigments??[]).map(hex))].map(h=>({hex:h,name:'Fresh test '+h}));
const options:ScreenAnalysisOptions={fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book};
function match(expected:RGB[],source:ScreenInk[],tol:number){
 const labs=source.map(s=>screenRgbToLab(rgb(s.sourceHex)));
 const d=expected.map(c=>labs.map(l=>screenDeltaE2000(screenRgbToLab(c),l))),owners=new Array(source.length).fill(-1);
 function assign(i:number,seen:Set<number>):boolean{
  for(const {e,j} of d[i].map((e:number,j:number)=>({e,j})).filter((x:{e:number})=>x.e<=tol).sort((a:{e:number},b:{e:number})=>a.e-b.e)){
   if(seen.has(j))continue;seen.add(j);if(owners[j]===-1||assign(owners[j],seen)){owners[j]=i;return true;}
  }return false;
 }
 for(let i=0;i<expected.length;i++)assign(i,new Set());
 const matched=new Set(owners.filter(i=>i>=0));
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
  const check=c.pigments?match(c.pigments,source,c.tol):null;
  const count=c.pigments?c.pigments.length+(c.fabricHex!=='#ffffff'&&!c.pigments.some(p=>Math.min(...p)>=248&&Math.max(...p)-Math.min(...p)<=4)?1:0):null;
  const confirmed=a.status==='ok'||a.status==='manual'&&!a.formCountsUnconfirmed&&a.reviewCodes?.includes('form-limit');
  const valid=count===null?a.status==='manual':a.status==='ok'&&!a.formCountsUnconfirmed&&a.inks.length===count&&check?.matched===check?.total;
  const unsafe=count===null?a.status!=='manual':confirmed&&(a.inks.length!==count||check?.matched!==check?.total);
  const mutated=before!==createHash('sha256').update(c.src.d).digest('hex');
  const row={name,id:c.id,group:c.group,kind:c.kind,width:c.src.w,height:c.src.h,expectedForms:count,status:a.status,count:a.inks.length,unconfirmed:!!a.formCountsUnconfirmed,confirmed:!!confirmed,codes:a.reviewCodes??[],check,palette:source.map((s:ScreenInk)=>s.sourceHex),valid,unsafe,mutated,ms:+ms.toFixed(2)};
  rows.push(row);console.log(JSON.stringify(row));
 }
 const graphic=rows.filter(r=>r.kind!=='continuous'),photo=rows.filter(r=>r.kind==='continuous'),times=rows.map(r=>r.ms).sort((a,b)=>a-b);
 const byFamily=Object.fromEntries(G.map(g=>{const rr=rows.filter(r=>r.group===g.id);return [g.id,{cases:rr.length,correct:rr.filter(r=>r.valid).length,counts:[...new Set(rr.map(r=>r.count))],confirmedCounts:[...new Set(rr.filter(r=>r.confirmed).map(r=>r.count))],unsafe:rr.filter(r=>r.unsafe).length,matched:rr.reduce((n,r)=>n+(r.check?.matched??0),0),spots:rr.reduce((n,r)=>n+(r.check?.total??0),0)}]}));
 const summary={name,graphics:graphic.length,correctAuto:graphic.filter(r=>r.valid).length,confirmedGraphic:graphic.filter(r=>r.confirmed).length,unconfirmedGraphic:graphic.filter(r=>r.unconfirmed).length,wrongPhoto:graphic.filter(r=>r.codes.includes('photo')).length,photos:photo.length,photosSafe:photo.filter(r=>r.valid).length,unsafe:rows.filter(r=>r.unsafe).length,mutated:rows.filter(r=>r.mutated).length,spotRecall:graphic.reduce((n,r)=>n+r.check.matched,0),authoredSpots:graphic.reduce((n,r)=>n+r.check.total,0),p50:times[Math.floor(times.length*.5)],p95:times[Math.ceil(times.length*.95)-1],byFamily};
 console.log(JSON.stringify({summary}));
 if(name==='v2')fails+=summary.unsafe+summary.mutated;
}
if(args.has('--strict')&&fails)process.exitCode=1;
