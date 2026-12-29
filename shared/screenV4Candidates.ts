import {screenRgbToLabD50} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';
import {proposeV3Density,type V3DensityHypothesis} from './screenV3Density';
import type {V2Rgb,V2Candidate,V2Regions} from './screenV2Regions';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4ComparisonSample {data:Pixels;width:number;height:number;name?:string}
export interface V4CandidateOptions {
  /** Optional independent source reference list, e.g. legacy source inks.
   * Never include a virtual substrate or non-visible white underbase here. */
  sourcePalette?:readonly V2Rgb[];
  /** Same artwork, aligned crop; preferably a higher-resolution source
   * sample. These are sensitivity checks, not independent artworks. */
  comparisonSamples?:readonly V4ComparisonSample[];
  /** Internal work bounds, unrelated to the number of screens on a press. */
  maxWitnesses?:number;
}
export interface V4ArtifactScaleEvidence {
  name:string;side:number;supportPixels:number;edgeBandPixels:number;nonEdgePixels:number;
  supportComponents:number;largestSupportComponent:number;
  componentSizeBands:readonly [number,number,number,number]; // 1, 2–4, 5–16, >16 px
  nonEdgeComponents:number;largestNonEdgeComponent:number;largestNonEdgeBox:readonly [number,number];
  nonEdgeAlphaWeight:number;maxNonEdgeAlpha:number;
  partialPlateaus:number;partialLines:number;detachedMarks:number;
  independentPartialPlateaus:number;independentPartialLines:number;independentDetachedMarks:number;
}
export interface V4ArtifactEvidence {
  /** Diagnostic only: a thin alpha edge band may still be a deliberately
   * authored outline. Do not equate absence of other geometry with proof. */
  edgeBandFraction:number;largestNonEdgeComponent:number;coherentPartial:boolean;
  highestScale:number;lowerScaleOnlyPartial:boolean;
  scales:V4ArtifactScaleEvidence[];localEndpointPixels?:number;displayFitPixels?:number;
}
export interface V4ScaleEvidence {
  name:string;side:number;visibleWeight:number;supportPixels:number;opaquePixels:number;supportWeight:number;
  exactCore:number;exactLine:number;exactOpaqueCore:number;exactOpaqueLine:number;isolatedMarks:number;compactCores:number;largestOpaqueComponent:number;
  opaqueInteriorPixels:number;largestInteriorComponent:number;largestDetachedComponent:number;
  independent:boolean;artifact:V4ArtifactScaleEvidence;
}
export interface V4DependencyEvidence {
  rgb:V2Rgb;
  /** Complete means every near-source support pixel in every analysed
   * sample had a positive local witness. A missing or budget-limited
   * observation is NEVER a proof of dependency. This is a DIGITAL witness,
   * not a physical print or an automatic quote decision. */
  completeDependency:boolean;
  reason:'local-edge-dependency'|'alpha-edge-display-fit'|'partially-witnessed-edge'|'scale-dependent-edge-modes'|'no-independent-support'|'unobserved'|'v3-alpha-density';
  /** This trial is explicitly speculative; a lower-resolution exact
   * translucent witness exists which lacks native corroboration. */
  lowerScaleIndependentConflict?:boolean;
  supportPixels:number;checkedPixels:number;witnessedPixels:number;
  endpoints:V2Rgb[];
  alphaEdge?:V4AlphaEdgeEvidence;
  /** Primary-proxy pixel indices with near-source support. Non-enumerable
   * diagnostic data; JSON report serialization must not copy source pixels. */
  supportIndices?:Uint32Array;
}
export interface V4AlphaEdgeEvidence {
  complete:boolean;thresholdDeltaE:number;supportPixels:number;checkedPixels:number;
  edgeBandPixels:number;localEndpointPixels:number;fittedPixels:number;
  maxWhiteDeltaE:number|null;maxBlackDeltaE:number|null;
  scales:{name:string;supportPixels:number;checkedPixels:number;edgeBandPixels:number;localEndpointPixels:number;fittedPixels:number}[];
}
export interface V4CandidateEvidence {
  rgb:V2Rgb;source:'supplied'|'regions';scales:V4ScaleEvidence[];
  exactIndependent:boolean;independent:boolean;stableScales:number;nearestColorDistance:number;
  dependency?:V4DependencyEvidence;artifactEvidence:V4ArtifactEvidence;
}
export interface V4CandidateHypothesis {
  method:'source-baseline'|'regional-baseline'|'multiscale-support'|'local-dependency'|'v3-density';
  source:'supplied'|'regions';regions:V2Regions;proposed:V2Rgb[];removed:V2Rgb[];
  /** Indices refer to the displayed baseline's candidate order, or -1
   * for an eliminated candidate. v3-density preserves native V2 indices. */
  sourceToCandidate:Int16Array;
  removals:V4DependencyEvidence[];
  density?:V3DensityHypothesis;
}
export interface V4CandidateReport {
  hypotheses:V4CandidateHypothesis[];evidence:V4CandidateEvidence[];budgetExceeded:boolean;checkedWitnesses:number;
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,MAX_SAMPLES=4,DEFAULT_WITNESSES=100_000;
const DIRS=[[1,0],[0,1],[1,1],[1,-1],[-1,0],[0,-1],[-1,-1],[-1,1]] as const;
const sameRgb=(a:V2Rgb,b:V2Rgb)=>a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2];
const d2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const dist=(a:V2Rgb,b:V2Rgb)=>Math.sqrt(d2(a,b));
const maxDiff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const at=(d:Pixels,p:number):V2Rgb=>[d[p*4],d[p*4+1],d[p*4+2]];
const validColor=(c:V2Rgb)=>Array.isArray(c)&&c.length===3&&c.every(n=>Number.isFinite(n)&&n>=0&&n<=255);
const validImage=(data:Pixels,w:number,h:number)=>Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w*h<=MAX_PIXELS&&
  (data instanceof Uint8Array||data instanceof Uint8ClampedArray)&&data.length===w*h*4;
