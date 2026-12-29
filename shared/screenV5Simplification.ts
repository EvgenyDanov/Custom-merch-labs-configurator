import {extractV2Regions,type V2Rgb} from './screenV2Regions';
import {screenRgbToLabD50,type ScreenLab} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';
import {validateV4Spatial,type V4SpatialValidation} from './screenV4SpatialValidation';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V5SimplificationOptions {
 /** Resource bounds only. No equipment color limit, garment, ink book or price enters this model. */
 maxPaletteCandidates?:number;maxVariants?:number;maxWork?:number;
 /** Exact visible source RGB that must survive unchanged. */
 protectedColors?:readonly V2Rgb[];
 /** A separate optional digital ordered-dither visualization, not production film. */
 includeDither?:boolean;
}
export interface V5ProtectedColor {rgb:V2Rgb;literalPixels:number;visibleWeight:number;coherentMarks:number;reason:'explicit'|'rare-source-mark'|'rare-source-region';regionPixels?:number}
export interface V5SimplificationStep {palette:V2Rgb[];hypotheticalColors:number;histogramMeanDeltaE:number;histogramP95DeltaE:number;histogramErrorApproximate:boolean}
export interface V5SimplificationVariant {
 mode:'flat'|'ordered-dither';palette:V2Rgb[];hypotheticalColors:number;predicted:Uint8ClampedArray;
 quality:V4SpatialValidation;protectedAlteredPixels:0;protectedRegionPixels:number;alphaPreserved:true;
 /** Only a digital visual-quality hint. The user must explicitly inspect/select an alternative. */
 lowVisualRisk:boolean;requiresExplicitSelection:true;automaticPriceAllowed:false;physicalInkCountCertified:false;
}
export interface V5SimplificationResult {
 status:'complete'|'work-limit'|'invalid-input'|'empty'|'too-many-protected-colors';complete:boolean;
 sourcePaletteCandidateLimit:number;originalVisibleColors:number;protected:V5ProtectedColor[];steps:V5SimplificationStep[];variants:V5SimplificationVariant[];
 work:number;diagnosticOnly:true;automaticPriceAllowed:false;physicalInkCountCertified:false;sourceUnmodified:true;
}
const MAX=262144,MAX_COLORS=24,MAX_POOL=96,MAX_WORK=64_000_000,DEFAULT_WORK=48_000_000;
const key=(d:Pixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];
const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const rgbKey=(c:V2Rgb)=>c[0]*65536+c[1]*256+c[2];
const validColor=(c:unknown):c is V2Rgb=>Array.isArray(c)&&c.length===3&&c.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=255);
const diff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const lab2=(a:ScreenLab,b:ScreenLab)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const lin=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const enc=(v:number)=>v<=.0031308?v*12.92:1.055*clamp(v)**(1/2.4)-.055;
const dirs=[[1,0],[-1,0],[0,1],[0,-1]] as const;
class Budget {used=0;exhausted=false;constructor(readonly max:number){} pay(n:number){if(this.used+n>this.max){this.exhausted=true;return false;}this.used+=n;return true;}}
interface Raw {k:number;weight:number;pixels:number;lab?:ScreenLab}
const labOf=(r:Raw)=>r.lab??=screenRgbToLabD50(rgb(r.k));
function histogram(d:Pixels,n:number,b:Budget){const raw=new Map<number,Raw>();let total=0;for(let i=0;i<n;i++){if(!b.pay(1))return;const a=d[4*i+3]/255;if(a===0)continue;const k=key(d,i),v=raw.get(k);if(v){v.weight+=a;v.pixels++;}else raw.set(k,{k,weight:a,pixels:1});total+=a;}return {raw,total};}
/** An exact raw RGB component must exhibit a stable visible centerline or
 * compact core and high-contrast/transparent boundary. Tiny edge RGB modes
 * between dissimilar endpoints are not automatically protected. */
