import type {V2Rgb,V2Regions} from './screenV2Regions';

/** A research hypothesis for alpha-linked *digital* darkening, not a model
 * of physical ink reflectance or a production separation. An observed RGB
 * on a near-radial trajectory from an actual opaque pigment anchor to black
 * can be a premultiplication/density artifact. A color match alone proves
 * nothing: positive covariance and intermediate levels must occur locally
 * at both neighborhood sizes, for every protected source-label pixel. */
export interface V3DensityEvidence {
  candidateIndex:number;
  anchorIndex:number;
  pixels:number;
  minAlphaSpan:number;
  minCorrelation:number;
  minLocalAnchorCount:number;
  smallScale:number;
  largeScale:number;
}
export interface V3DensityHypothesis {
  regions:V2Regions;
  removed:V2Rgb[];
  evidence:V3DensityEvidence[];
  /** Original candidate indices -> retained original candidate indices, or -1.
   * Removed entries lose protected status; evidence names their endpoint. */
  sourceToCandidate:Int16Array;
  /** Sparse, independently witnessed virtual darkness assignments, indexed
   * by original visible pixel. -1 means no V3 density witness. These are
   * diagnostics for model validation, NOT print-ready plate masks. */
  densityMask:Int16Array;
  densityMix:Uint8Array;
}
type Pixels=Uint8Array|Uint8ClampedArray;
const MAX_PIXELS=1_048_576,MAX_SIDE=2048,MAX_CANDIDATES=32;
const MAX_PARENT_WORK=3_145_728,ALPHA_BINS=12;
const SHIFTS=[[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]] as const;
const sq=(n:number)=>n*n;
const norm2=(c:V2Rgb)=>sq(c[0])+sq(c[1])+sq(c[2]);
const nearNeutral=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&Math.max(...c)-Math.min(...c)<=7;
function ray(r:number,g:number,b:number,parent:V2Rgb,den:number):{t:number;error2:number}{
  const t=(r*parent[0]+g*parent[1]+b*parent[2])/den;
  return {t,error2:sq(r-parent[0]*t)+sq(g-parent[1]*t)+sq(b-parent[2]*t)};
}
interface Stats {pixels:number;partial:boolean;high:number;minAlpha:number;maxAlpha:number;points:number[]}
interface Fit {span:number;correlation:number;anchors:number;slope:number;intercept:number;rmse:number;bins:number[];binT:number[];binA:number[]}
interface Grid {width:number;height:number;size:number;values:Float64Array;bins:Float64Array}
// cell values: visible, ray inliers, sum A/T/AA/TT/AT, actual opaque label anchors, min/max alpha, compatible ray samples
const V=11;
function makeGrid(data:Pixels,w:number,h:number,regions:V2Regions,parentIndex:number,size:number):Grid{
  const width=Math.ceil(w/size),height=Math.ceil(h/size),values=new Float64Array(width*height*V),bins=new Float64Array(width*height*ALPHA_BINS*3);
  for(let i=8;i<values.length;i+=V)values[i]=1;
  const parent=regions.candidates[parentIndex].rgb,den=norm2(parent),tol2=sq(Math.max(5,Math.min(11,Math.sqrt(den)*.04)));
  for(let y=0;y<h;y++){
    const cy=Math.floor(y/size)*width;
    for(let x=0;x<w;x++){
      const p=y*w+x,i=p*4,a=data[i+3]/255;if(a<.12)continue;
      const cell=cy+Math.floor(x/size),v=cell*V;
      values[v]++;
      const {t,error2}=ray(data[i],data[i+1],data[i+2],parent,den);
      // Legitimate straight RGB at partial opacity is allowed as local context;
      // an arbitrarily darker opaque color is not part of this density field.
      if(error2>tol2||t<a-.07||t>1.035||t<.12)continue;
      values[v+10]++;
      // A partially transparent PNG can contain both unchanged straight
      // RGB and an opacity-linked darkened branch. The first is positive
      // evidence of the parent pigment but not a sample of the latter
      // regression. Identify it by measured t≈1, never by desired count.
      if(a<.94&&t>=.975)continue;
      values[v+1]++;values[v+2]+=a;values[v+3]+=t;values[v+4]+=a*a;values[v+5]+=t*t;values[v+6]+=a*t;
      if(a>=.94&&t>=.94&&regions.labels[p]===parentIndex&&error2<=36)values[v+7]++;
      values[v+8]=Math.min(values[v+8],a);values[v+9]=Math.max(values[v+9],a);
      const j=(cell*ALPHA_BINS+Math.min(ALPHA_BINS-1,Math.floor(a*ALPHA_BINS)))*3;
      bins[j]++;bins[j+1]+=a;bins[j+2]+=t;
    }
  }
  return {width,height,size,values,bins};
}
/** Local regression constrained to the physically plausible alpha-linked
 * RGB trajectory. Need multiple opacity bands, measured anchor pixels,
 * and substantial variation; an opaque fill or two adjacent flat bands
 * cannot establish a covariance proof. */