const unique=(p:readonly V2Rgb[])=>p.filter((c,i)=>!p.slice(0,i).some(d=>sameRgb(c,d)));
const nearNeutralEndpoint=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&Math.max(...c)-Math.min(...c)<=7;
function toRgb(c:V2Rgb):V2Rgb{return [Math.round(c[0]),Math.round(c[1]),Math.round(c[2])];}

/** Alpha-weighted reduction keeps hidden RGB irrelevant. Box areas are
 * sampled exactly; no arbitrary crop or interpolation into transparent
 * regions. This sensitivity check can only propose, never erase evidence. */
function halfSample(data:Pixels,w:number,h:number,shift=0):V4ComparisonSample {
  const width=Math.max(1,Math.floor(w/2)),height=Math.max(1,Math.floor(h/2)),out=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const x0=Math.min(w-1,Math.floor(x*w/width)+shift),x1=Math.min(w,Math.max(x0+1,Math.floor((x+1)*w/width)+shift)),
      y0=Math.min(h-1,Math.floor(y*h/height)+shift),y1=Math.min(h,Math.max(y0+1,Math.floor((y+1)*h/height)+shift));
    let a=0,r=0,g=0,b=0;
    for(let yy=y0;yy<y1;yy++)for(let xx=x0;xx<x1;xx++){
      const p=4*(yy*w+xx),alpha=data[p+3];a+=alpha;r+=alpha*data[p];g+=alpha*data[p+1];b+=alpha*data[p+2];
    }
    const q=4*(y*width+x);if(a){out[q]=r/a;out[q+1]=g/a;out[q+2]=b/a;out[q+3]=a/((x1-x0)*(y1-y0));}
  }
  return {data:out,width,height,name:shift?'half-area-shifted':'half-area'};
}
interface SupportMap {sample:V4ComparisonSample;labels:Int16Array;stats:V4ScaleEvidence[]}
function supportMap(sample:V4ComparisonSample,palette:readonly V2Rgb[],novelty:readonly number[]):SupportMap {
  const {data,width:w,height:h}=sample,n=w*h,k=palette.length;
  const labels=new Int16Array(n).fill(-1),stats:V4ScaleEvidence[]=palette.map(()=>({
    name:sample.name??'alternate',side:Math.max(w,h),visibleWeight:0,supportPixels:0,opaquePixels:0,supportWeight:0,
    exactCore:0,exactLine:0,exactOpaqueCore:0,exactOpaqueLine:0,isolatedMarks:0,compactCores:0,largestOpaqueComponent:0,
    opaqueInteriorPixels:0,largestInteriorComponent:0,largestDetachedComponent:0,independent:false,
    artifact:{name:sample.name??'alternate',side:Math.max(w,h),supportPixels:0,edgeBandPixels:0,nonEdgePixels:0,
      supportComponents:0,largestSupportComponent:0,componentSizeBands:[0,0,0,0],nonEdgeComponents:0,largestNonEdgeComponent:0,largestNonEdgeBox:[0,0],
      nonEdgeAlphaWeight:0,maxNonEdgeAlpha:0,partialPlateaus:0,partialLines:0,detachedMarks:0,
      independentPartialPlateaus:0,independentPartialLines:0,independentDetachedMarks:0},
  }));
  let visible=0;
  // Bounded raw assignment. A distant colour is unresolved, never forced
  // onto a supplied reference merely because it was in the old palette.
  for(let p=0;p<n;p++){
    const i=p*4,a=data[i+3];visible+=a/255;if(!a)continue;
    const r=data[i],g=data[i+1],b=data[i+2];let best=-1,bestD=24*24+.01;
    for(let j=0;j<k;j++){
      const c=palette[j],d=(r-c[0])**2+(g-c[1])**2+(b-c[2])**2;
      if(d<bestD){bestD=d;best=j;}
    }
    if(best<0)continue;labels[p]=best;const s=stats[best];s.supportPixels++;s.opaquePixels+=Number(a>=232);s.supportWeight+=a/255;
  }
  for(const s of stats)s.visibleWeight=visible;
  const get=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?y*w+x:-1;
  const interior=new Uint8Array(n),detached=new Uint8Array(n),edgeBandMask=new Uint8Array(n);
  const sameRaw=(p:number,q:number)=>q>=0&&labels[q]===labels[p]&&data[q*4+3]>0&&
    data[q*4]===data[p*4]&&data[q*4+1]===data[p*4+1]&&data[q*4+2]===data[p*4+2];
  for(let p=0;p<n;p++){
    const id=labels[p],a=data[p*4+3];if(id<0||!a)continue;
    const x=p%w,y=Math.floor(p/w),raw=at(data,p),s=stats[id];
    let exact=true,compact=true,nearPartial=true,lo=a,hi=a,opaqueInterior=a>=232;
    let closeForeign=false,surroundTransparent=false;
    // Raw plateau AND consistent opacity. Transparent text needn't contain
    // opaque pixels; unchanged straight RGB at uniform partial opacity is
    // equally protected. V3 density has its own independent proof path.
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const q=get(x+dx,y+dy);
      if(!sameRaw(p,q))exact=false;
      if(q<0||data[q*4+3]<232)opaqueInterior=false;
      if(q<0||data[q*4+3]<16)surroundTransparent=true;
      else if(data[q*4+3]>=80&&labels[q]!==id)closeForeign=true;
      if(q<0||labels[q]!==id||!data[q*4+3]){compact=false;nearPartial=false;continue;}
      if(data[q*4+3]<80||maxDiff(raw,at(data,q))>7)compact=false;
      if(maxDiff(raw,at(data,q))>4)nearPartial=false;
      if(data[q*4+3]<lo)lo=data[q*4+3];if(data[q*4+3]>hi)hi=data[q*4+3];
    }
    if(opaqueInterior){interior[p]=1;s.opaqueInteriorPixels++;}
    if(a>=232&&surroundTransparent&&!closeForeign){
      // A detached line or speck on alpha may have no opaque interior.
      // Check a slightly wider neighborhood to avoid protecting a halo
      // immediately adjacent to the differently coloured opaque silhouette.
      let isolated=true;for(let dy=-2;dy<=2&&isolated;dy++)for(let dx=-2;dx<=2;dx++){const q=get(x+dx,y+dy);if(q>=0&&data[q*4+3]>=80&&labels[q]!==id){isolated=false;break;}}
      if(isolated)detached[p]=1;
    }
    if(exact&&hi-lo<=16){s.exactCore++;if(lo>=232)s.exactOpaqueCore++;}
    if(compact&&hi-lo<=22&&a>=80)s.compactCores++;
    const partialPlateau=nearPartial&&lo<232&&(hi-lo<=32||exact);if(partialPlateau)s.artifact.partialPlateaus++;
    let partialLine=false,exactPartialLine=false;
    // Straight-RGB low-opacity line, even when the opacity itself varies.
    // Require a coherent run; raw density-darkened samples do not produce
    // this witness. The already separate V3 covariance route remains valid.
    if(a<232)for(const [dx,dy] of DIRS.slice(0,4)){
      let ok=true,exactRun=true,minA=a,maxA=a;
      for(const t of [-2,-1,1,2]){const q=get(x+t*dx,y+t*dy);if(q<0||labels[q]!==id||!data[4*q+3]||maxDiff(raw,at(data,q))>4){ok=false;break;}
        exactRun&&=sameRaw(p,q);minA=Math.min(minA,data[4*q+3]);maxA=Math.max(maxA,data[4*q+3]);}
      if(ok&&(exactRun||maxA-minA<=24)){s.artifact.partialLines++;partialLine=true;exactPartialLine=exactRun;break;}
    }
    if(!exact)for(const [dx,dy] of DIRS.slice(0,4)){
      let ok=true;for(const t of [-2,-1,1,2]){const q=get(x+t*dx,y+t*dy);if(!sameRaw(p,q)||Math.abs(data[q*4+3]-a)>16){ok=false;break;}}
      if(ok){s.exactLine++;if(a>=248)s.exactOpaqueLine++;break;}
    }
    // A one-pixel authored mark is protected when surrounded by a truly
    // uniform, much different field (or isolated in transparency), not
    // merely another colour on a complicated anti-aliased boundary.
    // Compute band and detached provenance separately from the geometry
    // classification, including all nonzero alpha samples. Border pixels
    // are not automatically matte: an actual transparency transition is
    // necessary, and a tiny isolated mark receives its own veto.
    let edgeLo=255,edgeHi=0,isolated=true;
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      const q=get(x+dx,y+dy),qa=q<0?0:data[4*q+3];edgeLo=Math.min(edgeLo,qa);edgeHi=Math.max(edgeHi,qa);
      if(qa&&labels[q]!==id)isolated=false;
    }
    const band=edgeHi-edgeLo>=100&&edgeLo<=48&&edgeHi>=144;
    s.artifact.supportPixels++;if(band){edgeBandMask[p]=1;s.artifact.edgeBandPixels++;}else{s.artifact.nonEdgePixels++;s.artifact.nonEdgeAlphaWeight+=a/255;s.artifact.maxNonEdgeAlpha=Math.max(s.artifact.maxNonEdgeAlpha,a);}
    if(partialPlateau&&(!band||exact))s.artifact.independentPartialPlateaus++;
    if(partialLine&&(!band||exactPartialLine))s.artifact.independentPartialLines++;
    if(isolated&&edgeLo===0&&(novelty[id]>=32||sameRgb(raw,palette[id]))){
      s.artifact.detachedMarks++;
      // A detached source mark must be detached from all other visible
      // colours by more than a resampling fringe. The small-band count
      // remains diagnostic even when a wider neighborhood reveals an edge.
      let separated=true;const farRadius=Math.min(7,Math.max(4,Math.ceil(Math.max(w,h)/256)+3));
      for(let dy=-farRadius;dy<=farRadius&&separated;dy++)for(let dx=-farRadius;dx<=farRadius;dx++){
        const q=get(x+dx,y+dy);if(q>=0&&data[4*q+3]&&labels[q]!==id){separated=false;break;}}
      if(separated)s.artifact.independentDetachedMarks++;
    }
    if(a>=240&&novelty[id]>=32&&!s.isolatedMarks&&!s.exactCore&&!s.exactLine&&s.compactCores<3){
      let transparent=0,foreign=0,bg:V2Rgb|undefined,ok=true;
      for(let dy=-2;dy<=2&&ok;dy++)for(let dx=-2;dx<=2;dx++){
        if(!dx&&!dy)continue;const q=get(x+dx,y+dy);
        if(q<0||data[q*4+3]<16){transparent++;continue;}
        if(labels[q]===id&&dist(raw,at(data,q))<=10)continue;
        if(data[q*4+3]<232||dist(raw,at(data,q))<36){ok=false;break;}
        const c=at(data,q);if(bg&&maxDiff(bg,c)>8){ok=false;break;}bg=c;foreign++;
      }
      if(ok&&(transparent>=15&&!foreign||foreign>=15&&!transparent))s.isolatedMarks++;
    }
  }
  // Opaque connected runs are a distinct witness for non-flat or compressed
  // thin lines. We intentionally count shape, not percentage of artwork;
  // an exact accent need not survive the lower-resolution area sample.
  const visited=new Uint8Array(n),queue=new Int32Array(n);
  for(let p=0;p<n;p++){
    if(visited[p]||labels[p]<0||data[p*4+3]<232)continue;
    const id=labels[p];let head=0,tail=0;visited[p]=1;queue[tail++]=p;
    while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);
      for(const [dx,dy] of DIRS){const t=get(x+dx,y+dy);if(t>=0&&!visited[t]&&labels[t]===id&&data[t*4+3]>=232){visited[t]=1;queue[tail++]=t;}}
    }
    stats[id].largestOpaqueComponent=Math.max(stats[id].largestOpaqueComponent,tail);
  }
  for(const [mask,field] of [[interior,'largestInteriorComponent'],[detached,'largestDetachedComponent']] as const){
    visited.fill(0);
    for(let p=0;p<n;p++){if(visited[p]||!mask[p]||labels[p]<0)continue;const id=labels[p];let head=0,tail=0;visited[p]=1;queue[tail++]=p;
      while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);for(const [dx,dy] of DIRS){const t=get(x+dx,y+dy);if(t>=0&&!visited[t]&&mask[t]&&labels[t]===id){visited[t]=1;queue[tail++]=t;}}}
      stats[id][field]=Math.max(stats[id][field],tail);
    }
  }
  for(const nonEdge of [false,true]){
    visited.fill(0);
    for(let p=0;p<n;p++){
      if(visited[p]||labels[p]<0||nonEdge&&edgeBandMask[p])continue;
      const id=labels[p],s=stats[id].artifact;let head=0,tail=0,x0=w,x1=-1,y0=h,y1=-1;visited[p]=1;queue[tail++]=p;
      while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
        for(const [dx,dy] of DIRS){const t=get(x+dx,y+dy);if(t>=0&&!visited[t]&&labels[t]===id&&(!nonEdge||!edgeBandMask[t])){visited[t]=1;queue[tail++]=t;}}
      }
      if(nonEdge){s.nonEdgeComponents++;if(tail>s.largestNonEdgeComponent){s.largestNonEdgeComponent=tail;s.largestNonEdgeBox=[x1-x0+1,y1-y0+1];}}
      else{s.supportComponents++;s.largestSupportComponent=Math.max(s.largestSupportComponent,tail);const buckets=s.componentSizeBands as [number,number,number,number];buckets[tail===1?0:tail<=4?1:tail<=16?2:3]++;}
    }
  }
  for(let j=0;j<k;j++){
    const s=stats[j];s.independent=!!(s.exactCore||s.exactLine||s.isolatedMarks||s.compactCores>=3||s.artifact.independentPartialPlateaus||s.artifact.independentPartialLines||s.artifact.independentDetachedMarks||
      novelty[j]>=34&&Math.max(s.largestInteriorComponent,s.largestDetachedComponent)>=6);
  }
  return {sample,labels,stats};
}
interface Projection {t:number;error:number}
function project(p:V2Rgb,a:V2Rgb,b:V2Rgb):Projection {
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],den=dx*dx+dy*dy+dz*dz;
  const t=den?((p[0]-a[0])*dx+(p[1]-a[1])*dy+(p[2]-a[2])*dz)/den:0;
  const v=Math.max(0,Math.min(1,t));return {t,error:dist(p,[a[0]+v*dx,a[1]+v*dy,a[2]+v*dz])};
}
interface Endpoint {id:number;raw:V2Rgb;alpha:number;trail:V2Rgb[]}
/** Local witness for a sample. Track actual rays/opacity, never a global
 * palette hull alone. The RGB neutral endpoints below model digital halo
 * contamination at an alpha silhouette; they are not added print inks. */