function rareMarks(d:Pixels,w:number,h:number,raw:Map<number,Raw>,total:number,b:Budget,explicit:readonly V2Rgb[]):Map<number,V5ProtectedColor>|undefined {
 const n=w*h,seen=new Uint8Array(n),queue=new Int32Array(n),marks=new Map<number,V5ProtectedColor>();const add=(k:number,count:number,explicit=false)=>{const s=raw.get(k)!;const prev=marks.get(k);marks.set(k,{rgb:rgb(k),literalPixels:s.pixels,visibleWeight:s.weight,coherentMarks:(prev?.coherentMarks??0)+count,reason:explicit||prev?.reason==='explicit'?'explicit':'rare-source-mark'});};
 for(const c of explicit)add(rgbKey(c),0,true);
 const index=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?y*w+x:-1;
 for(let start=0;start<n;start++){
  if(!b.pay(1))return;if(seen[start]||!d[4*start+3])continue;const k=key(d,start),s=raw.get(k)!,c=rgb(k);if(s.weight>total*.025){seen[start]=1;continue;}
  let head=0,end=1,x0=w,x1=-1,y0=h,y1=-1,sharp=0,clear=0,boundary=0,alphaMin=255,alphaMax=0;queue[0]=start;seen[start]=1;
  while(head<end){if(!b.pay(5))return;const i=queue[head++],x=i%w,y=Math.floor(i/w),a=d[i*4+3];x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);alphaMin=Math.min(alphaMin,a);alphaMax=Math.max(alphaMax,a);
   for(const [dx,dy] of dirs){const j=index(x+dx,y+dy);if(j<0)continue;const z=d[j*4+3];if(!z){clear++;boundary++;continue;}const l=key(d,j);if(l===k){if(!seen[j]){seen[j]=1;queue[end++]=j;}continue;}boundary++;if(diff(c,rgb(l))>=26||Math.abs(a-z)>=90)sharp++;}
  }
  const span=Math.max(x1-x0+1,y1-y0+1),minor=Math.min(x1-x0+1,y1-y0+1),coherent=end>=5&&span>=5&&minor<=2&&end>=span*.7||end>=6&&minor>=2&&end>=span*minor*.55||end>=2&&clear>=3&&clear===boundary;
  if(!coherent||boundary<3||(clear+sharp)<boundary*.72||alphaMax<1)continue;
  // Partial mark must have consistent alpha or be separated from another
  // solid hue. Ordinary transparent antialias fringe often has unstable alpha.
  if(alphaMax<128&&alphaMax-alphaMin>9&&clear<boundary*.8)continue;
  add(k,1);
 }
 return marks;
}
/** In noisy source files a genuine small hue (e.g. a colored iris or
 * line) may have no exact 5-pixel RGB core. Require positive spatial V2
 * evidence, then preserve its entire reliable label support. Merge no
 * rare hue into a larger unrelated family merely from global area. */
