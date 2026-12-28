import {proposeV3Density,type V3DensityHypothesis} from './screenV3Density';
import type {V2Regions,V2Rgb} from './screenV2Regions';

type Pixels=Uint8Array|Uint8ClampedArray;
export type V4DensityMethod='alpha-linked'|'opaque-substrate'|'opaque-overlap'|'opaque-combined';
export interface V4DensityOptions {
  /** Optional known cloth RGB. It is an endpoint hypothesis only if the
   * same color is actually observed nearby. It is NOT license to erase an
   * opaque substrate-colored artwork channel. */
  substrateRgb?:V2Rgb;
  /** Upper bound on pixel/grid work for opaque diagnostics. */
  maxWork?:number;
}
export interface V4DensityEvidence {
  candidateIndex:number;
  method:Exclude<V4DensityMethod,'opaque-combined'>;
  /** Original source anchors; -1 is a locally witnessed virtual substrate. */
  anchorIndices:number[];
  endpointRgbs:V2Rgb[];
  sourceRgb:V2Rgb;
  model:'alpha-ray'|'srgb-segment'|'linear-rgb-segment';
  sourcePixels:number;
  components:number;
  separatedComponents:number;
  minDensityLevels:number;
  minEndpointSamples:readonly [number,number];
  maxRgbError:number;
  smallScale:number;
  largeScale:number;
  minAlphaCorrelation?:number;
  /** All stable labels and near-exact visible samples are witnessed. This
   * describes digital density dependence, not calibrated print physics. */
  witnessedAll:boolean;
}
export interface V4DensityHypothesis {
  method:V4DensityMethod;
  retainedIndices:number[];
  removedIndices:number[];
  removed:V2Rgb[];
  regions:V2Regions;
  evidence:V4DensityEvidence[];
  sourceToCandidate:Int16Array;
  /** The existing V3 alpha model has independent reconstruction machinery. */
  alphaLinked?:V3DensityHypothesis;
  /** Never interpreted as an independently proven physical ink count. */
  physicalInkCountCertified:false;
}
export interface V4DensityDiagnostic {
  hypotheses:V4DensityHypothesis[];
  complete:boolean;
  work:number;
  eligibleTargets:number;
  examinedPairs:number;
  ambiguousIndices:number[];
  reason:'complete'|'work-limit'|'invalid-input';
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,BINS=10,DEFAULT_WORK=24_000_000,MAX_WORK=64_000_000;
const SHIFTS=[[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]] as const;
const sat=(x:number)=>Math.max(0,Math.min(1,x));
const d2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const maxDiff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const rgb=(data:Pixels,p:number):V2Rgb=>[data[p*4],data[p*4+1],data[p*4+2]];
const validColor=(c:V2Rgb)=>c.length===3&&c.every(v=>Number.isFinite(v)&&v>=0&&v<=255);
const reserved=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&Math.max(...c)-Math.min(...c)<=5;
const lin=Float64Array.from({length:256},(_,i)=>{const s=i/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;});
const srgb=Float64Array.from({length:8193},(_,i)=>{const s=i/8192;return 255*(s<=.0031308?s*12.92:1.055*s**(1/2.4)-.055);});
const linearize=(c:number)=>lin[Math.round(c)];
const encode=(c:number)=>srgb[Math.round(sat(c)*8192)];
interface Endpoint {index:number;rgb:V2Rgb;substrate:boolean}
interface Segment {
  a:Endpoint;b:Endpoint;model:'srgb-segment'|'linear-rgb-segment';span:number;
  origin:V2Rgb;delta:V2Rgb;den:number;tol:number;
}
function segment(a:Endpoint,b:Endpoint,model:Segment['model']):Segment|undefined {
  const span=Math.sqrt(d2(a.rgb,b.rgb));if(span<35||maxDiff(a.rgb,b.rgb)<24)return;
  const transform=(c:V2Rgb):V2Rgb=>model==='srgb-segment'?c:[linearize(c[0]),linearize(c[1]),linearize(c[2])];
  const x=transform(a.rgb),y=transform(b.rgb),delta:V2Rgb=[y[0]-x[0],y[1]-x[1],y[2]-x[2]],den=delta[0]**2+delta[1]**2+delta[2]**2;
  if(den<1e-8)return;
  return {a,b,model,span,origin:x,delta,den,tol:Math.max(6,Math.min(10,span*.035))};
}
function projection(c:V2Rgb,s:Segment):{t:number;error2:number} {
  const {origin:o,delta:d}=s,isLinear=s.model==='linear-rgb-segment';
  const x=isLinear?linearize(c[0]):c[0],y=isLinear?linearize(c[1]):c[1],z=isLinear?linearize(c[2]):c[2];
  const t=((x-o[0])*d[0]+(y-o[1])*d[1]+(z-o[2])*d[2])/s.den,q=sat(t);
  const f0=o[0]+d[0]*q,f1=o[1]+d[1]*q,f2=o[2]+d[2]*q;
  const error2=(c[0]-(isLinear?encode(f0):f0))**2+(c[1]-(isLinear?encode(f1):f1))**2+(c[2]-(isLinear?encode(f2):f2))**2;
  return {t,error2};
}
interface Budget {work:number;limit:number;complete:boolean}
function pay(b:Budget,n:number):boolean {if(b.work+n>b.limit){b.complete=false;return false;}b.work+=n;return true;}
interface Support {points:number[];components:number;separated:number;cellSize:number}
/** Test every stable label AND every visible near-exact sample. In
 * particular, an isolated plateau in a different part of an image cannot
 * disappear just because most labels were seen in a density texture. */
function compactSupport(data:Pixels,w:number,h:number,regions:V2Regions,id:number,budget:Budget,flags:Uint8Array,queue:Int32Array):Support|undefined {
  const n=w*h;if(!pay(budget,n*2))return;
  flags.fill(0);const points:number[]=[],c=regions.candidates[id].rgb;
  for(let p=0;p<n;p++){
    const label=regions.labels[p],a=data[p*4+3];if(!a)continue;
    if(label!==id&&maxDiff(rgb(data,p),c)>2)continue;
    // Opaque proof is separate from alpha-linked proof. Do not silently
    // infer a density relation for an unrelated partially transparent mark.
    if(a<240)return;
    flags[p]=1;points.push(p);
  }
  if(points.length<12)return;
  const compactLimit=Math.max(8,Math.min(32,Math.ceil(Math.max(w,h)/128)*4));
  let components=0,maxSide=1;const centers:{x:number;y:number;side:number}[]=[];
  for(const p of points)if(flags[p]){
    flags[p]=0;queue[0]=p;let head=0,tail=1,x0=w,x1=-1,y0=h,y1=-1;
    const visit=(q:number)=>{if(flags[q]){flags[q]=0;queue[tail++]=q;}};
    while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      if(x)visit(q-1);if(x+1<w)visit(q+1);if(y)visit(q-w);if(y+1<h)visit(q+w);
    }
    const cw=x1-x0+1,ch=y1-y0+1,side=Math.max(cw,ch);
    if(side>compactLimit||side>Math.min(cw,ch)*3.5||tail<cw*ch*.42)return;
    maxSide=Math.max(maxSide,side);components++;
    const cx=(x0+x1)/2,cy=(y0+y1)/2;
    if(centers.length<12&&centers.every(z=>Math.hypot(z.x-cx,z.y-cy)>=Math.max(6,z.side*2,side*2)))centers.push({x:cx,y:cy,side});
  }
  if(components<4||centers.length<3)return;
  const base=Math.max(2,Math.ceil(Math.max(w,h)/256)*2);
  const cellSize=Math.min(32,2**Math.ceil(Math.log2(Math.max(base,maxSide*2))));
  return {points,components,separated:centers.length,cellSize};
}
// each cell: visible samples, fitted raw samples, endpoint A/B counts,
// interior density bands (raw observations, never interpolated samples).
const STRIDE=4+BINS;
interface Grid {width:number;height:number;size:number;values:Uint32Array}
function makeGrid(data:Pixels,w:number,h:number,s:Segment,cellSize:number,budget:Budget):Grid|undefined {
  if(!pay(budget,w*h))return;
  const width=Math.ceil(w/cellSize),height=Math.ceil(h/cellSize),values=new Uint32Array(width*height*STRIDE),tol2=s.tol*s.tol;
  for(let y=0;y<h;y++){
    const row=Math.floor(y/cellSize)*width;
    for(let x=0;x<w;x++){
      const p=y*w+x;if(data[p*4+3]<240)continue;
      const c=rgb(data,p),i=(row+Math.floor(x/cellSize))*STRIDE;values[i]++;
      const fit=projection(c,s);if(fit.t<-.04||fit.t>1.04||fit.error2>tol2)continue;
      values[i+1]++;
      if(maxDiff(c,s.a.rgb)<=5&&fit.t<=.08)values[i+2]++;
      if(maxDiff(c,s.b.rgb)<=5&&fit.t>=.92)values[i+3]++;
      if(fit.t>.085&&fit.t<.915)values[i+4+Math.max(0,Math.min(BINS-1,Math.floor(fit.t*BINS)))]++;
    }
  }
  return {width,height,size:cellSize,values};
}
interface WindowProof {levels:number;anchors:[number,number];bands:number[]}
function inspectWindow(grid:Grid,cx:number,cy:number,radius:number):WindowProof|undefined {
  const {width,height,values}=grid,bands=Array<number>(BINS).fill(0);
  let visible=0,fit=0,a=0,b=0,aCells=0,bCells=0,both=0,ax=0,ay=0,bx=0,by=0;
  for(let y=Math.max(0,cy-radius);y<=Math.min(height-1,cy+radius);y++)for(let x=Math.max(0,cx-radius);x<=Math.min(width-1,cx+radius);x++){
    const i=(y*width+x)*STRIDE,aa=values[i+2],bb=values[i+3];visible+=values[i];fit+=values[i+1];a+=aa;b+=bb;
    if(aa){aCells++;ax+=x*aa;ay+=y*aa;}if(bb){bCells++;bx+=x*bb;by+=y*bb;}if(aa&&bb)both++;
    for(let j=0;j<BINS;j++)bands[j]+=values[i+4+j];
  }
  // Two real endpoints and a multi-level repeated patch, not two opposite
  // broad flat regions with anti-aliasing along their single boundary.
  const required=radius===1?3:6;
  if(visible<18||fit<visible*.80||a<required||b<required||aCells<2||bCells<2)return;
  if(!both&&Math.hypot(ax/a-bx/b,ay/a-by/b)>radius*.95)return;
  const levels=2+bands.filter(v=>v>=2).length;if(levels<5)return;
  return {levels,anchors:[a,b],bands};
}
function hasBridge(proof:WindowProof,t:number):boolean {
  const bin=Math.max(0,Math.min(BINS-1,Math.floor(t*BINS)));
  let lo=0,hi=0;for(let i=0;i<BINS;i++)if(proof.bands[i]>=2){if(i<bin)lo++;else if(i>bin)hi++;}
  // A near-endpoint sample need not have another interior band on its
  // short side; the rest of the measured ladder must still be present.
  return t<.29?hi>=2:t>.71?lo>=2:lo>=1&&hi>=1;
}
function witnesses(data:Pixels,w:number,h:number,regions:V2Regions,id:number,s:Segment,target:Support,grid:Grid,budget:Budget):V4DensityEvidence|undefined {
  if(!pay(budget,target.points.length))return;
  const small=new Map<number,WindowProof|null>(),large=new Map<number,WindowProof|null>();
  function get(cache:Map<number,WindowProof|null>,x:number,y:number,r:number){const k=y*grid.width+x;if(!cache.has(k))cache.set(k,inspectWindow(grid,x,y,r)??null);return cache.get(k);}
  const c=regions.candidates[id].rgb,modal=projection(c,s),tol2=s.tol*s.tol;
  let minLevels=Infinity,minA=Infinity,minB=Infinity,maxError2=0;
  for(const p of target.points){
    const v=projection(rgb(data,p),s);if(v.error2>tol2||v.t<=.075||v.t>=.925||Math.abs(v.t-modal.t)>.105)return;
    const x=Math.floor((p%w)/grid.size),y=Math.floor(Math.floor(p/w)/grid.size);
    let smallProof:WindowProof|undefined,largeProof:WindowProof|undefined;
    for(const [dx,dy] of SHIFTS){const xx=x+dx,yy=y+dy;if(xx<0||xx>=grid.width||yy<0||yy>=grid.height)continue;
      const a=get(small,xx,yy,1);if(!a||!hasBridge(a,v.t))continue;
      const b=get(large,xx,yy,2);if(!b||!hasBridge(b,v.t))continue;smallProof=a;largeProof=b;break;
    }
    if(!smallProof||!largeProof)return;
    minLevels=Math.min(minLevels,smallProof.levels,largeProof.levels);minA=Math.min(minA,smallProof.anchors[0],largeProof.anchors[0]);minB=Math.min(minB,smallProof.anchors[1],largeProof.anchors[1]);
    maxError2=Math.max(maxError2,v.error2);
  }
  return {candidateIndex:id,method:s.a.substrate||s.b.substrate?'opaque-substrate':'opaque-overlap',anchorIndices:[s.a.index,s.b.index],endpointRgbs:[s.a.rgb,s.b.rgb],sourceRgb:c,model:s.model,
    sourcePixels:target.points.length,components:target.components,separatedComponents:target.separated,minDensityLevels:minLevels,minEndpointSamples:[minA,minB],maxRgbError:Math.sqrt(maxError2),smallScale:grid.size*3,largeScale:grid.size*5,witnessedAll:true};
}
function contained(a:Segment,b:Segment):boolean {
  // Only nested/collinear alternatives are resolved by a larger measured
  // endpoint span. Incomparable explanations retain the original shade.
  return [a.a.rgb,a.b.rgb].every(c=>{const fit=projection(c,b);return fit.t>=-.04&&fit.t<=1.04&&fit.error2<=Math.min(7,b.tol)**2;});
}
function alternative(data:Pixels,regions:V2Regions,evidence:V4DensityEvidence[],method:V4DensityMethod,alphaLinked?:V3DensityHypothesis):V4DensityHypothesis|undefined {
  const anchors=new Set(evidence.flatMap(e=>e.anchorIndices).filter(i=>i>=0));
  const kept=evidence.filter(e=>!anchors.has(e.candidateIndex));if(!kept.length)return;
  const removedIndices=kept.map(e=>e.candidateIndex).sort((a,b)=>a-b),removedSet=new Set(removedIndices),retainedIndices=regions.candidates.flatMap((c,i)=>c.protected&&!removedSet.has(i)?[i]:[]);
  if(!retainedIndices.length)return;
  let out:V2Regions,sourceToCandidate:Int16Array;
  if(alphaLinked&&removedIndices.length===alphaLinked.evidence.length){out=alphaLinked.regions;sourceToCandidate=alphaLinked.sourceToCandidate;}
  else {
    const labels=regions.labels.slice();let stableWeight=regions.stableWeight;
    for(let p=0;p<labels.length;p++)if(removedSet.has(labels[p])){labels[p]=-1;stableWeight-=data[p*4+3]/255;}
    out={...regions,candidates:regions.candidates.map((c,i)=>removedSet.has(i)?{...c,protected:false}:c),labels,stableWeight:Math.max(0,stableWeight)};
    sourceToCandidate=Int16Array.from({length:regions.candidates.length},(_,i)=>removedSet.has(i)?-1:i);
  }
  return {method,retainedIndices,removedIndices,removed:removedIndices.map(i=>regions.candidates[i].rgb),regions:out,evidence:kept.sort((a,b)=>a.candidateIndex-b.candidateIndex),sourceToCandidate,alphaLinked,physicalInkCountCertified:false};
}
/** Density hypotheses for the research V4 engine. These are digital image
 * explanations only, with local observed endpoint and repeated ladder
 * witnesses. No production pricing, equipment-limit clamp, or automatic
 * removal of a substrate-colored ink is done here. Independently authored
 * but visually identical microscopic mixtures remain non-identifiable. */