function localWitness(map:SupportMap,p:number,id:number,palette:readonly V2Rgb[],eligible:readonly boolean[]):number[]|undefined {
  const {sample:{data,width:w,height:h},labels}=map,x=p%w,y=Math.floor(p/w),alpha=data[p*4+3],raw=at(data,p);
  const radius=Math.min(8,Math.max(3,Math.ceil(Math.max(w,h)/256)*2)),endpoints:(Endpoint|undefined)[]=[];
  let lower=false,transparent=false,upper=false,variable=0;
  for(const [dx,dy] of DIRS){
    const trail:V2Rgb[]=[];let end:Endpoint|undefined;
    for(let t=1;t<=radius;t++){
      const xx=x+dx*t,yy=y+dy*t;if(xx<0||xx>=w||yy<0||yy>=h){transparent=true;lower=true;break;}
      const q=yy*w+xx,a=data[q*4+3];if(a<=alpha-20)lower=true;if(a>=alpha+20)upper=true;
      if(a<16){transparent=true;break;}
      const color=at(data,q);if(dist(raw,color)>3)variable++;
      const j=labels[q];
      if(j>=0&&j!==id&&eligible[j]&&dist(raw,color)>5){end={id:j,raw:color,alpha:a,trail};break;}
      trail.push(color);
    }
    endpoints.push(end);
  }
  // Require actual intermediate source samples rather than a hard step
  // across a real third-colour stripe. Distinct near-constant source lines
  // already receive separate positive geometric evidence above.
  const progressive=(from:V2Rgb,e:Endpoint)=>{
    if(e.trail.length<1)return false;let previous=-.05,intermediate=0;
    for(const c of e.trail){const f=project(c,from,e.raw);if(f.error>8||f.t<previous-.12||f.t>1.12)return false;
      if(f.t>.10&&f.t<.92&&f.t>previous+.08)intermediate++;previous=Math.max(previous,f.t);}
    return intermediate>=1&&previous>.15;
  };
  // Two actual local pigment endpoints on opposing sides, with an
  // observed gradient path. Chords in RGB are an approximation of the
  // digital source process, not measured physical pigment reflectance.
  for(let k=0;k<4;k++){
    const a=endpoints[k],b=endpoints[k+4];if(!a||!b||a.id===b.id||Math.min(a.alpha,b.alpha)<80)continue;
    const fit=project(raw,palette[a.id],palette[b.id]);
    if(fit.error<=12&&fit.t>.015&&fit.t<.985&&(progressive(raw,a)||progressive(raw,b)))return [a.id,b.id];
  }
  for(const e of endpoints){if(!e)continue;
    if(dist(raw,palette[e.id])<=24&&Math.abs(alpha-e.alpha)<=36&&progressive(raw,e))return [e.id];
  }
  // Partial-alpha silhouette: lower/transparent AND higher-opacity local
  // support, varying raw colour, and a plausible color contamination path.
  // A true partially-transparent coloured fill with a stable RGB plateau
  // never qualifies merely for low alpha. A coloured outline distinct from
  // all endpoints similarly remains unresolved.
  if(alpha<232&&alpha>=16&&lower&&upper&&variable>=2){
    for(const e of endpoints){if(!e||e.alpha<alpha+20)continue;
      const parent=palette[e.id];const fit=Math.min(dist(raw,parent),project(raw,parent,[0,0,0]).error,project(raw,parent,[255,255,255]).error);
      // A neutral halo is only plausible at a silhouette with real near-
      // empty pixels; otherwise require an actual nearby pigment blend.
      if(transparent&&fit<=Math.min(32,12+18*(1-alpha/255))&&fit*alpha/255<=8)return [e.id];
      for(const b of endpoints){if(!b||b.id===e.id)continue;const f=project(raw,parent,palette[b.id]);if(f.error<=13&&f.error*alpha/255<=8&&f.t>=0&&f.t<=1)return [e.id,b.id];}
    }
  }
  return undefined;
}