function protectRareRegions(d:Pixels,w:number,h:number,raw:Map<number,Raw>,marks:Map<number,V5ProtectedColor>,regions:ReturnType<typeof extractV2Regions>,b:Budget):Int32Array|undefined {
 const guard=new Int32Array(w*h).fill(-1),labs=regions.candidates.map(c=>screenRgbToLabD50(c.rgb));
 const hue=(a:ScreenLab,z:ScreenLab)=>{const u=Math.hypot(a[1],a[2]),v=Math.hypot(z[1],z[2]);return u>=12&&v>=12?(a[1]*z[1]+a[2]*z[2])/u/v:undefined;};
 for(let id=0;id<regions.candidates.length;id++){
  const c=regions.candidates[id],l=labs[id];if(!c.protected||c.weight>regions.visibleWeight*.035||c.largestComponent<4)continue;
  const distinct=Math.hypot(l[1],l[2])>=12&&!regions.candidates.some((a,j)=>j!==id&&a.protected&&a.weight>=Math.max(c.weight*2,regions.visibleWeight*.01)&&(hue(l,labs[j])??-1)>.87);
  const extremeLine=c.kind!=='region'&&(Math.max(...c.rgb)<=16||Math.min(...c.rgb)>=240&&Math.max(...c.rgb)-Math.min(...c.rgb)<=6);
  if(!distinct&&!extremeLine)continue;
  if(!b.pay(w*h))return;let best=Infinity,rep=-1,pixels=0,occ=0;
  const nearest=(k:number)=>{const a=rgb(k);return (a[0]-c.rgb[0])**2+(a[1]-c.rgb[1])**2+(a[2]-c.rgb[2])**2;};
  for(let i=0;i<guard.length;i++)if(regions.labels[i]===id&&d[4*i+3]){pixels++;const k=key(d,i),e=nearest(k),count=raw.get(k)!.pixels;if(e<best||e===best&&count>occ){best=e;rep=k;occ=count;}}
  if(rep<0||pixels<4)continue;
  const s=raw.get(rep)!,prev=marks.get(rep);marks.set(rep,{rgb:rgb(rep),literalPixels:s.pixels,visibleWeight:s.weight,coherentMarks:prev?.coherentMarks??1,reason:prev?.reason??'rare-source-region',regionPixels:pixels});
  if(!b.pay(w*h))return;for(let i=0;i<guard.length;i++)if(regions.labels[i]===id&&d[4*i+3])guard[i]=rep;
 }
 return guard;
}
function samples(raw:Map<number,Raw>){
 // Keep exact histogram up to 4096 source colors. Otherwise use 4-bit RGB
 // bins with actual observed representative colors, never invented means.
 if(raw.size<=4096)return {samples:[...raw.values()].sort((a,b)=>a.k-b.k),approximate:false};
 const bins=new Map<number,{weight:number;pixels:number;mode:Raw}>();
 for(const r of raw.values()){const c=rgb(r.k),k=(c[0]>>4)*256+(c[1]>>4)*16+(c[2]>>4);let s=bins.get(k);if(!s){s={weight:0,pixels:0,mode:r};bins.set(k,s);}s.weight+=r.weight;s.pixels+=r.pixels;if(r.weight>s.mode.weight||r.weight===s.mode.weight&&r.k<s.mode.k)s.mode=r;}
 return {samples:[...bins.values()].map(s=>({k:s.mode.k,weight:s.weight,pixels:s.pixels})).sort((a,b)=>a.k-b.k),approximate:true};
}
function candidatePool(d:Pixels,w:number,h:number,raw:Map<number,Raw>,sample:Raw[],protectedKeys:ReadonlySet<number>,b:Budget,r:ReturnType<typeof extractV2Regions>):Raw[]|undefined {
 const pool=new Map<number,Raw>();for(const k of protectedKeys)pool.set(k,raw.get(k)!);
 if(raw.size<=MAX_POOL){for(const r of raw.values())pool.set(r.k,r);return [...pool.values()].sort((a,b)=>a.k-b.k);}
 // Positively observed local source candidates from existing extractor.
 // They seed an optional design palette; unlike inference we don't claim
 // each of these is a physical ink or preserve every broad shade.
 for(const c of r.candidates){if(pool.size>=MAX_POOL)break;const l=screenRgbToLabD50(c.rgb);let nearest:Raw|undefined,best=Infinity;
  for(const s of sample){if(!b.pay(1))return;const e=lab2(l,labOf(s));if(e<best||e===best&&s.k<(nearest?.k??Infinity)){best=e;nearest=s;}}
  if(nearest)pool.set(nearest.k,raw.get(nearest.k)!);
 }
 for(const s of [...sample].sort((a,b)=>b.weight-a.weight||a.k-b.k).slice(0,32))if(pool.size<MAX_POOL)pool.set(s.k,raw.get(s.k)!);
 // Weighted color-space coverage fills remaining pool. Rare marks are
 // already protected, so this is not a low-area discard threshold.
 let nearest=new Float64Array(sample.length).fill(Infinity);
 for(const c of pool.values())for(let i=0;i<sample.length;i++){if(!b.pay(1))return;nearest[i]=Math.min(nearest[i],lab2(labOf(c),labOf(sample[i])));}
 while(pool.size<MAX_POOL){let best=-1,score=-1;for(let i=0;i<sample.length;i++){if(!b.pay(1))return;if(pool.has(sample[i].k))continue;const q=Math.sqrt(sample[i].weight)*nearest[i];if(q>score||q===score&&sample[i].k<(sample[best]?.k??Infinity)){score=q;best=i;}}
  if(best<0||score<1e-8)break;const c=raw.get(sample[best].k)!;pool.set(c.k,c);for(let i=0;i<sample.length;i++){if(!b.pay(1))return;nearest[i]=Math.min(nearest[i],lab2(labOf(c),labOf(sample[i])));}
 }
 return [...pool.values()].sort((a,b)=>a.k-b.k);
}
function summarize(distances:Float32Array,sample:Raw[],total:number){const h=new Float64Array(801);let sum=0;for(let i=0;i<sample.length;i++){const e=distances[i],weight=sample[i].weight;sum+=e*weight;h[Math.min(800,Math.ceil(e*4))]+=weight;}let p95=0,v=0;for(let i=0;i<h.length;i++){v+=h[i];if(v>=total*.95){p95=i/4;break;}}return {mean:sum/total,p95};}
const BAYER=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5] as const;
function rendering(d:Pixels,w:number,h:number,palette:V2Rgb[],marks:ReadonlyMap<number,V5ProtectedColor>,guard:Int32Array,mode:V5SimplificationVariant['mode'],b:Budget):V5SimplificationVariant|undefined {
 const labs=palette.map(screenRgbToLabD50),rawIndex=new Map(palette.map((c,i)=>[rgbKey(c),i])),cache=new Map<number,{a:number;b:number;t:number}>(),predicted=new Uint8ClampedArray(d),used=new Set<number>();
 const linear=palette.map(c=>c.map(x=>lin(x/255)));let protectedRegionPixels=0;
 for(let p=0;p<w*h;p++){
  if(!b.pay(1))return;if(!d[p*4+3])continue;const k=key(d,p),exact=rawIndex.get(k);
  const regionKey=guard[p];if(regionKey>=0&&!marks.has(k)){const id=rawIndex.get(regionKey);if(id===undefined)return;predicted.set(palette[id],4*p);used.add(id);protectedRegionPixels++;continue;}
  let choice=cache.get(k);
  if(!choice){if(exact!==undefined){choice={a:exact,b:exact,t:0};}
   else {
    if(marks.has(k))return;const c=rgb(k),l=screenRgbToLabD50(c);if(!b.pay(palette.length))return;
    const near=palette.map((v,i)=>({i,de:screenDeltaE2000(l,labs[i])})).sort((a,b)=>a.de-b.de||a.i-b.i);choice={a:near[0].i,b:near[0].i,t:0};
    if(mode==='ordered-dither'){
     let best=near[0].de;const q=c.map(x=>lin(x/255));
     for(let i=0;i<Math.min(4,near.length);i++)for(let j=i+1;j<Math.min(4,near.length);j++){
      if(!b.pay(1))return;const a=near[i].i,z=near[j].i,u=linear[a],v=linear[z],delta=v.map((x,k)=>x-u[k]),den=delta.reduce((s,x)=>s+x*x,0);if(den<1e-8)continue;
      const t=clamp(delta.reduce((s,x,k)=>s+(q[k]-u[k])*x,0)/den);if(t<.06||t>.94)continue;
      // Ordered dither uses only selected literal palette colors. Linear
      // area average is an approximation to digital appearance, not an ink model.
      const pred=u.map((x,k)=>Math.round(clamp(enc(x+t*delta[k]))*255)) as unknown as V2Rgb,err=screenDeltaE2000(l,screenRgbToLabD50(pred));
      if(err+1<best){best=err;choice={a,b:z,t};}
     }
    }
   }
   if(cache.size<65536)cache.set(k,choice);
  }
  const id=mode==='ordered-dither'&&choice.a!==choice.b&&(BAYER[((Math.floor(p/w)&3)*4)+(p%w&3)]+.5)/16<choice.t?choice.b:choice.a;
  if(marks.has(k)&&rgbKey(palette[id])!==k)return;predicted.set(palette[id],4*p);used.add(id);
 }
 if(!b.pay(w*h*4))return;const quality=validateV4Spatial(d,predicted,w,h);
 const lowVisualRisk=quality.alphaMatches&&quality.mean<=5&&quality.p95<=12&&Math.max(...quality.spatialP95)<=7&&quality.missingFeatureComponents===0&&quality.introducedFeatureComponents===0;
 return {mode,palette:palette.filter((_,i)=>used.has(i)),hypotheticalColors:used.size,predicted,quality,protectedAlteredPixels:0,protectedRegionPixels,alphaPreserved:true,lowVisualRisk,requiresExplicitSelection:true,automaticPriceAllowed:false,physicalInkCountCertified:false};
}
/** Optional new digital artwork alternatives. This function never mutates
 * the source, price or order, never assumes press maximum or physical plate
 * count, and never selects an alternative on the customer's behalf. */