export function proposeV4Density(data:Pixels,w:number,h:number,regions:V2Regions,options:V4DensityOptions={}):V4DensityDiagnostic {
  const n=w*h,count=regions.candidates.length,limit=options.maxWork??DEFAULT_WORK;
  const out:V4DensityDiagnostic={hypotheses:[],complete:true,work:0,eligibleTargets:0,examinedPairs:0,ambiguousIndices:[],reason:'complete'};
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>2048||h>2048||n>MAX_PIXELS||data.length!==n*4||regions.labels.length!==n||count>MAX_PALETTE||regions.overflow||!regions.candidates.every(c=>validColor(c.rgb))||!Number.isFinite(limit)||limit<0||options.substrateRgb&&!validColor(options.substrateRgb))return {...out,complete:false,reason:'invalid-input'};
  for(const label of regions.labels)if(label< -1||label>=count)return {...out,complete:false,reason:'invalid-input'};
  const budget:Budget={work:0,limit:Math.min(MAX_WORK,Math.floor(limit)),complete:true};
  if(!pay(budget,n)){return {...out,complete:false,reason:'work-limit'};}
  const alpha=proposeV3Density(data,w,h,regions);
  if(alpha){
    const evidence:V4DensityEvidence[]=alpha.evidence.map(e=>({candidateIndex:e.candidateIndex,method:'alpha-linked',anchorIndices:[e.anchorIndex],endpointRgbs:[regions.candidates[e.anchorIndex].rgb],sourceRgb:regions.candidates[e.candidateIndex].rgb,model:'alpha-ray',sourcePixels:e.pixels,components:0,separatedComponents:0,minDensityLevels:4,minEndpointSamples:[e.minLocalAnchorCount,0],maxRgbError:0,smallScale:e.smallScale,largeScale:e.largeScale,minAlphaCorrelation:e.minCorrelation,witnessedAll:true}));
    const h=alternative(data,regions,evidence,'alpha-linked',alpha);if(h)out.hypotheses.push(h);
  }
  const endpoints:Endpoint[]=regions.candidates.flatMap((c,i)=>c.protected?[{index:i,rgb:c.rgb,substrate:!!options.substrateRgb&&maxDiff(c.rgb,options.substrateRgb)<=4}]:[]);
  if(options.substrateRgb&&!endpoints.some(e=>e.substrate))endpoints.push({index:-1,rgb:options.substrateRgb,substrate:true});
  const segmentPairs:Segment[]=[];for(let i=0;i<endpoints.length;i++)for(let j=i+1;j<endpoints.length;j++)for(const mode of ['srgb-segment','linear-rgb-segment'] as const){
    const s=segment(endpoints[i],endpoints[j],mode);if(s)segmentPairs.push(s);
  }
  const flags=new Uint8Array(n),queue=new Int32Array(n),all:V4DensityEvidence[]=[];
  // Compact candidates first: bounded work favours repeated texels instead
  // of giant photographic regions, without choosing an ink count.
  const targets=regions.candidates.flatMap((c,i)=>c.protected&&c.kind==='region'&&!reserved(c.rgb)&&!(options.substrateRgb&&maxDiff(c.rgb,options.substrateRgb)<=4)?[i]:[]).sort((a,b)=>regions.candidates[a].largestComponent-regions.candidates[b].largestComponent||a-b);
  for(const id of targets){
    if(!budget.complete)break;
    const c=regions.candidates[id].rgb;
    const fits=segmentPairs.flatMap(s=>{if(s.a.index===id||s.b.index===id)return [];const f=projection(c,s);return f.t>=.08&&f.t<=.92&&f.error2<=s.tol*s.tol?[{s,err:f.error2}]:[];}).sort((a,b)=>b.s.span-a.s.span||a.err-b.err);
    if(!fits.length)continue;
    const support=compactSupport(data,w,h,regions,id,budget,flags,queue);if(!support)continue;out.eligibleTargets++;
    let selected:{s:Segment;e:V4DensityEvidence}|undefined,conflict=false;
    // For the same endpoints different digital gamma models offer the same
    // retained palette. Try the better fitting one first, never conflate
    // distinct non-collinear endpoint explanations.
    const provedPair=new Set<string>();
    for(const {s} of fits){
      const key=`${s.a.index}/${s.b.index}`;
      if(provedPair.has(key)||selected&&contained(s,selected.s))continue;
      const grid=makeGrid(data,w,h,s,support.cellSize,budget);if(!grid)break;out.examinedPairs++;
      const e=witnesses(data,w,h,regions,id,s,support,grid,budget);if(!budget.complete)break;if(!e)continue;
      provedPair.add(key);
      if(!selected)selected={s,e};else if(!contained(s,selected.s)){conflict=true;break;}
    }
    if(!budget.complete)break;
    if(selected&&!conflict)all.push(selected.e);else if(conflict)out.ambiguousIndices.push(id);
  }
  for(const method of ['opaque-substrate','opaque-overlap'] as const){const h=alternative(data,regions,all.filter(e=>e.method===method),method);if(h)out.hypotheses.push(h);}
  if(all.some(e=>e.method==='opaque-substrate')&&all.some(e=>e.method==='opaque-overlap')){const h=alternative(data,regions,all,'opaque-combined');if(h&&!out.hypotheses.some(a=>a.removedIndices.join(',')===h.removedIndices.join(',')))out.hypotheses.push(h);}
  out.complete=budget.complete;out.work=budget.work;out.reason=budget.complete?'complete':'work-limit';return out;
}