const EDGE_DELTA_E=5;
const mix=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const display=(rgb:V2Rgb,alpha:number,background:number):V2Rgb=>rgb.map(c=>c*alpha+background*(1-alpha)) as unknown as V2Rgb;
interface EdgeFit {band:boolean;local:boolean;fit:boolean;white?:number;black?:number;endpoints:number[]}
/** Second, stricter alpha-edge certificate. A pixel must lie within a
 * two-native-pixel transition band, have local physically retained RGB
 * anchors, and be reconstructable on BOTH black and white preview canvases
 * within a fixed digital perceptual tolerance while preserving exact alpha.
 * No invented white/black endpoint, no global hull, no recoloured opacity. */
function alphaEdgeFit(map:SupportMap,p:number,id:number,palette:readonly V2Rgb[],eligible:readonly boolean[]):EdgeFit {
  const {sample:{data,width:w,height:h},labels}=map,x=p%w,y=Math.floor(p/w),raw=at(data,p),alpha=data[4*p+3]/255;
  let lo=255,hi=0;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
    const xx=x+dx,yy=y+dy,a=xx<0||xx>=w||yy<0||yy>=h?0:data[4*(yy*w+xx)+3];lo=Math.min(lo,a);hi=Math.max(hi,a);
  }
  // Real transition, not merely partial opacity throughout an authored
  // fill. A true translucent detail is not background just because A<255.
  const band=hi-lo>=100&&lo<=48&&hi>=144;
  if(!band)return {band:false,local:false,fit:false,endpoints:[]};
  const actual=new Map<number,{distance:number;raw:V2Rgb}>();
  const radius=Math.min(5,Math.max(3,Math.ceil(Math.max(w,h)/256)));
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
    const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;const q=yy*w+xx,j=labels[q];
    if(j<0||j===id||!eligible[j]||data[4*q+3]<Math.max(80,Math.min(232,alpha*255+16)))continue;
    const color=at(data,q),distance=dist(color,palette[j]);
    if(distance<=12&&(!actual.has(j)||distance<actual.get(j)!.distance))actual.set(j,{distance,raw:color});
  }
  if(!actual.size)return {band:true,local:false,fit:false,endpoints:[]};
  const alternatives:{rgb:V2Rgb;ids:number[]}[]=[];
  const entries=[...actual.entries()];
  for(let i=0;i<entries.length;i++){
    const [j,a]=entries[i];alternatives.push({rgb:palette[j],ids:[j]},{rgb:a.raw,ids:[j]});
    for(let n=0;n<i;n++){
      const [k,b]=entries[n];
      for(const [aa,bb] of [[palette[j],palette[k]],[a.raw,b.raw]] as const){
        const f=project(raw,aa,bb);alternatives.push({rgb:mix(aa,bb,Math.max(0,Math.min(1,f.t))),ids:[j,k]});
      }
    }
  }
  // RGB projection ranking reduces the number of exact ΔE2000 calls, but
  // the final same-alpha display tolerance is independently evaluated on
  // both substrates. If these candidates don't pass, do not claim proof.
  alternatives.sort((a,b)=>d2(raw,a.rgb)-d2(raw,b.rgb)||a.ids.length-b.ids.length);
  const aWhite=screenRgbToLabD50(display(raw,alpha,255)),aBlack=screenRgbToLabD50(display(raw,alpha,0));
  let best:{white:number;black:number;cost:number;endpoints:number[]}|undefined;
  for(const a of alternatives.slice(0,4)){
    const white=screenDeltaE2000(aWhite,screenRgbToLabD50(display(a.rgb,alpha,255))),black=screenDeltaE2000(aBlack,screenRgbToLabD50(display(a.rgb,alpha,0))),cost=Math.max(white,black);
    if(!best||cost<best.cost)best={white,black,cost,endpoints:a.ids};
  }
  return {band:true,local:true,fit:!!best&&best.cost<=EDGE_DELTA_E,white:best?.white,black:best?.black,endpoints:best?.endpoints??[]};
}