function fit(grid:Grid,cx:number,cy:number,radius:number):Fit|undefined {
  let vis=0,compatible=0,n=0,sa=0,st=0,saa=0,stt=0,sat=0,anchors=0,lo=1,hi=0;
  const bins=Array<number>(ALPHA_BINS).fill(0),binA=Array<number>(ALPHA_BINS).fill(0),binT=Array<number>(ALPHA_BINS).fill(0);
  const {width,height,values}=grid;
  for(let y=Math.max(0,cy-radius);y<=Math.min(height-1,cy+radius);y++)for(let x=Math.max(0,cx-radius);x<=Math.min(width-1,cx+radius);x++){
    const c=y*width+x,i=c*V;vis+=values[i];compatible+=values[i+10];n+=values[i+1];sa+=values[i+2];st+=values[i+3];saa+=values[i+4];stt+=values[i+5];sat+=values[i+6];anchors+=values[i+7];lo=Math.min(lo,values[i+8]);hi=Math.max(hi,values[i+9]);
    const start=c*ALPHA_BINS*3;for(let b=0;b<ALPHA_BINS;b++){
      const j=start+b*3;bins[b]+=grid.bins[j];binA[b]+=grid.bins[j+1];binT[b]+=grid.bins[j+2];
    }
  }
  const minAnchors=radius===1?3:6;
  if(n<12||anchors<minAnchors||compatible<vis*.78||n<compatible*.58||hi-lo<.25)return;
  const ma=sa/n,mt=st/n,va=Math.max(0,saa/n-ma*ma),vt=Math.max(0,stt/n-mt*mt),cov=sat/n-ma*mt;
  if(va<.004||vt<.002||cov<=0)return;
  const correlation=cov/Math.sqrt(va*vt),slope=cov/va,intercept=mt-slope*ma,rmse=Math.sqrt(Math.max(0,vt-cov*cov/va));
  if(correlation<(radius===1?.79:.76)||slope<.27||slope>1.2||Math.abs(slope+intercept-1)>.105||rmse>.105)return;
  let levels=0,partial=0,previousT=-1,previousA=-1;
  for(let b=0;b<ALPHA_BINS;b++)if(bins[b]>=2){
    binA[b]/=bins[b];binT[b]/=bins[b];levels++;
    if(binA[b]<.94)partial++;
    // A genuinely graded opacity ramp has no strong intensity reversal
    // between populated neighboring density bands. Leave mixed uncertain
    // evidence intact rather than accepting a global mean slope alone.
    if(previousA>=0&&binA[b]-previousA>.045&&binT[b]<previousT-.065)return;
    previousA=binA[b];previousT=binT[b];
  }
  if(levels<4||partial<3)return;
  return {span:hi-lo,correlation,anchors,slope,intercept,rmse,bins,binA,binT};
}
function pixelFits(f:Fit,a:number,t:number):boolean{
  if(Math.abs(t-(f.slope*a+f.intercept))>Math.min(.135,Math.max(.05,f.rmse*1.5+.02)))return false;
  // Intermediate observed levels connect this particular dark sample to
  // the measured opaque anchor: one jump between two solid fills is not a
  // witness. Require raw band means, not interpolated/predicted values.
  let bridge=0,lower=0;
  for(let b=0;b<ALPHA_BINS;b++)if(f.bins[b]>=2){
    if(f.binA[b]>a+.045&&f.binA[b]<.94&&f.binT[b]>t+.025&&f.binT[b]<.98)bridge++;
    if(f.binA[b]<a-.045&&f.binT[b]<t-.025)lower++;
  }
  // The penultimate opacity band may have a measured opaque anchor as
  // its next brighter step. In that case, the intermediate ladder lies
  // BELOW this sample; it still has to be witnessed, not inferred.
  return a>=.80?bridge>=1||lower>=2:bridge>=(a<.70?2:1);
}

/** Return an optional, non-destructive alternative to the existing V2
 * evidence, never a certified physical palette. The independent model
 * selector must verify reconstruction and protected-spot retention. The
 * alternative is rejected unless all labelled pixels of a removed
 * candidate pass both local-scale tests to one and only one parent. */
