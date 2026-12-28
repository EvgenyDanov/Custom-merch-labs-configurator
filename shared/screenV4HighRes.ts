/** Offline-only source-anchor supplement. No physical plates or prices.
 * Real aligned higher-resolution source geometry + forward projection into
 * the primary sample are required. A numerical match is not authentication:
 * caller supplies a true independent crop of the same original. */
import {extractV2Regions,type V2Rgb} from './screenV2Regions';
import type {V4ComparisonSample} from './screenV4Candidates';
import {screenRgbToLab,screenDeltaE2000} from './screenAnalysis';
type Pixels=Uint8Array|Uint8ClampedArray;
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,MAX_SAMPLES=2,MAX_SEEDS=32;
const dirs=[[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]] as const;
const hex=(c:V2Rgb)=>c.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const d2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const md=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const dist=(a:V2Rgb,b:V2Rgb)=>Math.sqrt(d2(a,b));
const at=(d:Pixels,p:number):V2Rgb=>[d[p*4],d[p*4+1],d[p*4+2]];
const rgbaOK=(d:Pixels,w:number,h:number)=>Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w*h<=MAX_PIXELS&&
  (d instanceof Uint8Array||d instanceof Uint8ClampedArray)&&d.length===w*h*4;
const colorOK=(v:V2Rgb)=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&x>=0&&x<=255);
const clampInt=(v:number|undefined,fallback:number,min:number,max:number)=>Number.isFinite(v)?Math.max(min,Math.min(max,Math.floor(v!))):fallback;
export interface V4HighResOptions {
 maxComparisonSamples?:number;maxSeedTrials?:number;maxSupplementCandidates?:number;
}
export interface V4HighResRegistration {
 sampleName:string;sampleSide:number;accepted:boolean;
 reason:'registered'|'dimensions'|'not-higher-resolution'|'aspect-or-crop'|'projection-mismatch'|'empty-source';
 meanPremultipliedError?:number;p95PremultipliedError?:number;grossMismatchFraction?:number;
 worstActiveTileMean?:number;alphaVolumeMismatch?:number;regionalOverflow?:boolean;smoothedMeanError?:number;worstSmoothedTileMean?:number;
}
export interface V4HighResSupplement {
 rgb:V2Rgb;sampleName:string;sampleSide:number;source:'regional'|'local-opaque-geometry';
 nearestBaselineDistance:number;opaqueSupportPixels:number;independentPixels:number;
 componentCount:number;largestComponent:number;largestExtent:number;
 projectedSignal:number;projectedCells:number;projectionResidualImprovement:number;
 projectionSignalRetained:number;hypothetical:true;
}
export interface V4HighResReport {
 supplements:V4HighResSupplement[];sampleChecks:V4HighResRegistration[];budgetExceeded:boolean;
}
interface Projection {rgba:Float32Array;sx:number;sy:number}
function predictArea(data:Pixels,hw:number,hh:number,w:number,h:number):Projection{
 const rgba=new Float32Array(w*h*4),sx=hw/w,sy=hh/h,den=sx*sy;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const x0=x*sx,x1=(x+1)*sx,y0=y*sy,y1=(y+1)*sy,q=(y*w+x)*4;
  let r=0,g=0,b=0,a0=0;
  for(let yy=Math.floor(y0);yy<Math.min(hh,Math.ceil(y1));yy++){
   const wy=Math.min(y1,yy+1)-Math.max(y0,yy);
   for(let xx=Math.floor(x0);xx<Math.min(hw,Math.ceil(x1));xx++){
    const wx=Math.min(x1,xx+1)-Math.max(x0,xx),weight=wx*wy,off=(yy*hw+xx)*4,a=data[off+3];
    if(!a)continue;const op=weight*a/255;r+=data[off]*op;g+=data[off+1]*op;b+=data[off+2]*op;a0+=weight*a;
   }
  }
  rgba[q]=r/den;rgba[q+1]=g/den;rgba[q+2]=b/den;rgba[q+3]=a0/den;
 }
 return {rgba,sx,sy};
}
/** Construct a canonical primary proxy from the authorized higher-resolution
 * source crop itself, avoiding independently decoded kernel/phase differences.
 * Alpha is area-averaged; RGB is averaged premultiplied and unpremultiplied
 * exactly once. Fully invisible pixels become canonical transparent black.
 * The same registered crop/aspect is retained; no implicit bbox selection.
 * Returns undefined for malformed input or upsampling requests. */
