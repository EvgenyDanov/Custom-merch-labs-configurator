import {screenRgbToLabD50} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';
import type {V2Rgb,V2Regions} from './screenV2Regions';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V3SimplexProjection {
  method:'segment-rgb'|'triangle-rgb';
  /** Nonnegative barycentric coordinates, in endpoint order. */
  weights:number[];
  fittedRgb:V2Rgb;
  rgbDistance:number;
  deltaE:number;
}
export interface V3SimplexHypothesis {
  candidateIndex:number;
  candidateRgb:V2Rgb;
  endpointIndices:number[];
  endpointRgbs:V2Rgb[];
  projection:V3SimplexProjection;
  sampleCount:number;
  supportedSamples:number;
  compactPatches:number;
  separatedPatches:number;
  interleavedPatches:number;
  spatiallySupported:boolean;
  decision:'ambiguous'|'preserve';
}
export interface V3SimplexDiagnostic {
  hypotheses:V3SimplexHypothesis[];
  /** Reference colors only. A nonempty array permits review, NOT a lower physical count. */
  ambiguousDependent:V2Rgb[];
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,MAX_SAMPLES=96,MAX_LOCAL_ENDPOINTS=8,MAX_COMBINATIONS_PER_CANDIDATE=384;
const dot=(a:V2Rgb,b:V2Rgb)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const minus=(a:V2Rgb,b:V2Rgb):V2Rgb=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const distance=(a:V2Rgb,b:V2Rgb)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const maxDiff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const rgbAt=(data:Pixels,p:number):V2Rgb=>[data[p*4],data[p*4+1],data[p*4+2]];
const colorKey=(a:V2Rgb)=>(a[0]*256+a[1])*256+a[2];
const validColor=(a:V2Rgb)=>Array.isArray(a)&&a.length===3&&a.every(x=>Number.isFinite(x)&&x>=0&&x<=255);
const clamp=(t:number)=>Math.max(0,Math.min(1,t));
const de=(a:V2Rgb,b:V2Rgb)=>screenDeltaE2000(screenRgbToLabD50(a),screenRgbToLabD50(b));

function segmentWeights(p:V2Rgb,a:V2Rgb,b:V2Rgb):number[]|undefined {
  const ab=minus(b,a),den=dot(ab,ab);if(den<1e-8)return undefined;
  const t=clamp(dot(minus(p,a),ab)/den);return [1-t,t];
}
function blend(weights:readonly number[],colors:readonly V2Rgb[]):V2Rgb {
  return [0,1,2].map(channel=>weights.reduce((sum,v,i)=>sum+v*colors[i][channel],0)) as unknown as V2Rgb;
}
/** An independent implementation of Euclidean projection onto a segment or
 * closed triangle. For non-collinear triangles the Gram system gives the
 * orthogonal barycentric coordinates; if outside, the nearest closed edge
 * gives the constrained solution. This is geometry in display RGB, inspired
 * by RGBXY-style color and position mixtures, NOT a calibrated ink mixture. */
export function projectV3Simplex(rgb:V2Rgb,endpoints:readonly V2Rgb[]):V3SimplexProjection|undefined {
  if(!validColor(rgb)||endpoints.length<2||endpoints.length>3||!endpoints.every(validColor))return undefined;
  let weights:number[]|undefined;
  if(endpoints.length===2)weights=segmentWeights(rgb,endpoints[0],endpoints[1]);
  else {
    const [a,b,c]=endpoints,u=minus(b,a),v=minus(c,a),d=minus(rgb,a),uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),du=dot(d,u),dv=dot(d,v),det=uu*vv-uv*uv;
    if(det>1e-8&&det>uu*vv*1e-8){
      const s=(vv*du-uv*dv)/det,t=(uu*dv-uv*du)/det,r=1-s-t;
      if(s>=-1e-10&&t>=-1e-10&&r>=-1e-10){weights=[Math.max(0,r),Math.max(0,s),Math.max(0,t)];const total=weights.reduce((sum,n)=>sum+n,0);weights=weights.map(n=>n/total);}
    }
    if(!weights){
      // Closest point to a closed simplex outside its interior lies on an
      // edge. This also handles degenerate/collinear three-anchor triangles.
      let best=Infinity;
      for(const [i,j] of [[0,1],[0,2],[1,2]]){
        const q=segmentWeights(rgb,endpoints[i],endpoints[j]);if(!q)continue;
        const candidate=[0,0,0];candidate[i]=q[0];candidate[j]=q[1];const error=distance(rgb,blend(candidate,endpoints));
        if(error<best){best=error;weights=candidate;}
      }
    }
  }
  if(!weights)return undefined;
  const fittedRgb=blend(weights,endpoints);
  return {method:endpoints.length===2?'segment-rgb':'triangle-rgb',weights,fittedRgb,rgbDistance:distance(rgb,fittedRgb),deltaE:de(rgb,fittedRgb)};
}
interface Obs {id:number;count:number;sectorMask:number;sumX:number;sumY:number}
interface LocalWitness {axis:number;interleaved:boolean}
interface Proposal {endpointIndices:number[];projection:V3SimplexProjection;seen:Map<number,LocalWitness>}
const bitCount=(mask:number)=>{let n=0;while(mask){mask&=mask-1;n++;}return n;};
function witness(anchors:readonly Obs[],r:number):LocalWitness|undefined {
  // Every endpoint must have several actual local source samples and at
  // least two directional sectors. A faraway global palette corner cannot
  // qualify. The position space is never inferred from colour-space alone.
  if(anchors.some(a=>a.count<3||bitCount(a.sectorMask)<2))return undefined;
  const angles=anchors.map(a=>Math.atan2(a.sumY/a.count,a.sumX/a.count)).sort((a,b)=>a-b);
  let sectors=0;for(const a of anchors)sectors|=a.sectorMask;
  if(bitCount(sectors)<4)return undefined;
  if(anchors.length===2){
    const [a,b]=anchors;
    let opposing=false;for(let k=0;k<8;k++)if((a.sectorMask&(1<<k))&&(b.sectorMask&(1<<((k+4)%8))))opposing=true;
    if(!opposing)return undefined;
    const dx=a.sumX/a.count-b.sumX/b.count,dy=a.sumY/a.count-b.sumY/b.count,axis=Math.hypot(dx,dy)<r*.2?-1:(Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%4;
    return {axis,interleaved:bitCount(a.sectorMask&b.sectorMask)>=3||axis<0};
  }
  // A true local 3-way texture surrounds the target with different
  // observed endpoint directions. If all 3 lie on the same side of one
  // boundary (huge distant regions), their hull isn't local evidence.
  let gap=angles[0]+2*Math.PI-angles[angles.length-1];for(let i=1;i<angles.length;i++)gap=Math.max(gap,angles[i]-angles[i-1]);
  let shared=0;for(let k=0;k<8;k++)if(anchors.filter(a=>a.sectorMask&(1<<k)).length>=2)shared++;
  if(gap>Math.PI*1.1&&shared<3)return undefined;
  return {axis:-1,interleaved:true};
}

/** Spatially grounded mixture diagnostic only. Candidate/source palette and
 * alpha remain immutable, including exact regions, thin lines and accents.
 * Barycentric fits alone never remove a candidate or certify form count. */
export function diagnoseV3Simplex(data:Pixels,w:number,h:number,regions:V2Regions):V3SimplexDiagnostic {
  const empty:V3SimplexDiagnostic={hypotheses:[],ambiguousDependent:[]},n=w*h;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>MAX_PIXELS||data.length!==n*4||regions.labels.length!==n||regions.overflow||regions.candidates.length>MAX_PALETTE||!regions.candidates.every(c=>validColor(c.rgb)))return empty;
  const ids=regions.candidates.flatMap((c,i)=>c.protected?[i]:[]);if(ids.length<3)return empty;
  const labs=regions.candidates.map(c=>screenRgbToLabD50(c.rgb));
  const pairDE=labs.map((a,i)=>labs.map((b,j)=>i===j?0:screenDeltaE2000(a,b)));
  const counts=new Uint32Array(regions.candidates.length),seen=new Uint32Array(counts.length),samples=regions.candidates.map(()=>[] as number[]);
  const eligible=regions.candidates.map(c=>c.protected&&c.kind==='region'&&Math.max(...c.rgb)>16&&!(Math.min(...c.rgb)>=240&&Math.max(...c.rgb)-Math.min(...c.rgb)<=5));
  for(let p=0;p<n;p++){const id=regions.labels[p];if(id>=0&&eligible[id]&&data[p*4+3]>=240)counts[id]++;}
  for(let p=0;p<n;p++){const id=regions.labels[p];if(id<0||!eligible[id]||counts[id]<12||data[p*4+3]<240)continue;const step=Math.max(1,Math.ceil(counts[id]/MAX_SAMPLES));if(seen[id]++%step===Math.floor(step/2))samples[id].push(p);}
  const exact=new Map<number,number>();for(const i of ids)exact.set(colorKey(regions.candidates[i].rgb),i);
  const ownerAt=(p:number):number=>{
    if(data[p*4+3]<240)return -1;
    const rgb=rgbAt(data,p),own=exact.get(colorKey(rgb));if(own!==undefined)return own;
    const id=regions.labels[p];if(id>=0&&regions.candidates[id]?.protected&&maxDiff(rgb,regions.candidates[id].rgb)<=10)return id;
    return -1;
  };
  const matches=(p:number,id:number)=>{if(data[p*4+3]<240)return false;const owner=ownerAt(p);return owner>=0?owner===id:maxDiff(rgbAt(data,p),regions.candidates[id].rgb)<=5;};
  const baseRadius=Math.min(10,Math.max(4,Math.ceil(Math.max(w,h)/128)));
  let componentBudget=4*n;
  // Search compact texture hypotheses first. Work budgets are not colour
  // counts; they only limit best-effort diagnostic computation.
  for(const id of ids.sort((a,b)=>regions.candidates[a].largestComponent-regions.candidates[b].largestComponent||a-b)){
    const points=samples[id];if(points.length<12)continue;
    const c=regions.candidates[id],radius=Math.min(36,Math.max(baseRadius,Math.ceil(Math.sqrt(c.largestComponent)*1.5)));
    const cache=new Map<string,Proposal|null>();
    for(const p of points){
      const x=p%w,y=Math.floor(p/w),observed=new Map<number,Obs>(),step=Math.max(1,Math.floor(radius/6));
      for(let dy=-radius;dy<=radius;dy+=step)for(let dx=-radius;dx<=radius;dx+=step){
        if(Math.max(Math.abs(dx),Math.abs(dy))<radius*.24||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
        const j=ownerAt((y+dy)*w+x+dx);if(j<0||j===id||pairDE[id][j]<5)continue;
        const a=observed.get(j)??{id:j,count:0,sectorMask:0,sumX:0,sumY:0};a.count++;a.sumX+=dx;a.sumY+=dy;a.sectorMask|=1<<((Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%8);observed.set(j,a);
      }
      const anchors=[...observed.values()].filter(a=>a.count>=3&&bitCount(a.sectorMask)>=2).sort((a,b)=>b.count-a.count||a.id-b.id).slice(0,MAX_LOCAL_ENDPOINTS);
      function consider(vertices:Obs[]){
        const support=witness(vertices,radius);if(!support)return;
        const endpointIndices=vertices.map(v=>v.id).sort((a,b)=>a-b),key=endpointIndices.join('/');
        let proposal=cache.get(key);
        if(proposal===undefined){
          if(cache.size>=MAX_COMBINATIONS_PER_CANDIDATE)return;
          // Distinct anchors and an interior solution, not a nearly
          // degenerate triangle or adding a zero-contribution extra ink.
          const separated=endpointIndices.every((a,k)=>endpointIndices.slice(k+1).every(b=>pairDE[a][b]>=10));
          const projection=separated?projectV3Simplex(c.rgb,endpointIndices.map(j=>regions.candidates[j].rgb)):undefined;
          proposal=projection&&projection.weights.every(v=>v>=.08)&&projection.rgbDistance<=9&&projection.deltaE<=3.5?{endpointIndices,projection,seen:new Map()}:null;
          cache.set(key,proposal);
        }
        if(proposal)proposal.seen.set(p,support);
      }
      for(let a=0;a<anchors.length;a++)for(let b=a+1;b<anchors.length;b++){
        consider([anchors[a],anchors[b]]);
        for(let d=b+1;d<anchors.length;d++)consider([anchors[a],anchors[b],anchors[d]]);
      }
    }
    const proposals=[...cache.values()].flatMap(p=>p?[p]:[]).filter(p=>p.seen.size>=3)
      .sort((a,b)=>b.seen.size-a.seen.size||a.projection.deltaE-b.projection.deltaE||a.endpointIndices.length-b.endpointIndices.length).slice(0,4);
    if(!proposals.length)continue;
    // Same candidate's source pixels can establish a broad independent
    // authored region. Flood every sampled component before considering
    // review, including the samples which lacked a local simplex fit.
    let coherent=true;
    const components=new Map<number,{id:number;centerX:number;centerY:number;size:number}>();
    if(componentBudget>=n){
      componentBudget-=n;coherent=false;
      const labels=new Int32Array(n),queue=new Int32Array(n);let next=0;
      for(const p of points){
        if(!labels[p]){
          next++;let head=0,tail=0,x0=w,x1=-1,y0=h,y1=-1;
          queue[tail++]=p;labels[p]=next;
          while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
            const visit=(v:number)=>{if(!labels[v]&&matches(v,id)){labels[v]=next;queue[tail++]=v;}};
            if(x>0)visit(q-1);if(x+1<w)visit(q+1);if(y>0)visit(q-w);if(y+1<h)visit(q+w);
          }
          const cw=x1-x0+1,ch=y1-y0+1,size=Math.max(cw,ch);
          if(size>Math.max(16,radius*2)||size>Math.min(cw,ch)*4||tail<cw*ch*.33){coherent=true;break;}
          const info={id:next,centerX:(x0+x1)/2,centerY:(y0+y1)/2,size};
          components.set(next,info);
        }
        const info=components.get(labels[p]);if(info)components.set(-p-1,info);
      }
    }
    let ambiguous=false;
    for(const proposal of proposals){
      const distinct=new Map<number,{centerX:number;centerY:number;size:number;proof:LocalWitness}>();
      for(const [p,proof] of proposal.seen){const info=components.get(-p-1);if(info){const old=distinct.get(info.id);if(!old||proof.interleaved&&!old.proof.interleaved)distinct.set(info.id,{...info,proof});}}
      const locations:{centerX:number;centerY:number;size:number}[]=[],axes=new Set<number>();let interleavedPatches=0;
      for(const info of distinct.values()){
        if(info.proof.interleaved)interleavedPatches++;if(info.proof.axis>=0)axes.add(info.proof.axis);
        if(locations.every(q=>Math.hypot(q.centerX-info.centerX,q.centerY-info.centerY)>=Math.max(baseRadius*2,q.size*1.5,info.size*1.5)))locations.push(info);
      }
      const supported=!coherent&&proposal.seen.size>=Math.max(12,points.length*.65)&&distinct.size>=4&&locations.length>=4&&(interleavedPatches>=3||axes.size>=2);
      ambiguous ||= supported;
      empty.hypotheses.push({candidateIndex:id,candidateRgb:c.rgb,endpointIndices:proposal.endpointIndices,endpointRgbs:proposal.endpointIndices.map(j=>regions.candidates[j].rgb),projection:proposal.projection,
        sampleCount:points.length,supportedSamples:proposal.seen.size,compactPatches:distinct.size,separatedPatches:locations.length,interleavedPatches,spatiallySupported:supported,decision:supported?'ambiguous':'preserve'});
    }
    if(ambiguous)empty.ambiguousDependent.push(c.rgb);
  }
  return empty;
}