function makeRegions(map:SupportMap,palette:readonly V2Rgb[],keep?:ReadonlySet<number>):{regions:V2Regions;sourceToCandidate:Int16Array}{
  const candidates:V2Candidate[]=[],sourceToCandidate=new Int16Array(palette.length).fill(-1),labels=map.labels.slice();
  for(let i=0;i<palette.length;i++)if(!keep||keep.has(i)){
    const s=map.stats[i];sourceToCandidate[i]=candidates.length;candidates.push({rgb:toRgb(palette[i]),corePixels:s.exactCore+s.compactCores,largestComponent:s.largestOpaqueComponent,
      weight:s.supportWeight,protected:true,kind:s.exactCore||s.compactCores?'region':s.exactLine||s.largestOpaqueComponent>=6?'line':'accent'});
  }
  let stableWeight=0;
  for(let p=0;p<labels.length;p++){const id=labels[p];labels[p]=id>=0?sourceToCandidate[id]:-1;if(labels[p]>=0)stableWeight+=map.sample.data[4*p+3]/255;}
  return {regions:{candidates,labels,visibleWeight:map.stats[0]?.visibleWeight??0,stableWeight,overflow:false},sourceToCandidate};
}

/** Experimental proposal graph. Separate source palette evidence and V2
 * regions, which disagree for real thin details. Every candidate may retain
 * independent evidence at ANY scale, and no global area cutoff or press
 * capacity influences removal. Reduced alternatives never imply approval;
 * model selection/paint roles/quote suitability remain outside this module. */