export function buildV5Simplification(d:Pixels,w:number,h:number,options:V5SimplificationOptions={}):V5SimplificationResult {
 const maxPalette=options?.maxPaletteCandidates??MAX_COLORS,maxVariants=options?.maxVariants??5,maxWork=options?.maxWork??DEFAULT_WORK,b=new Budget(maxWork);
 const out:V5SimplificationResult={status:'invalid-input',complete:false,sourcePaletteCandidateLimit:maxPalette,originalVisibleColors:0,protected:[],steps:[],variants:[],work:0,diagnosticOnly:true,physicalInkCountCertified:false,automaticPriceAllowed:false,sourceUnmodified:true};
 const done=(status:V5SimplificationResult['status'])=>({...out,status,complete:status==='complete',work:b.used});
 if(!(d instanceof Uint8Array||d instanceof Uint8ClampedArray)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>MAX||w>2048||h>2048||d.length!==w*h*4||!options||typeof options!=='object'||!Number.isSafeInteger(maxPalette)||maxPalette<2||maxPalette>MAX_COLORS||!Number.isSafeInteger(maxVariants)||maxVariants<1||maxVariants>6||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>MAX_WORK||options.includeDither!==undefined&&typeof options.includeDither!=='boolean'||options.protectedColors!==undefined&&(!Array.isArray(options.protectedColors)||options.protectedColors.length>MAX_COLORS||!options.protectedColors.every(validColor)))return done('invalid-input');
 const hist=histogram(d,w*h,b);if(!hist)return done('work-limit');const {raw,total}=hist;if(!total)return done('empty');out.originalVisibleColors=raw.size;
 const explicit=options.protectedColors??[];if(explicit.some(c=>!raw.has(rgbKey(c))))return done('invalid-input');
 const marks=rareMarks(d,w,h,raw,total,b,explicit);if(!marks)return done('work-limit');if(!b.pay(w*h*12))return done('work-limit');const regions=extractV2Regions(d,w,h);
 const guard=protectRareRegions(d,w,h,raw,marks,regions,b);if(!guard)return done('work-limit');out.protected=[...marks.values()].sort((a,z)=>rgbKey(a.rgb)-rgbKey(z.rgb));if(marks.size>maxPalette)return done('too-many-protected-colors');
 const hst=samples(raw),s=hst.samples,pool=candidatePool(d,w,h,raw,s,new Set(marks.keys()),b,regions);if(!pool)return done('work-limit');
 const m=s.length,c=pool.length;if(!c)return done('empty');const matrix=new Float32Array(m*c),cur=new Float32Array(m).fill(200),weights=Float64Array.from(s.map(x=>x.weight)),selected=new Set<number>();
 for(let j=0;j<c;j++){const v=labOf(pool[j]);for(let i=0;i<m;i++){if(!b.pay(1))return done('work-limit');matrix[j*m+i]=screenDeltaE2000(labOf(s[i]),v);}}
 const add=(j:number)=>{selected.add(j);for(let i=0;i<m;i++)cur[i]=Math.min(cur[i],matrix[j*m+i]);};
 for(let j=0;j<c;j++)if(marks.has(pool[j].k))add(j);
 const record=()=>{const v=summarize(cur,s,total);out.steps.push({palette:[...selected].map(j=>rgb(pool[j].k)),hypotheticalColors:selected.size,histogramMeanDeltaE:v.mean,histogramP95DeltaE:v.p95,histogramErrorApproximate:hst.approximate});};
 if(selected.size)record();
 // Greedy facility-location addition. Each new literal source RGB must
 // reduce perceptual weighted distortion; no desired physical ink count.
 while(selected.size<Math.min(maxPalette,c)){
  let best=-1,gain=-1;
  for(let j=0;j<c;j++)if(!selected.has(j)){
   if(!b.pay(m))return done('work-limit');let g=0;for(let i=0;i<m;i++){const e=matrix[j*m+i],p=cur[i];if(e<p)g+=weights[i]*(p*p-e*e);}if(g>gain||g===gain&&pool[j].k<(pool[best]?.k??Infinity)){gain=g;best=j;}
  }
  if(best<0||gain<1e-8)break;add(best);record();
 }
 if(!out.steps.length)return done('empty');
 // Report a quality-space frontier: first candidates meeting independent
 // visual thresholds, plus the best bounded palette. The equipment cap
 // isn't an input; a later UI can compare count to capability separately.
 const chosen=new Set<number>();for(const target of [12,8,5,3,1.5]){const i=out.steps.findIndex(a=>a.histogramMeanDeltaE<=target);if(i>=0)chosen.add(i);}
 chosen.add(out.steps.length-1);const indices=[...chosen].sort((a,b)=>a-b);const maxFlat=options.includeDither&&maxVariants>1?maxVariants-1:maxVariants;while(indices.length>maxFlat)indices.splice(indices.length===2?0:1,1);
 for(const i of indices){const v=rendering(d,w,h,out.steps[i].palette,marks,guard,'flat',b);if(!v)return done('work-limit');out.variants.push(v);}
 if(options.includeDither&&out.variants.length<maxVariants){const candidate=out.variants.find(v=>v.hypotheticalColors>=2&&v.quality.mean>1.5);if(candidate){const v=rendering(d,w,h,candidate.palette,marks,guard,'ordered-dither',b);if(!v)return done('work-limit');out.variants.push(v);}}
 return done('complete');
}
