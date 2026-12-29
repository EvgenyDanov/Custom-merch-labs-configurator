/** Offline-only evidence: a constant encoded RGB strip can be a sampling
 * artifact, not a distinct vector fill. Never infer provenance from the
 * raster, and never decide physical ink count/price here. */
import type {V2Rgb} from './screenV2Regions';
import type {V4ComparisonSample} from './screenV4Candidates';
import {checkV4HighResRegistration,type V4HighResRegistration} from './screenV4HighRes';

type Pixels=Uint8Array|Uint8ClampedArray;
const MAX_PIXELS=1_048_576, MAX_COLORS=32;
const AXES=[[1,0],[0,1],[1,1],[1,-1]] as const;
const dist2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const md=(a:V2Rgb,b:V2Rgb)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
const rgb=(d:Pixels,p:number):V2Rgb=>[d[p*4],d[p*4+1],d[p*4+2]];
const linear=(v:number)=>v<=10.31475?v/3294.6:((v/255+.055)/1.055)**2.4;
const encoded=(v:number)=>255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055);
const valid=(s:V4ComparisonSample)=>Number.isInteger(s.width)&&Number.isInteger(s.height)&&s.width>0&&s.height>0&&s.width*s.height<=MAX_PIXELS&&
  (s.data instanceof Uint8Array||s.data instanceof Uint8ClampedArray)&&s.data.length===4*s.width*s.height;
const same=(a:V2Rgb,b:V2Rgb)=>md(a,b)===0;