export function discoverV4CandidateHypotheses(data:Pixels,w:number,h:number,regions:V2Regions,options:V4CandidateOptions={}):V4CandidateReport {
  const out:V4CandidateReport={hypotheses:[],evidence:[],budgetExceeded:false,checkedWitnesses:0};
  if(!validImage(data,w,h)||!regions||!(regions.labels instanceof Int16Array)||regions.labels.length!==w*h||!Array.isArray(regions.candidates)||regions.candidates.length>MAX_PALETTE)return {...out,budgetExceeded:true};
  out.budgetExceeded=regions.overflow;
  const samples:V4ComparisonSample[]=[{data,width:w,height:h,name:'primary'}];
  for(const s of options.comparisonSamples??[]){
    if(samples.length>=MAX_SAMPLES)break;
    if(!validImage(s.data,s.width,s.height)||Math.abs(s.width/s.height-w/h)>Math.max(.02,3/Math.min(s.height,h)))continue;
    samples.push(s);
  }
  if(samples.length<MAX_SAMPLES&&Math.max(w,h)>=64)samples.push(halfSample(data,w,h));
  if(samples.length<MAX_SAMPLES&&Math.max(w,h)>=64)samples.push(halfSample(data,w,h,1));
  const requested=options.maxWitnesses??DEFAULT_WITNESSES;
  const budget=Number.isFinite(requested)?Math.min(500_000,Math.max(0,Math.floor(requested))):DEFAULT_WITNESSES;
  const bases:{source:V4CandidateHypothesis['source'];palette:V2Rgb[]}[]=[];
  if(options.sourcePalette?.length&&options.sourcePalette.length<=MAX_PALETTE&&options.sourcePalette.every(validColor))bases.push({source:'supplied',palette:unique(options.sourcePalette.map(toRgb))});
  else if(options.sourcePalette?.length)out.budgetExceeded=true;
  const regionPalette=unique(regions.candidates.filter(c=>c.protected&&validColor(c.rgb)).map(c=>c.rgb));
  if(regionPalette.length&&!regions.overflow&&!bases.some(b=>b.palette.length===regionPalette.length&&b.palette.every(c=>regionPalette.some(d=>sameRgb(c,d)))))bases.push({source:'regions',palette:regionPalette});
  for(const base of bases){
    const {source}=base;
    // Distinct independently observed source references cannot disappear
    // just because V2 regional extraction missed a thin accent. Preserve
    // them in the regional branch as a separate supplemental anchor.
    const supplied=source==='regions'?out.evidence.filter(e=>e.source==='supplied'):[];
    // Injective alignment: two close authored source spots must not both
    // disappear into one regional candidate. Also carry an unobserved
    // supplied spot, since lack of proxy support cannot prove dependency.
    const match=new Int16Array(base.palette.length).fill(-1);
    function findMatch(i:number,seen:Uint8Array):boolean {
      const rgb=supplied[i].rgb,choices=base.palette.map((c,j)=>({j,d:dist(c,rgb)})).filter(c=>c.d<=24).sort((a,b)=>a.d-b.d||a.j-b.j);
      for(const {j} of choices){if(seen[j])continue;seen[j]=1;if(match[j]<0||findMatch(match[j],seen)){match[j]=i;return true;}}
      return false;
    }
    for(let i=0;i<supplied.length;i++)findMatch(i,new Uint8Array(match.length));
    const matched=new Set(match),supplemental=supplied.filter((_,i)=>!matched.has(i)).map(e=>e.rgb);
    const palette=unique([...base.palette,...supplemental]),k=palette.length;if(k>MAX_PALETTE){out.budgetExceeded=true;continue;}if(!k)continue;
    const novelty=palette.map((c,i)=>Math.min(Math.sqrt(3)*255,...palette.flatMap((b,j)=>j===i?[]:[dist(c,b)])));
    const maps=samples.map(s=>supportMap(s,palette,novelty));
    const ev:V4CandidateEvidence[]=palette.map((rgb,j)=>{
      const scales=maps.map(m=>m.stats[j]),exactIndependent=scales.some(s=>s.exactCore>0||s.exactLine>0||s.isolatedMarks>0);
      const art=scales.map(s=>s.artifact),support=art.reduce((sum,s)=>sum+s.supportPixels,0),highestScale=Math.max(...scales.map(s=>s.side));
      const highest=scales.filter(s=>s.side===highestScale),higher=highestScale>=Math.max(w,h)*1.5;
      // A low-resolution exact-stroke witness cannot be called a physical
      // plate by a sample alone, yet is never silently discarded. A separate
      // speculative branch may examine whether it exists only in resampling.
      // Require actual higher-resolution edge support and no high-resolution
      // independent geometry, and no opaque independent source at ANY scale.
      const lowerScaleOnlyPartial=higher&&scales.some(s=>s.independent)&&highest.every(s=>!s.independent&&s.artifact.supportPixels>0&&
        s.artifact.edgeBandPixels>=s.artifact.supportPixels*.9&&Math.max(...s.artifact.largestNonEdgeBox)<=3)&&
        !scales.some(s=>s.exactOpaqueCore||s.exactOpaqueLine||s.isolatedMarks||s.compactCores>=3||s.largestInteriorComponent>=6||s.largestDetachedComponent>=6||s.artifact.independentDetachedMarks);
      const artifactEvidence:V4ArtifactEvidence={edgeBandFraction:support?art.reduce((sum,s)=>sum+s.edgeBandPixels,0)/support:0,
        largestNonEdgeComponent:Math.max(...art.map(s=>s.largestNonEdgeComponent)),coherentPartial:art.some(s=>s.partialPlateaus>0||s.partialLines>0||s.detachedMarks>0),highestScale,lowerScaleOnlyPartial,scales:art};
      return {rgb,source,scales,exactIndependent,independent:scales.some(s=>s.independent),stableScales:scales.filter(s=>s.independent).length,nearestColorDistance:novelty[j],artifactEvidence};
    });
    const baseline=makeRegions(maps[0],palette);
    out.hypotheses.push({method:source==='supplied'?'source-baseline':'regional-baseline',source,proposed:palette.slice(),removed:[],removals:[],...baseline});
    // A dependency must be explained by another independently supported
    // anchor. This forbids deleting a whole chain of mutually dependent modes.
    const eligible=ev.map(e=>e.independent&&!e.artifactEvidence.lowerScaleOnlyPartial);
    const keepStrong=new Set<number>(ev.flatMap((e,i)=>eligible[i]?[i]:[]));
    if(!keepStrong.size){const strongest=ev.map((e,i)=>({i,weight:e.scales[0].supportWeight})).sort((a,b)=>b.weight-a.weight||a.i-b.i)[0];keepStrong.add(strongest.i);}
    // More coarsely sampled colours may be absent from the source sample;
    // never claim positive dependency from that absence. Such a colour can
    // remain a speculative lower-complexity hypothesis for independent review.
    const weak:number[]=[],proved:number[]=[];
    for(let id=0;id<k;id++){
      if(keepStrong.has(id)||nearNeutralEndpoint(palette[id]))continue;
      const s=ev[id],supportPixels=s.scales.reduce((sum,m)=>sum+m.supportPixels,0);let checked=0,witnessed=0;
      const endpoints=new Set<number>(),edgeEndpoints=new Set<number>();
      const edgeScales:V4AlphaEdgeEvidence['scales']=maps.map(m=>({name:m.sample.name??'alternate',supportPixels:m.stats[id].supportPixels,checkedPixels:0,edgeBandPixels:0,localEndpointPixels:0,fittedPixels:0}));
      let edgeBandPixels=0,localEndpointPixels=0,fittedPixels=0,maxWhiteDeltaE:number|null=null,maxBlackDeltaE:number|null=null;
      // Positive dependence must enumerate all actual support pixels. Stop
      // at a bounded shared budget; the report explicitly records the gap.
      outer:for(let mi=0;mi<maps.length;mi++){const map=maps[mi],es=edgeScales[mi];for(let p=0;p<map.labels.length;p++)if(map.labels[p]===id){
        if(out.checkedWitnesses>=budget){out.budgetExceeded=true;break outer;}
        checked++;es.checkedPixels++;out.checkedWitnesses++;const e=localWitness(map,p,id,palette,eligible);
        if(e){witnessed++;for(const j of e)endpoints.add(j);}
        const edge=alphaEdgeFit(map,p,id,palette,eligible);if(edge.band){edgeBandPixels++;es.edgeBandPixels++;}if(edge.local){localEndpointPixels++;es.localEndpointPixels++;}
        if(edge.fit){fittedPixels++;es.fittedPixels++;for(const j of edge.endpoints)edgeEndpoints.add(j);}
        if(edge.white!==undefined)maxWhiteDeltaE=Math.max(maxWhiteDeltaE??0,edge.white);
        if(edge.black!==undefined)maxBlackDeltaE=Math.max(maxBlackDeltaE??0,edge.black);
      }}
      const completeLocal=supportPixels>0&&checked===supportPixels&&witnessed===supportPixels&&endpoints.size>0;
      const completeEdge=supportPixels>0&&checked===supportPixels&&fittedPixels===supportPixels&&edgeEndpoints.size>0;
      const lowerScaleConflict=s.artifactEvidence.lowerScaleOnlyPartial;
      const completeDependency=!lowerScaleConflict&&(completeLocal||completeEdge);
      const rate=supportPixels?witnessed/supportPixels:0;
      const reason:V4DependencyEvidence['reason']=lowerScaleConflict?'scale-dependent-edge-modes':completeLocal?'local-edge-dependency':completeEdge?'alpha-edge-display-fit':witnessed||fittedPixels?'partially-witnessed-edge':!supportPixels?'unobserved':'no-independent-support';
      const alphaEdge:V4AlphaEdgeEvidence={complete:completeEdge,thresholdDeltaE:EDGE_DELTA_E,supportPixels,checkedPixels:checked,edgeBandPixels,localEndpointPixels,fittedPixels,maxWhiteDeltaE,maxBlackDeltaE,scales:edgeScales};
      s.dependency={rgb:s.rgb,reason,completeDependency,...(lowerScaleConflict?{lowerScaleIndependentConflict:true}:{}),supportPixels,checkedPixels:checked,witnessedPixels:completeEdge&&!completeLocal?fittedPixels:witnessed,endpoints:[...(completeEdge&&!completeLocal?edgeEndpoints:endpoints)].sort((a,b)=>a-b).map(i=>palette[i]),alphaEdge};
      s.artifactEvidence.localEndpointPixels=localEndpointPixels;s.artifactEvidence.displayFitPixels=fittedPixels;
      if(completeDependency)proved.push(id);
      // Separate weak hypotheses can be useful when the primary proxy loses
      // an opaque line. Require affirmative partial edge evidence OR nearly
      // all available support is low-alpha with no positive source geometry.
      // Neither is marked complete. Purely unsupported supplied colours do
      // not get a removal proposal: they might be unresolved tiny source ink.
      const opaqueInterior=s.scales.reduce((sum,v)=>sum+v.opaqueInteriorPixels,0),opaque=s.scales.reduce((sum,v)=>sum+v.opaquePixels,0);
      if(completeDependency||supportPixels>0&&(rate>=.55||lowerScaleConflict&&localEndpointPixels>=supportPixels*.5||opaque<=Math.max(1,supportPixels*.12)&&opaqueInterior<=Math.max(1,supportPixels*.012)&&s.scales.every(v=>v.compactCores===0&&v.exactCore===0&&v.exactLine===0)))weak.push(id);
    }
    function addRemoval(ids:number[],method:V4CandidateHypothesis['method']){
      if(!ids.length||ids.length>=k)return;const removed=new Set(ids),keep=new Set(palette.flatMap((_,i)=>removed.has(i)?[]:[i]));
      const removals=ids.map(i=>{const e=ev[i].dependency!;if(!e.supportIndices){const indices=new Uint32Array(maps[0].stats[i].supportPixels);let n=0;for(let p=0;p<maps[0].labels.length;p++)if(maps[0].labels[p]===i)indices[n++]=p;Object.defineProperty(e,'supportIndices',{value:indices,enumerable:false});}return e;});
      out.hypotheses.push({method,source,proposed:palette.filter((_,i)=>keep.has(i)),removed:ids.map(i=>palette[i]),removals,...makeRegions(maps[0],palette,keep)});
    }
    addRemoval(proved,'local-dependency');
    if(weak.some(i=>!proved.includes(i)))addRemoval(weak,'multiscale-support');
    out.evidence.push(...ev);
  }
  // Preserve the independently demonstrated V3 density route (including
  // covariance and actual source-label witnesses) as its own hypothesis.
  // It is intentionally not combined with unrelated speculative removals.
  if(!regions.overflow&&regions.candidates.length<=MAX_PALETTE){
    const density=proposeV3Density(data,w,h,regions);
    if(density&&!out.evidence.some(e=>e.source==='supplied'&&regionPalette.every(c=>dist(c,e.rgb)>24))){const removals:V4DependencyEvidence[]=density.removed.map(rgb=>{
      const i=regions.candidates.findIndex(c=>sameRgb(c.rgb,rgb));const e=density.evidence.find(x=>x.candidateIndex===i);
      const removal:V4DependencyEvidence={rgb,completeDependency:!!e,reason:'v3-alpha-density',supportPixels:e?.pixels??0,checkedPixels:e?.pixels??0,witnessedPixels:e?.pixels??0,endpoints:e?[regions.candidates[e.anchorIndex].rgb]:[]};
      const points:number[]=[];if(i>=0)for(let p=0;p<regions.labels.length;p++)if(regions.labels[p]===i&&data[p*4+3])points.push(p);Object.defineProperty(removal,'supportIndices',{value:Uint32Array.from(points),enumerable:false});return removal;
    });
      out.hypotheses.push({method:'v3-density',source:'regions',regions:density.regions,sourceToCandidate:density.sourceToCandidate,
        proposed:density.regions.candidates.filter(c=>c.protected).map(c=>c.rgb),removed:density.removed,removals,density});
    }
  }
  return out;
}