export function createV4RegisteredPrimary(sample:V4ComparisonSample,maxSide=512):V4ComparisonSample|undefined{
 if(!rgbaOK(sample.data,sample.width,sample.height)||!Number.isInteger(maxSide)||maxSide<1||maxSide>1024||maxSide>Math.max(sample.width,sample.height))return;
 const scale=maxSide/Math.max(sample.width,sample.height),width=Math.max(1,Math.round(sample.width*scale)),height=Math.max(1,Math.round(sample.height*scale));
 const p=predictArea(sample.data,sample.width,sample.height,width,height),data=new Uint8ClampedArray(width*height*4);
 for(let i=0;i<data.length;i+=4){
  const alpha=p.rgba[i+3];if(!alpha)continue;
  const a=Math.round(alpha);if(!a)continue;
  data[i]=p.rgba[i]*255/alpha;data[i+1]=p.rgba[i+1]*255/alpha;data[i+2]=p.rgba[i+2]*255/alpha;data[i+3]=a;
 }
 return {data,width,height,name:'registered-area-primary'};
}
function register(data:Pixels,w:number,h:number,sample:V4ComparisonSample):{check:V4HighResRegistration;projection?:Projection}{
 const s:V4HighResRegistration={sampleName:sample.name??'alternate',sampleSide:Math.max(sample.width,sample.height),accepted:false,reason:'dimensions'};
 const hw=sample.width,hh=sample.height;
 if(!rgbaOK(sample.data,hw,hh))return {check:s};
 if(hw<w||hh<h||Math.max(hw,hh)<Math.max(w,h)*1.25){s.reason='not-higher-resolution';return {check:s};}
 if(Math.abs(hw*h-hh*w)>2*Math.max(hw,hh,w,h)){s.reason='aspect-or-crop';return {check:s};}
 const projection=predictArea(sample.data,hw,hh,w,h),pred=projection.rgba;
 const hist=new Float64Array(256),tileSize=Math.max(8,Math.ceil(Math.max(w,h)/16));
 const tilesW=Math.ceil(w/tileSize),tilesH=Math.ceil(h/tileSize),tileMass=new Float64Array(tilesW*tilesH),tileError=new Float64Array(tilesW*tilesH);
 let union=0,error=0,gross=0,alphaA=0,alphaB=0;
 for(let p=0;p<w*h;p++){
  const i=4*p,a=data[i+3],b=pred[i+3],weight=Math.max(a,b)/255;
  alphaA+=a;alphaB+=b;if(weight<=.0625)continue;
  const ar=a/255,er=Math.max(Math.abs(data[i]*ar-pred[i]),Math.abs(data[i+1]*ar-pred[i+1]),Math.abs(data[i+2]*ar-pred[i+2]),Math.abs(a-b));
  union+=weight;error+=weight*er;hist[Math.min(255,Math.round(er))]+=weight;if(er>48)gross+=weight;
  const x=p%w,y=Math.floor(p/w),t=Math.floor(y/tileSize)*tilesW+Math.floor(x/tileSize);tileMass[t]+=weight;tileError[t]+=weight*er;
 }
 if(union<.5){s.reason='empty-source';return {check:s};}
 let count=0,p95=255;for(let i=0;i<256;i++){count+=hist[i];if(count>=union*.95){p95=i;break;}}
 let worst=0;for(let t=0;t<tileMass.length;t++)if(tileMass[t]>=8)worst=Math.max(worst,tileError[t]/tileMass[t]);
 // Independently rendered decoder proxies may sample fine texture using
 // different interpolation kernels. Verify the low-pass spatial field too.
 let smoothSum=0,smoothWeight=0;const smoothTileMass=new Float64Array(tilesW*tilesH),smoothTileError=new Float64Array(tilesW*tilesH);
 for(let y=0;y<h;y+=4)for(let x=0;x<w;x+=4){
  const sums=new Float64Array(4);let area=0,am=0;
  for(let yy=y;yy<Math.min(h,y+4);yy++)for(let xx=x;xx<Math.min(w,x+4);xx++){
   const off=4*(yy*w+xx),a=data[off+3],b=pred[off+3];am+=Math.max(a,b);area++;
   for(let j=0;j<3;j++)sums[j]+=data[off+j]*a/255-pred[off+j];
   sums[3]+=a-b;
  }
  const weight=am/255/area;if(weight<=.0625)continue;
  const se=Math.max(...Array.from(sums,v=>Math.abs(v/area))),ti=Math.floor(y/tileSize)*tilesW+Math.floor(x/tileSize);
  smoothSum+=weight*se;smoothWeight+=weight;smoothTileMass[ti]+=weight;smoothTileError[ti]+=weight*se;
 }
 const smoothError=smoothSum/Math.max(.0001,smoothWeight);let worstSmooth=0;for(let t=0;t<smoothTileMass.length;t++)if(smoothTileMass[t]>=2)worstSmooth=Math.max(worstSmooth,smoothTileError[t]/smoothTileMass[t]);
 Object.assign(s,{meanPremultipliedError:error/union,p95PremultipliedError:p95,grossMismatchFraction:gross/union,worstActiveTileMean:worst,smoothedMeanError:smoothError,worstSmoothedTileMean:worstSmooth,
  alphaVolumeMismatch:Math.abs(alphaA-alphaB)/Math.max(1,alphaA,alphaB)});
 // Permit small decoder-kernel differences but refuse mismatched crops;
 // candidate-local positive projection cannot borrow this global allowance.
 s.accepted=s.meanPremultipliedError!<=18&&p95<=60&&s.grossMismatchFraction!<=.06&&worst<=30&&smoothError<=8&&worstSmooth<=25&&s.alphaVolumeMismatch!<=.035;
 s.reason=s.accepted?'registered':'projection-mismatch';return s.accepted?{check:s,projection}:{check:s};
}
/** Registration-only replay for an independently validating caller. */
export function checkV4HighResRegistration(data:Pixels,w:number,h:number,sample:V4ComparisonSample):V4HighResRegistration{
 if(!rgbaOK(data,w,h))return {sampleName:sample.name??'alternate',sampleSide:Math.max(sample.width,sample.height),accepted:false,reason:'dimensions'};
 return register(data,w,h,sample).check;
}
interface Seed {rgb:V2Rgb;source:V4HighResSupplement['source'];score:number}
function closest(rgb:V2Rgb,palette:readonly V2Rgb[]):number{
 let best=Infinity;for(const c of palette)best=Math.min(best,d2(rgb,c));return Math.sqrt(best);
}
function segment(p:V2Rgb,a:V2Rgb,b:V2Rgb):V2Rgb{
 const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],d=x*x+y*y+z*z;
 const t=d?Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*y+(p[2]-a[2])*z)/d)):0;
 return [a[0]+t*x,a[1]+t*y,a[2]+t*z];
}
function bestBaselineMix(p:V2Rgb,palette:readonly V2Rgb[]):{rgb:V2Rgb;distance:number}{
 // Digital counterfactual includes neutral light/dark endpoints (NOT inks).
 const ends:V2Rgb[]=[...palette,[0,0,0],[255,255,255]];
 let best=ends[0],error=d2(p,best);
 for(let i=0;i<ends.length;i++){
  const di=d2(p,ends[i]);if(di<error){error=di;best=ends[i];}
  for(let j=0;j<i;j++){const m=segment(p,ends[i],ends[j]),e=d2(p,m);if(e<error){best=m;error=e;}}
 }
 return {rgb:best,distance:Math.sqrt(error)};
}
function approximateHullDistance(p:V2Rgb,palette:readonly V2Rgb[]):number{
 // Frank-Wolfe on a tiny convex RGB hull. Used only as a conservative
 // ambiguity veto for the special supplement path, not proof of ink count.
 const ends:V2Rgb[]=[...palette,[0,0,0],[255,255,255]];
 let current=bestBaselineMix(p,palette).rgb;
 for(let t=0;t<40;t++){
  let best=ends[0],lowest=Infinity;
  for(const e of ends){const value=(current[0]-p[0])*e[0]+(current[1]-p[1])*e[1]+(current[2]-p[2])*e[2];
   if(value<lowest){lowest=value;best=e;}}
  const next=segment(p,current,best);if(dist(next,current)<.02)break;current=next;
 }
 return dist(current,p);
}
function discoverSeeds(d:Pixels,w:number,h:number,palette:readonly V2Rgb[],regional:ReturnType<typeof extractV2Regions>,limit:number):
 {seeds:Seed[];overflow:boolean}{
 const bins=new Map<number,{rgb:V2Rgb;points:number;strength:number;novelty:number}>();
 const labs=palette.map(screenRgbToLab);
 function novel(rgb:V2Rgb){
  if(closest(rgb,palette)<9)return false;
  const lab=screenRgbToLab(rgb);return labs.every(x=>screenDeltaE2000(lab,x)>3.5);
 }
 const regionSeeds:Seed[]=regional.candidates.filter(c=>c.protected&&novel(c.rgb))
  .map(c=>({rgb:c.rgb,source:'regional',score:Math.min(24,c.corePixels)+Math.min(12,c.largestComponent)+closest(c.rgb,palette)/5}));
 // Novel raw local atoms supplement a bounded regional extractor. This
 // handles dense illustration overflow before an authentic rare fine wire.
 // No histogram-only seed: each must come from opaque local geometry.
 for(let p=0;p<w*h;p++){
  const i=4*p;if(d[i+3]<247)continue;
  const rgb=at(d,p),novelty=closest(rgb,palette);if(novelty<20)continue;
  const x=p%w,y=Math.floor(p/w);let near=0,exact=0,transparent=0;
  for(const [dx,dy] of dirs){
   const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h){transparent++;continue;}
   const q=yy*w+xx,a=d[4*q+3];if(a<16){transparent++;continue;}
   if(a>=232&&md(rgb,at(d,q))<=12){near++;if(md(rgb,at(d,q))<=3)exact++;}
  }
  const detached=transparent>=5;
  if(near<2&&!(detached&&transparent===8))continue;
  // Buckets only index local atoms; representative remains an observed RGB.
  const key=(rgb[0]>>3)*1024+(rgb[1]>>3)*32+(rgb[2]>>3),strength=near+exact*2+(detached?4:0);
  const old=bins.get(key);
  if(old){old.points++;if(strength>old.strength||strength===old.strength&&novelty>old.novelty){old.rgb=rgb;old.strength=strength;old.novelty=novelty;}}
  else bins.set(key,{rgb,points:1,strength,novelty});
 }
 // Color direction unexplained by baseline+local coherence; frequency
 // is only a bounded tie-break, not an area cutoff.
 const localSeeds:Seed[]=Array.from(bins.values()).map(v=>({rgb:v.rgb,source:'local-opaque-geometry',
  score:v.strength+Math.min(6,Math.log2(v.points+1))+Math.min(100,v.novelty/2)}));
 localSeeds.sort((a,b)=>b.score-a.score||hex(a.rgb).localeCompare(hex(b.rgb)));
 const pool=localSeeds.slice(0,limit*8);
 for(const s of pool)s.score+=Math.min(180,bestBaselineMix(s.rgb,palette).distance*1.5);
 for(const s of regionSeeds)s.score+=Math.min(180,bestBaselineMix(s.rgb,palette).distance*1.5);
 const seeds:Seed[]=[];const add=(s:Seed)=>{
  if(seeds.length>=limit||seeds.some(x=>dist(x.rgb,s.rgb)<=16)||!novel(s.rgb))return;
  seeds.push(s);
 };
 regionSeeds.sort((a,b)=>b.score-a.score||hex(a.rgb).localeCompare(hex(b.rgb)));
 pool.sort((a,b)=>b.score-a.score||hex(a.rgb).localeCompare(hex(b.rgb)));
 for(const s of regionSeeds.slice(0,Math.ceil(limit/3)))add(s);
 for(const s of pool)add(s);
 for(const s of regionSeeds)add(s);
 return {seeds,overflow:regionSeeds.length+localSeeds.length>limit};
}
function shadeDirectionAmbiguous(a:V2Rgb,palette:readonly V2Rgb[]):boolean{
 // Do not infer a new physical channel from a higher-chroma extrapolation
 // of an already represented hue alone (common in textured red/blue).
 // Distinct near-hue solids remain ordinary regional candidates; this
 // *special high-res-only rescue* requires stronger novelty. No decision
 // about merging/deleting a baseline pigment is made here.
 const mean=(a[0]+a[1]+a[2])/3,va=a.map(x=>x-mean),na=Math.hypot(...va);
 if(na<18)return false;
 return palette.some(b=>{
  const m=(b[0]+b[1]+b[2])/3,vb=b.map(x=>x-m),nb=Math.hypot(...vb);
  return nb>=14&&(va[0]*vb[0]+va[1]*vb[1]+va[2]*vb[2])/(na*nb)>.925;
 });
}
interface Geometry {indices:Uint32Array;opaquePixels:number;largest:number;extent:number;components:number}
function independentGeometry(d:Pixels,w:number,h:number,seed:Seed,palette:readonly V2Rgb[]):Geometry|undefined{
 const color=seed.rgb,mix=bestBaselineMix(color,palette);
 // Fully explainable by an existing digital pigment chord: ambiguous here.
 // This helper only authorizes positive *additions*, not removal/merging.
 if(mix.distance<12||approximateHullDistance(color,palette)<15||shadeDirectionAmbiguous(color,palette))return;
 const n=w*h,mask=new Uint8Array(n),ind=new Uint8Array(n);let opaquePixels=0;
 for(let p=0;p<n;p++){
  if(d[4*p+3]<247||dist(at(d,p),color)>24)continue;
  mask[p]=1;opaquePixels++;
 }
 if(!opaquePixels)return;
 const get=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?y*w+x:-1;
 for(let p=0;p<n;p++)if(mask[p]){
  const x=p%w,y=Math.floor(p/w),raw=at(d,p);
  let same=0,transparent=0,foreign=0,uniformForeign=true,bg:V2Rgb|undefined,interior=true,alignedLine=false;
  for(const [dx,dy] of dirs){
   const q=get(x+dx,y+dy);
   if(q<0||d[q*4+3]<16){transparent++;interior=false;continue;}
   if(d[q*4+3]<232)interior=false;
   if(d[q*4+3]>=232&&dist(raw,at(d,q))<=20){same++;continue;}
   foreign++;const b=at(d,q);
   if(d[q*4+3]<232||dist(raw,b)<35||bg&&md(bg,b)>18)uniformForeign=false;
   bg??=b;
  }
  for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
   const a=get(x-dx,y-dy),b=get(x+dx,y+dy);
   if(a>=0&&b>=0&&mask[a]&&mask[b]&&dist(raw,at(d,a))<=20&&dist(raw,at(d,b))<=20){alignedLine=true;break;}
  }
  // An opaque novel line inside a black outline has full-alpha interior,
  // not necessarily detached transparency. Stable actual RGB is required.
  const detached=transparent===8||transparent>=4&&foreign===0;
  const isolated=uniformForeign&&foreign>=6&&transparent===0&&d[4*p+3]===255;
  if(interior&&same>=2&&(alignedLine||same>=3)||detached&&(same||transparent===8)||isolated)ind[p]=1;
 }
 const seen=new Uint8Array(n),queue=new Int32Array(n),points:number[]=[];
 let components=0,largest=0,extent=0;
 for(let p=0;p<n;p++){
  if(seen[p]||!mask[p])continue;
  let head=0,tail=0,positives=0,minX=w,maxX=0,minY=h,maxY=0;
  queue[tail++]=p;seen[p]=1;
  while(head<tail){
   const q=queue[head++],x=q%w,y=Math.floor(q/w);positives+=ind[q];
   minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
   for(const [dx,dy] of dirs){const t=get(x+dx,y+dy);if(t>=0&&mask[t]&&!seen[t]){seen[t]=1;queue[tail++]=t;}}
  }
  const mx=Math.max(maxX-minX+1,maxY-minY+1);
  // Geometry, not occupied area. Exact isolated marks may be one pixel;
  // a noisy edge must have a repeated coherent line/core.
  if(!(positives>=2&&mx>=3&&positives/tail>=.20||tail===1&&ind[p]===1&&d[4*p+3]===255))continue;
  components++;largest=Math.max(largest,tail);extent=Math.max(extent,mx);
  for(let i=0;i<tail;i++)if(ind[queue[i]])points.push(queue[i]);
 }
 // A candidate color mostly consists of incoherent spots: do not make a
 // tiny arbitrary island positive by choosing its strongest few pixels.
 // An actual long thin connected witness (or exact single detached mark)
 // can still survive despite numerous weaker surrounding variants.
 if(points.length/opaquePixels<.10&&extent<16&&!(points.length===1&&opaquePixels===1))return;
 return points.length?{indices:Uint32Array.from(points),opaquePixels,largest,extent,components}:undefined;
}
function compareProjection(primary:Pixels,w:number,h:number,sample:V4ComparisonSample,projection:Projection,geom:Geometry,palette:readonly V2Rgb[]){
 const d=sample.data,hw=sample.width,{sx,sy,rgba}=projection;
 // Counterfactual: replace positively witnessed high-resolution pixels
 // with their best existing RGB chord, preserving source alpha. Require an
 // observable directional trace of the candidate in the primary sample.
 const delta=new Map<number,Float64Array>(),den=sx*sy,substitutions=new Map<string,V2Rgb>();
 for(const p of geom.indices){
  const c=at(d,p),key=hex(c);let alternative=substitutions.get(key);
  if(!alternative){
   if(substitutions.size>=4096)return {budgetExceeded:true as const};
   alternative=bestBaselineMix(c,palette).rgb;substitutions.set(key,alternative);
  }
  const op=d[4*p+3]/255,x=p%hw,y=Math.floor(p/hw);
  const lx0=Math.floor(x/sx),lx1=Math.min(w,Math.ceil((x+1)/sx)),ly0=Math.floor(y/sy),ly1=Math.min(h,Math.ceil((y+1)/sy));
  for(let yy=ly0;yy<ly1;yy++)for(let xx=lx0;xx<lx1;xx++){
   const dx=Math.min(x+1,(xx+1)*sx)-Math.max(x,xx*sx),dy=Math.min(y+1,(yy+1)*sy)-Math.max(y,yy*sy);
   if(dx<=0||dy<=0||xx<0||yy<0)continue;
   const t=yy*w+xx,v=delta.get(t)??new Float64Array(3),weight=dx*dy*op/den;
   for(let k=0;k<3;k++)v[k]+=(c[k]-alternative[k])*weight;delta.set(t,v);
  }
 }
 let signal=0,gain=0,dot=0,norm=0,cells=0,positive=0;
 for(const [p,v] of delta){
  const i=4*p,a=primary[i+3]/255,s=Math.abs(v[0])+Math.abs(v[1])+Math.abs(v[2]);if(s<2)continue;
  let er=0,ec=0,dd=0,nn=0;
  for(let k=0;k<3;k++){const target=primary[i+k]*a,full=rgba[i+k],without=full-v[k];
   er+=Math.abs(target-full);ec+=Math.abs(target-without);dd+=v[k]*(target-without);nn+=v[k]*v[k];}
  cells++;signal+=s;gain+=ec-er;dot+=dd;norm+=nn;if(ec>er)positive++;
 }
 // Observability, not area: a tiny mark may produce few cells with strong
 // chromatic signal. If sampling completely lost it, the primary cannot
 // corroborate the addition.
 const improvement=signal?gain/signal:0,retained=norm?dot/norm:0;
 if(!cells||signal<10||positive/cells<.60||improvement<.30||retained<.40||retained>1.8)return;
 return {budgetExceeded:false as const,projectedSignal:signal,projectedCells:cells,projectionResidualImprovement:improvement,projectionSignalRetained:retained};
}
function dependentOnLocalStronger(sample:V4ComparisonSample,weak:{result:V4HighResSupplement;geometry:Geometry},strong:{result:V4HighResSupplement;geometry:Geometry}):boolean{
 const w=sample.width,h=sample.height,d=sample.data,a=weak.result.rgb,b=strong.result.rgb;
 if(strong.result.independentPixels<weak.result.independentPixels*1.25||weak.geometry.indices.length>50000)return false;
 const neutral:V2Rgb[]=[[0,0,0],[255,255,255]];
 const endpoint=neutral.find(c=>dist(a,segment(a,b,c))<=14);
 if(!endpoint||dist(a,b)<18)return false;
 const seeds=new Uint8Array(w*h);for(const q of strong.geometry.indices)seeds[q]=1;
 // Count weak support with an actual strong-color anchor within a local
 // neighborhood, and require coherent intervening RGB along the same shade
 // trajectory. Nearby distinct opaque plateaus not linked by a trajectory
 // are not collapsed. This grouping only deduplicates supplemental variants.
 let witnesses=0;
 for(const p of weak.geometry.indices){
  const x=p%w,y=Math.floor(p/w),raw=at(d,p);let found=false;
  for(let dy=-5;dy<=5&&!found;dy++)for(let dx=-5;dx<=5&&!found;dx++){
   const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h||dx*dx+dy*dy>25)continue;
   const q=yy*w+xx;if(!seeds[q])continue;
   const c=at(d,q);if(dist(raw,segment(raw,c,endpoint))>18)continue;
   const k=Math.max(Math.abs(dx),Math.abs(dy));let ok=true;
   for(let j=1;j<k;j++){
    const tx=Math.round(x+j*dx/k),ty=Math.round(y+j*dy/k),z=ty*w+tx;
    if(d[4*z+3]<232){ok=false;break;}
    const v=at(d,z);if(dist(v,segment(v,c,endpoint))>20){ok=false;break;}
   }
   if(ok)found=true;
  }
  if(found)witnesses++;
 }
 return witnesses>0&&witnesses/weak.geometry.indices.length>=.65;
}
export function discoverV4HighResSupplements(data:Pixels,w:number,h:number,comparisonSamples:readonly V4ComparisonSample[],
 baselineSourcePalette:readonly V2Rgb[],options:V4HighResOptions={}):V4HighResReport{
 const result:V4HighResReport={supplements:[],sampleChecks:[],budgetExceeded:false};
 if(!rgbaOK(data,w,h)||!baselineSourcePalette.length||baselineSourcePalette.length>MAX_PALETTE||!baselineSourcePalette.every(colorOK)){
  result.budgetExceeded=true;return result;
 }
 const maxSamples=clampInt(options.maxComparisonSamples,MAX_SAMPLES,0,MAX_SAMPLES);
 const maxSeeds=clampInt(options.maxSeedTrials,24,1,MAX_SEEDS);
 const maxAdds=clampInt(options.maxSupplementCandidates,4,0,8);
 if(!maxSamples||!maxAdds)return result;
 const samples=comparisonSamples.filter(s=>rgbaOK(s.data,s.width,s.height)).slice().sort((a,b)=>b.width*b.height-a.width*a.height);
 // It is a *higher-resolution rescue*, not a second attempt to count
 // shades already spatially evidenced on the primary. A primary regional
 // candidate near the high-res representative is left to ordinary V4
 // hypothesis selection even when the baseline omitted it.
 if(!samples.some(s=>s.width>=w&&s.height>=h&&Math.max(s.width,s.height)>=1.25*Math.max(w,h))) {
  if(samples.length)result.sampleChecks.push(checkV4HighResRegistration(data,w,h,samples[0]));
  return result;
 }
 const primaryRegions=extractV2Regions(data,w,h);
 const primaryObserved=primaryRegions.candidates.filter(c=>c.corePixels>=3&&c.largestComponent>=5||c.protected&&c.largestComponent>=5).map(c=>c.rgb);
 for(const sample of samples.slice(0,maxSamples)){
  const {check,projection}=register(data,w,h,sample);result.sampleChecks.push(check);
  if(!projection)continue;
  const regions=extractV2Regions(sample.data,sample.width,sample.height);
  check.regionalOverflow=regions.overflow;
  if(regions.overflow)result.budgetExceeded=true;
  const {seeds,overflow}=discoverSeeds(sample.data,sample.width,sample.height,baselineSourcePalette,regions,maxSeeds);
  if(overflow)result.budgetExceeded=true;
  const supported:{result:V4HighResSupplement;geometry:Geometry}[]=[];
  for(const seed of seeds){
   if(primaryObserved.some(c=>dist(c,seed.rgb)<=18))continue;
   const geom=independentGeometry(sample.data,sample.width,sample.height,seed,baselineSourcePalette);if(!geom)continue;
   const forward=compareProjection(data,w,h,sample,projection,geom,baselineSourcePalette);if(!forward)continue;if(forward.budgetExceeded){result.budgetExceeded=true;continue;}
   const {budgetExceeded:_,...evidence}=forward;
   supported.push({result:{rgb:seed.rgb,sampleName:check.sampleName,sampleSide:check.sampleSide,source:seed.source,nearestBaselineDistance:closest(seed.rgb,baselineSourcePalette),
    opaqueSupportPixels:geom.opaquePixels,independentPixels:geom.indices.length,componentCount:geom.components,largestComponent:geom.largest,largestExtent:geom.extent,...evidence,hypothetical:true},geometry:geom});
  }
  supported.sort((a,b)=>b.result.projectedSignal-a.result.projectedSignal||b.result.projectionResidualImprovement-a.result.projectionResidualImprovement||hex(a.result.rgb).localeCompare(hex(b.result.rgb)));
  const retained:typeof supported=[];
  for(const row of supported){
   if(retained.some(strong=>dependentOnLocalStronger(sample,row,strong)))continue;
   retained.push(row);
   const candidate=row.result;
   if(result.supplements.some(s=>dist(s.rgb,candidate.rgb)<=24))continue;
   if(result.supplements.length>=maxAdds){result.budgetExceeded=true;break;}
   result.supplements.push(candidate);
  }
 }
 if(samples.length>maxSamples)result.budgetExceeded=true;
 return result;
}