export interface V4EdgeLineOptions {
 /** Independently evidenced retained fill identities, not arbitrary
  * substrate or inferred endpoints. A local opaque core is required too. */
 retainedColors:readonly V2Rgb[];
 /** Caller must supply a genuine higher-resolution render of the same
  * original artwork, not an upsample. Registration is numerical only. */
 higher:V4ComparisonSample;
 maxWitnesses?:number;
}
export interface V4EdgeLineEvidence {
 rgb:V2Rgb;supportPixels:number;nativeSupportPixels:number;coarseCores:number;nativeCores:number;
 opaqueFailures:number;opposingPixels:number;chordPixels:number;continuationPixels:number;
 nativeLocalPixels:number;nativeMixedPixels:number;maxCoarseKernelWidth:number;
 /** Fine footprint must consist strictly of observed retained endpoints,
  * not even one persistent intermediate mode. Width 0 at native. */
 nativeCleanPixels:number;nativeOpposingPixels:number;nativeNarrowPixels:number;maxNativeRibbonWidth:number|null;
 endpointPairs:{colors:[V2Rgb,V2Rgb];pixels:number}[];
 maxProjectionError:number|null;completeDigitalEdgeEvidence:boolean;
 reason:'complete'|'retained-fill'|'unobserved'|'registration'|'core-or-partial'|'native-persistence'|'incomplete-witness'|'budget';
}
export interface V4EdgeLineReport {
 registration:V4HighResRegistration|null;evidence:V4EdgeLineEvidence[];
 hypotheses:{removed:V2Rgb;retained:V2Rgb[];samplingHypothesisOnly:true}[];
 budgetExceeded:boolean;diagnosticOnly:true;automaticPriceAllowed:false;
}
function nearestMap(s:V4ComparisonSample,palette:readonly V2Rgb[]){
 const a=new Int16Array(s.width*s.height).fill(-1),core=new Uint8Array(a.length),counts=new Uint32Array(palette.length),cores=new Uint32Array(palette.length);
 for(let p=0;p<a.length;p++){if(!s.data[4*p+3])continue;const c=rgb(s.data,p);let best=145;
  for(let i=0;i<palette.length;i++){const d=dist2(c,palette[i]);if(d<best){best=d;a[p]=i;}}
  if(a[p]>=0)counts[a[p]]++;
 }
 for(let y=1;y<s.height-1;y++)for(let x=1;x<s.width-1;x++){const p=y*s.width+x,id=a[p];if(id<0)continue;
  const c=rgb(s.data,p),alpha=s.data[p*4+3];let ok=true;
  for(let dy=-1;dy<=1&&ok;dy++)for(let dx=-1;dx<=1;dx++){const q=p+dy*s.width+dx;
   if(a[q]!==id||md(rgb(s.data,q),c)>2||Math.abs(s.data[4*q+3]-alpha)>2){ok=false;break;}}
  if(ok){core[p]=1;cores[id]++;}
 }
 return {a,core,counts,cores};
}
function chordError(c:V2Rgb,a:V2Rgb,b:V2Rgb){
 const apply=(convert:(v:number)=>number,undo:(v:number)=>number)=>{
  const aa=a.map(convert),bb=b.map(convert),cc=c.map(convert),v=bb.map((x,i)=>x-aa[i]),den=v.reduce((acc,x)=>acc+x*x,0);
  if(!den)return Infinity;
  const t=v.reduce((acc,x,i)=>acc+x*(cc[i]-aa[i]),0)/den;
  if(t<=0||t>=1)return Infinity;
  return Math.max(...aa.map((x,i)=>Math.abs(undo(x+t*v[i])-c[i])));
 };
 return Math.min(apply(v=>v,v=>v),apply(linear,encoded));
}
interface Witness {a:number;b:number;axis:number;width:number;err:number}
export function diagnoseV4EdgeLine(primary:V4ComparisonSample,palette:readonly V2Rgb[],options:V4EdgeLineOptions):V4EdgeLineReport{
 const out:V4EdgeLineReport={registration:null,evidence:[],hypotheses:[],budgetExceeded:false,diagnosticOnly:true,automaticPriceAllowed:false};
 if(!valid(primary)||!valid(options.higher)||palette.length<3||palette.length>MAX_COLORS||palette.some((c,i)=>!Array.isArray(c)||c.length!==3||c.some(v=>!Number.isFinite(v)||v<0||v>255)||palette.slice(0,i).some(d=>same(c,d))))return out;
 const high=options.higher,w=primary.width,h=primary.height,sx=high.width/w,sy=high.height/h;
 out.registration=checkV4HighResRegistration(primary.data,w,h,high);
 const eligible=out.registration.accepted&&Math.max(sx,sy)>=2&&high.width>=2*w-1&&high.height>=2*h-1;
 const allowed=new Set(palette.map((c,i)=>options.retainedColors.some(d=>same(c,d))?i:-1).filter(i=>i>=0));
 const cm=nearestMap(primary,palette),hm=nearestMap(high,palette),witnessesLimit=Math.max(1,Math.min(500_000,Math.floor(Number.isFinite(options.maxWitnesses)?options.maxWitnesses!:150_000)));
 let checked=0;
 const index=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?y*w+x:-1;
 for(let id=0;id<palette.length;id++){
  const ev:V4EdgeLineEvidence={rgb:palette[id],supportPixels:cm.counts[id],nativeSupportPixels:hm.counts[id],coarseCores:cm.cores[id],nativeCores:hm.cores[id],opaqueFailures:0,opposingPixels:0,chordPixels:0,continuationPixels:0,nativeLocalPixels:0,nativeMixedPixels:0,maxCoarseKernelWidth:0,nativeCleanPixels:0,nativeOpposingPixels:0,nativeNarrowPixels:0,maxNativeRibbonWidth:null,endpointPairs:[],maxProjectionError:null,completeDigitalEdgeEvidence:false,reason:'incomplete-witness'};
  out.evidence.push(ev);
  if(allowed.has(id)){ev.reason='retained-fill';continue;}
  if(!ev.supportPixels){ev.reason='unobserved';continue;}
  if(!eligible){ev.reason='registration';continue;}
  if(ev.coarseCores||ev.nativeCores){ev.reason='core-or-partial';continue;}
  // All near-mode pixels, not just the exact center of a histogram bin.
  // Never dismiss a lower-weight translucent or isolated pixel.
  const map=new Map<number,Witness>();
  const pairs=new Map<string,{colors:[V2Rgb,V2Rgb];pixels:number}>();
  for(let p=0;p<cm.a.length;p++)if(cm.a[p]===id){
   if(++checked>witnessesLimit){out.budgetExceeded=true;break;}
   if(primary.data[4*p+3]!==255){ev.opaqueFailures++;continue;}
   const x=p%w,y=Math.floor(p/w),c=rgb(primary.data,p);
   let opposed=false,best:Witness|undefined;
   for(let ax=0;ax<AXES.length;ax++){
    const [dx,dy]=AXES[ax];
    const search=(sign:number)=>{for(let k=1;k<=4;k++){
      const q=index(x+sign*k*dx,y+sign*k*dy);if(q<0||primary.data[q*4+3]!==255)return;
      const j=cm.a[q];if(allowed.has(j)){
       // Require actual plateau in the endpoint neighbourhood, not just
       // a similarly colored pixel from a third antialiased edge.
       let supported=false;
       for(let ddy=-1;ddy<=1;ddy++)for(let ddx=-1;ddx<=1;ddx++){const t=index((q%w)+ddx,Math.floor(q/w)+ddy);
        if(t>=0&&cm.a[t]===j&&cm.core[t]&&primary.data[t*4+3]===255)supported=true;}
       return supported?{j,k,raw:rgb(primary.data,q)}:undefined;
      }
     }return undefined;};
    const a=search(-1),b=search(1);if(!a||!b||a.j===b.j||dist2(a.raw,b.raw)<30**2)continue;
    opposed=true;const width=a.k+b.k-1;if(width>2)continue;
    const err=chordError(c,a.raw,b.raw);
    if(err>4)continue;
    if(!best||width<best.width||width===best.width&&err<best.err)best={a:a.j,b:b.j,axis:ax,width,err};
   }
   if(opposed)ev.opposingPixels++;if(best){ev.chordPixels++;map.set(p,best);ev.maxCoarseKernelWidth=Math.max(ev.maxCoarseKernelWidth,best.width);}
  }
  if(out.budgetExceeded){ev.reason='budget';continue;}
  for(const [p,v] of map){
   const x=p%w,y=Math.floor(p/w),[dx,dy]=AXES[v.axis];let tangent=false;
   for(let sign=-1;sign<=1;sign+=2){
    // A diagonal staircase can shift its boundary normal ±1 texel.
    for(let shift=-1;shift<=1;shift++){const q=index(x-sign*dy+shift*dx,y+sign*dx+shift*dy),u=map.get(q);
     if(u&&((u.a===v.a&&u.b===v.b)||(u.a===v.b&&u.b===v.a)))tangent=true;}
   }
   if(!tangent)continue;ev.continuationPixels++;
   const key=[v.a,v.b].sort((a,b)=>a-b).join(':');
   if(!pairs.has(key))pairs.set(key,{colors:[palette[v.a],palette[v.b]],pixels:0});
   pairs.get(key)!.pixels++;
   // Exact footprint area. Every high-res pixel is fully opaque and
   // directly agrees with one of two observed fill endpoints. No
   // missing support may masquerade as proof of supersampling.
   const x0=x*sx,x1=(x+1)*sx,y0=y*sy,y1=(y+1)*sy;
   let all=true,seenA=false,seenB=false,weight=0;const sum=[0,0,0],linearSum=[0,0,0];
   for(let yy=Math.floor(y0);yy<Math.min(high.height,Math.ceil(y1));yy++)for(let xx=Math.floor(x0);xx<Math.min(high.width,Math.ceil(x1));xx++){
    const wt=(Math.min(x1,xx+1)-Math.max(x0,xx))*(Math.min(y1,yy+1)-Math.max(y0,yy));if(wt<=1e-8)continue;
    const q=yy*high.width+xx,j=hm.a[q],raw=rgb(high.data,q);
    if(high.data[q*4+3]!==255||(j!==v.a&&j!==v.b)||md(raw,palette[j])>4){all=false;continue;}
    seenA ||= j===v.a;seenB ||= j===v.b;weight+=wt;
    for(let k=0;k<3;k++){sum[k]+=wt*raw[k];linearSum[k]+=wt*linear(raw[k]);}
   }
   if(!all||!weight)continue;ev.nativeCleanPixels++;
   if(!seenA||!seenB)continue;ev.nativeMixedPixels++;
   const c=rgb(primary.data,p),er=Math.min(Math.max(...sum.map((n,k)=>Math.abs(n/weight-c[k]))),Math.max(...linearSum.map((n,k)=>Math.abs(encoded(n/weight)-c[k]))));
   ev.maxProjectionError=Math.max(ev.maxProjectionError??0,er);
   if(er<=3)ev.nativeLocalPixels++;
  }
  ev.endpointPairs=[...pairs.values()];
  if(ev.nativeSupportPixels){
   // Quantify a bounded native ribbon independently. A one-texel
   // persistent same-chord strip is still ambiguous, not proof.
   for(let p=0;p<hm.a.length;p++)if(hm.a[p]===id){
    if(++checked>witnessesLimit){out.budgetExceeded=true;break;}
    if(high.data[p*4+3]!==255)continue;
    const x=p%high.width,y=Math.floor(p/high.width);let width=Infinity;
    for(const [dx,dy] of AXES){
     const end=(sign:number)=>{for(let k=1;k<=8;k++){
      const xx=x+sign*k*dx,yy=y+sign*k*dy;if(xx<0||yy<0||xx>=high.width||yy>=high.height)return;
      const q=yy*high.width+xx,j=hm.a[q];if(high.data[4*q+3]!==255)return;
      if(j===id)continue;
      if(allowed.has(j)&&md(rgb(high.data,q),palette[j])<=4)return {j,k,q};
      return;
     }};
     const a=end(-1),b=end(1);
     if(a&&b&&a.j!==b.j&&chordError(rgb(high.data,p),rgb(high.data,a.q),rgb(high.data,b.q))<=4)
      width=Math.min(width,a.k+b.k-1);
    }
    if(!Number.isFinite(width))continue;
    ev.nativeOpposingPixels++;ev.nativeNarrowPixels+=Number(width<=2);
    ev.maxNativeRibbonWidth=Math.max(ev.maxNativeRibbonWidth??0,width);
   }
   ev.reason=out.budgetExceeded?'budget':'native-persistence';continue;
  }
  if(ev.opaqueFailures){ev.reason='core-or-partial';continue;}
  if(ev.nativeCleanPixels===ev.supportPixels)ev.maxNativeRibbonWidth=0;
  ev.completeDigitalEdgeEvidence=ev.nativeLocalPixels===ev.supportPixels&&ev.continuationPixels===ev.supportPixels&&ev.maxNativeRibbonWidth===0;
  if(ev.completeDigitalEdgeEvidence){ev.reason='complete';out.hypotheses.push({removed:palette[id],retained:palette.filter((_,i)=>i!==id),samplingHypothesisOnly:true});}
 }
 // No partial result may be mistaken for an exhaustive witness audit.
 if(out.budgetExceeded){out.hypotheses=[];for(const e of out.evidence)if(e.completeDigitalEdgeEvidence){e.completeDigitalEdgeEvidence=false;e.reason='budget';}}
 return out;
}