export function proposeV3Density(data:Pixels,w:number,h:number,regions:V2Regions):V3DensityHypothesis|undefined{
  const n=w*h,count=regions.candidates.length;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>MAX_SIDE||h>MAX_SIDE||n>MAX_PIXELS||data.length!==n*4||regions.labels.length!==n||regions.overflow||count<2||count>MAX_CANDIDATES)return;
  const stats:Stats[]=regions.candidates.map(()=>({pixels:0,partial:true,high:0,minAlpha:1,maxAlpha:0,points:[]}));
  for(let p=0;p<n;p++){
    const id=regions.labels[p];if(id<0)continue;if(id>=count)return;
    const a=data[p*4+3]/255,s=stats[id];s.pixels++;s.minAlpha=Math.min(s.minAlpha,a);s.maxAlpha=Math.max(s.maxAlpha,a);
    // Deliberately fail closed on even one opaque support pixel. A tiny
    // opaque black/dark detail must not vanish behind global density stats.
    if(a>=.94||a<.15)s.partial=false;
    if(a>=.94)s.high++;
  }
  const targetIds=regions.candidates.flatMap((c,i)=>c.protected&&c.kind==='region'&&!nearNeutral(c.rgb)&&stats[i].partial&&stats[i].pixels>=4?[i]:[]);
  if(!targetIds.length)return;
  const parents=regions.candidates.flatMap((c,i)=>c.protected&&stats[i].high>=8&&norm2(c.rgb)>=55**2?[i]:[]);
  if(!parents.length)return;
  const hypotheses=new Map<number,number[]>(),targets=new Set<number>();
  for(const id of targetIds){
    const c=regions.candidates[id].rgb;
    for(const j of parents){
      if(j===id)continue;
      const parent=regions.candidates[j].rgb,den=norm2(parent),{t,error2}=ray(c[0],c[1],c[2],parent,den);
      if(t<.18||t>.94||error2>sq(Math.max(5,Math.min(11,Math.sqrt(den)*.04))))continue;
      const ids=hypotheses.get(j)??[];ids.push(id);hypotheses.set(j,ids);targets.add(id);
    }
  }
  if(!hypotheses.size)return;
  // Match neighborhood scale to native resolution AND compact observed
  // source-core geometry. Nearest-neighbor copies turn a density texel
  // into a plateau; a fixed tiny window cannot see the adjacent density
  // levels. A bounded local cell size (≤16 px) never licenses a global
  // fit across a separate region, and a larger flat interior still fails.
  const base=Math.max(2,Math.min(8,Math.ceil(Math.max(w,h)/256)*2));
  const cellSize=(id:number)=>Math.min(16,2**Math.ceil(Math.log2(Math.max(base,Math.sqrt(Math.max(1,regions.candidates[id].largestComponent))))));
  const groups:{anchorIndex:number;ids:number[];size:number}[]=[];
  for(const [anchorIndex,ids] of hypotheses){
    const bySize=new Map<number,number[]>();for(const id of ids){const size=cellSize(id),old=bySize.get(size)??[];old.push(id);bySize.set(size,old);}
    for(const [size,ids] of bySize)groups.push({anchorIndex,ids,size});
  }
  if(groups.length*n>MAX_PARENT_WORK)return;
  for(let p=0;p<n;p++){const id=regions.labels[p];if(targets.has(id))stats[id].points.push(p);}
  const proofs=new Map<number,V3DensityEvidence[]>();
  const densityMask=new Int16Array(n).fill(-1),densityMix=new Uint8Array(n);
  for(const {anchorIndex,ids,size} of groups){
    const grid=makeGrid(data,w,h,regions,anchorIndex,size),parent=regions.candidates[anchorIndex].rgb,den=norm2(parent);
    const tol2=sq(Math.max(5,Math.min(11,Math.sqrt(den)*.04)));
    const small=new Map<number,Fit|null>(),large=new Map<number,Fit|null>();
    const get=(map:Map<number,Fit|null>,cx:number,cy:number,radius:number)=>{
      const k=cy*grid.width+cx;if(!map.has(k))map.set(k,fit(grid,cx,cy,radius)??null);return map.get(k);
    };
    const localProof=(p:number,a:number,t:number):readonly [Fit,Fit]|undefined=>{
      const cx=Math.floor((p%w)/size),cy=Math.floor(Math.floor(p/w)/size);
      // Both shifted/nested rectangles still contain the original pixel.
      // Along an image edge or neighboring incompatible pigment, a
      // symmetric window can be truncated or mostly foreign. Search a
      // deterministic set of one-cell shifts, not arbitrary remote fits.
      for(const [dx,dy] of SHIFTS){
        const xx=cx+dx,yy=cy+dy;if(xx<0||xx>=grid.width||yy<0||yy>=grid.height)continue;
        const f=get(small,xx,yy,1);if(!f||!pixelFits(f,a,t))continue;
        const g=get(large,xx,yy,2);if(!g||!pixelFits(g,a,t))continue;
        return [f,g];
      }
      return;
    };
    const locallyProved:number[]=[];
    for(const candidateIndex of ids){
      const points=stats[candidateIndex].points;let all=true,minAlphaSpan=1,minCorrelation=1,minLocalAnchorCount=Infinity;
      for(const p of points){
        const i=p*4,a=data[i+3]/255,{t,error2}=ray(data[i],data[i+1],data[i+2],parent,den);
        if(error2>tol2||t<a-.07||t<.12||t>=.96||a<.15||a>=.94){all=false;break;}
        const local=localProof(p,a,t);
        if(!local){all=false;break;}
        const [f,g]=local;
        minAlphaSpan=Math.min(minAlphaSpan,f.span,g.span);minCorrelation=Math.min(minCorrelation,f.correlation,g.correlation);minLocalAnchorCount=Math.min(minLocalAnchorCount,f.anchors,g.anchors);
      }
      if(all){
        const evidence:V3DensityEvidence={candidateIndex,anchorIndex,pixels:points.length,minAlphaSpan,minCorrelation,minLocalAnchorCount,smallScale:size*3,largeScale:size*5};
        const old=proofs.get(candidateIndex)??[];old.push(evidence);proofs.set(candidateIndex,old);locallyProved.push(candidateIndex);
      }
    }
    if(locallyProved.length){
      // Cover *only* previously unlabelled pixels in the neighborhood of
      // an actually proposed density mode. The same two-scale raw witness
      // applies, and conflicting possible parents remain unassigned.
      // Existing protected labels are filled only after unique hypotheses
      // are selected, so an unrelated protected spot cannot be overwritten.
      const ts=locallyProved.map(id=>{const c=regions.candidates[id].rgb;return ray(c[0],c[1],c[2],parent,den).t;});
      const low=Math.min(...ts)-.09,high=Math.max(...ts)+.09;
      for(let p=0;p<n;p++){
        if(regions.labels[p]>=0||densityMask[p]===-2)continue;
        const i=p*4,a=data[i+3]/255;if(a<.15||a>=.94)continue;
        const {t,error2}=ray(data[i],data[i+1],data[i+2],parent,den);
        if(t<low||t>high||error2>tol2||t<a-.07||t<.12||t>=.96||!localProof(p,a,t))continue;
        if(densityMask[p]>=0&&densityMask[p]!==anchorIndex){densityMask[p]=-2;densityMix[p]=0;continue;}
        densityMask[p]=anchorIndex;densityMix[p]=Math.round(255*Math.max(0,Math.min(1,1-t)));
      }
    }
  }
  const evidence=[...proofs.values()].filter(items=>items.length===1).map(items=>items[0]).sort((a,b)=>a.candidateIndex-b.candidateIndex);
  if(!evidence.length)return;
  const removedIds=new Set(evidence.map(e=>e.candidateIndex)),sourceToCandidate=Int16Array.from({length:count},(_,i)=>i),labels=regions.labels.slice();
  const retainedT=new Map<number,number[]>();
  for(const e of evidence){
    const parent=regions.candidates[e.anchorIndex].rgb,c=regions.candidates[e.candidateIndex].rgb,ts=retainedT.get(e.anchorIndex)??[];
    ts.push(ray(c[0],c[1],c[2],parent,norm2(parent)).t);retainedT.set(e.anchorIndex,ts);
  }
  for(let p=0;p<n;p++)if(densityMask[p]!==-1){
    const ts=retainedT.get(densityMask[p]),t=1-densityMix[p]/255;
    if(!ts?.some(v=>Math.abs(v-t)<=.095)){densityMask[p]=-1;densityMix[p]=0;}
  }
  for(const e of evidence){
    sourceToCandidate[e.candidateIndex]=-1;
    const parent=regions.candidates[e.anchorIndex].rgb,den=norm2(parent);
    for(const p of stats[e.candidateIndex].points){
      const i=p*4,{t}=ray(data[i],data[i+1],data[i+2],parent,den);
      densityMask[p]=e.anchorIndex;densityMix[p]=Math.round(255*Math.max(0,Math.min(1,1-t)));
    }
  }
  let stableWeight=regions.stableWeight;
  for(let p=0;p<n;p++)if(removedIds.has(labels[p])){labels[p]=-1;stableWeight-=data[p*4+3]/255;}
  const candidates=regions.candidates.map((c,i)=>removedIds.has(i)?{...c,protected:false}:c);
  return {regions:{...regions,candidates,labels,stableWeight:Math.max(0,stableWeight)},removed:evidence.map(e=>regions.candidates[e.candidateIndex].rgb),evidence,sourceToCandidate,densityMask,densityMix};
}
