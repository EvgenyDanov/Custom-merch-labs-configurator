import {screenDeltaE2000} from './screenAnalysis';
import {screenRgbToLabD50,type ScreenLab} from './screenColorLab';
import {verifyV2Palette,type V2Reconstruction,type V2Masks} from './screenV2Reconstruction';
import type {V2Rgb,V2Regions} from './screenV2Regions';

/** Experimental digital model comparison. RGB-coordinate proximity proposes
 * a hypothesis; actual source-neighborhood evidence, sparse reconstruction,
 * and spatial errors independently check it. Not RGB-to-ink optical physics. */
export interface V3Hypothesis {
  regions:V2Regions;
  removed:V2Rgb[];
  sourceToCandidate?:Int16Array;
  /** Optional independently proposed density assignments, originally indexed.
   * Used only as hypotheses and replayed against raw source/actual neighbors. */
  densityMask?:Int16Array;
  densityMix?:Uint8Array;
}
export interface V3SpatialError {
  coverage:number; p95:number; mean:number; max:number;
  largestResidual:number; residualComponents:number;
  spatialP95:[number,number]; spatialMax:[number,number];
}
export interface V3AnchorEvidence {
  rgb:V2Rgb; labeledPixels:number; witnessedPixels:number;
  densityPixels:number; mixturePixels:number; bridgePixels:number;
  protectedFlatPixels:number; unwitnessedLabeledPixels:number; unwitnessedOtherPixels:number; maxError:number;
  spatialMax:[number,number];
}
export interface V3SelectionResult {
  status:'accepted'|'ambiguous'|'rejected';
  reason:string;
  reconstruction?:V2Reconstruction;
  baseline?:V3SpatialError;
  alternative?:V3SpatialError;
  anchors:V3AnchorEvidence[];
}
type Pixels=Uint8Array|Uint8ClampedArray;
const MAX_PIXELS=1_048_576,MAX_CANDIDATES=32,MAX_WITNESS_PIXELS=300_000,MAX_LOCAL_VISITS=20_000_000;
const sat=(x:number)=>Math.max(0,Math.min(1,x));
const key=(r:V2Rgb)=>r[0]*65536+r[1]*256+r[2];
const rgb=(d:Pixels,p:number):V2Rgb=>[d[p*4],d[p*4+1],d[p*4+2]];
const d2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const code=(r:V2Rgb)=>r.join(',');
const rgbOk=(r:V2Rgb)=>r.length===3&&r.every(v=>Number.isInteger(v)&&v>=0&&v<=255);
const radiusFor=(w:number,h:number)=>Math.min(8,Math.max(3,Math.round(Math.max(w,h)/170)));
const lerp=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>[Math.round(a[0]+(b[0]-a[0])*t),Math.round(a[1]+(b[1]-a[1])*t),Math.round(a[2]+(b[2]-a[2])*t)];
const divide=(a:V2Rgb,t:number):V2Rgb=>[Math.round(a[0]*t),Math.round(a[1]*t),Math.round(a[2]*t)];
function project(p:V2Rgb,a:V2Rgb,b:V2Rgb){
  const dr=b[0]-a[0],dg=b[1]-a[1],db=b[2]-a[2],len=dr*dr+dg*dg+db*db;
  if(len<9)return undefined;
  const t=((p[0]-a[0])*dr+(p[1]-a[1])*dg+(p[2]-a[2])*db)/len;
  const mix=Math.round(sat(t)*255),value=lerp(a,b,mix/255);
  return {t,mix,value,err:d2(p,value)};
}
function errorMetric(){
  const labs=new Map<number,ScreenLab>(),pairs=new Map<number,number>();
  const lab=(c:V2Rgb)=>{const k=key(c),old=labs.get(k);if(old)return old;const v=screenRgbToLabD50(c);if(labs.size<32768)labs.set(k,v);return v;};
  return (a:V2Rgb,b:V2Rgb)=>{const ka=key(a),kb=key(b);if(ka===kb)return 0;const k=Math.min(ka,kb)*16777216+Math.max(ka,kb),cached=pairs.get(k);if(cached!==undefined)return cached;const e=screenDeltaE2000(lab(a),lab(b));if(pairs.size<65536)pairs.set(k,e);return e;};
}
function reconstruct(proof:V2Reconstruction,p:number):V2Rgb|undefined{
  const m=proof.masks;if(!m)return;
  const a=m.primary[p];if(a<0)return;
  const c=proof.palette[a]?.rgb;if(!c)return;
  const b=m.secondary[p],t=m.mix[p]/255;
  return b===-1?c:b===-2?lerp(c,m.background,t):b===-3?divide(c,1-t):proof.palette[b]?lerp(c,proof.palette[b].rgb,t):undefined;
}
const linear=Float64Array.from({length:256},(_,i)=>{const v=i/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
const srgb=(x:number)=>Math.round(sat(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055)*255);
function quantile(hist:Float64Array,mass:number,p=.95){let sum=0;for(let i=0;i<hist.length;i++){sum+=hist[i];if(sum>=mass*p)return i/4;}return 100;}
class BlockSum {
  private sums?:Float64Array;
  private sparse?:Map<number,Float64Array>;
  private cols:number;
  constructor(private w:number,h:number,private size:number,sparse=false){
    this.cols=Math.ceil(w/size);
    if(sparse)this.sparse=new Map();else this.sums=new Float64Array(this.cols*Math.ceil(h/size)*8);
  }
  add(p:number,a:number,src:V2Rgb,model:V2Rgb|undefined){
    const index=Math.floor(Math.floor(p/this.w)/this.size)*this.cols+Math.floor((p%this.w)/this.size);
    let k=index*8,s=this.sums;
    if(this.sparse){k=0;s=this.sparse.get(index);if(!s){s=new Float64Array(8);this.sparse.set(index,s);}}
    s![k]+=a;if(!model)return;
    s![k+1]+=a;for(let i=0;i<3;i++){s![k+2+i]+=linear[src[i]]*a;s![k+5+i]+=linear[model[i]]*a;}
  }
  result(de:(a:V2Rgb,b:V2Rgb)=>number){
    let max=0,total=0;const hist=new Float64Array(401);
    const record=(s:Float64Array,i:number)=>{const m=s[i],v=s[i+1];if(!m)return;
      // Do not let missing pixels cancel signed errors in a blurred average.
      const a:V2Rgb=v?[srgb(s[i+2]/v),srgb(s[i+3]/v),srgb(s[i+4]/v)]:[0,0,0],b:V2Rgb=v?[srgb(s[i+5]/v),srgb(s[i+6]/v),srgb(s[i+7]/v)]:[0,0,0];
      const e=Math.min(100,(v?de(a,b):0)+100*(m-v)/m);max=Math.max(max,e);hist[Math.min(400,Math.ceil(e*4))]+=m;total+=m;
    };
    if(this.sparse){for(const s of this.sparse.values())record(s,0);}else if(this.sums){for(let i=0;i<this.sums.length;i+=8)record(this.sums,i);}
    return {p95:total?quantile(hist,total):100,max};
  }
}
function largestComponent(mask:Uint8Array,w:number,h:number){
  const queue=new Int32Array(mask.length);let largest=0,components=0;
  for(let p=0;p<mask.length;p++)if(mask[p]){
    mask[p]=0;queue[0]=p;components++;let head=0,tail=1;
    const visit=(q:number)=>{if(mask[q]){mask[q]=0;queue[tail++]=q;}};
    while(head<tail){const q=queue[head++],x=q%w;if(x)visit(q-1);if(x+1<w)visit(q+1);if(q>=w)visit(q-w);if(q+w<mask.length)visit(q+w);}
    largest=Math.max(largest,tail);
  }return {largest,components};
}
function spatialErrors(data:Pixels,w:number,h:number,proof:V2Reconstruction,de:(a:V2Rgb,b:V2Rgb)=>number):V3SpatialError{
  const size=Math.max(2,Math.round(Math.max(w,h)/256)),blocks=[new BlockSum(w,h,size),new BlockSum(w,h,size*3)];
  const hist=new Float64Array(401),mask=new Uint8Array(w*h);let mass=0,covered=0,mean=0,max=0;
  for(let p=0;p<w*h;p++){const alpha=data[p*4+3]/255;if(!alpha)continue;
    const s=rgb(data,p),model=reconstruct(proof,p),e=model?de(s,model)*alpha:100;
    mass+=alpha;if(model)covered+=alpha;
    hist[Math.min(400,Math.ceil(e*4))]+=alpha;mean+=e*alpha;max=Math.max(max,e);if(e>7)mask[p]=1;
    for(const block of blocks)block.add(p,alpha,s,model);
  }
  const low=blocks[0].result(de),high=blocks[1].result(de);
  const cc=largestComponent(mask,w,h);
  return {coverage:mass?100*covered/mass:0,p95:mass?quantile(hist,mass):100,mean:mass?mean/mass:100,max,largestResidual:cc.largest,residualComponents:cc.components,spatialP95:[low.p95,high.p95],spatialMax:[low.max,high.max]};
}

/** Input provenance: retained anchors survive injectively, and removing a
 * candidate does not create fictitious seed labels. The proposal is never
 * permitted to erase a line, isolated accent, white or black reference. */
function mappingFor(original:V2Regions,hyp:V3Hypothesis,n:number){
  if(original.labels.length!==n||hyp.regions.labels.length!==n||original.candidates.length>MAX_CANDIDATES||hyp.regions.candidates.length>MAX_CANDIDATES||original.overflow||hyp.regions.overflow)return;
  const src=original.candidates,dst=hyp.regions.candidates;if(!src.every(c=>rgbOk(c.rgb))||!dst.every(c=>rgbOk(c.rgb)))return;
  const removed=new Set(hyp.removed.map(code)),map=new Int16Array(src.length).fill(-1),used=new Set<number>(),removedIds:number[]=[];
  if(hyp.sourceToCandidate&&hyp.sourceToCandidate.length!==src.length)return;
  for(let i=0;i<src.length;i++){
    const c=src[i];if(!c.protected)continue;
    if(removed.has(code(c.rgb))){
      if(hyp.sourceToCandidate&&hyp.sourceToCandidate[i]!==-1||c.kind!=='region'||Math.max(...c.rgb)<=16||Math.min(...c.rgb)>=240&&Math.max(...c.rgb)-Math.min(...c.rgb)<=5)return;
      removedIds.push(i);continue;
    }
    const j=hyp.sourceToCandidate?hyp.sourceToCandidate[i]:dst.findIndex((a,k)=>a.protected&&!used.has(k)&&code(a.rgb)===code(c.rgb));
    if(j<0||used.has(j)||!dst[j]?.protected||code(c.rgb)!==code(dst[j].rgb))return;
    used.add(j);map[i]=j;
  }
  if(!removedIds.length||removedIds.length!==removed.size||dst.some((c,i)=>c.protected&&!used.has(i))||!used.size)return;
  for(let p=0;p<n;p++){
    const a=original.labels[p],b=hyp.regions.labels[p];if(a>=src.length||b>=dst.length||a< -1||b< -1)return;
    if(a>=0&&src[a].protected){if(b!==map[a])return;}else if(b>=0&&dst[b].protected)return;
  }
  return {map,removedIds};
}
const dirs=[[1,0],[0,1],[1,1],[1,-1],[-1,0],[0,-1],[-1,-1],[-1,1]] as const;
interface Fit {a:number;b:number;mix:number;value:V2Rgb;kind:'density'|'mixture'|'bridge';error:number}
interface Endpoint {candidate:number;palette:number;rgb:V2Rgb}
function localDensity(data:Pixels,w:number,h:number,p:number,original:V2Regions,end:Endpoint,radius:number){
  const c=end.rgb,a=data[p*4+3]/255,s=rgb(data,p),norm=c[0]*c[0]+c[1]*c[1]+c[2]*c[2];
  if(a<.10||a>=.96||norm<625)return;
  const t=(s[0]*c[0]+s[1]*c[1]+s[2]*c[2])/norm;
  if(t<a-.06||t>.97||t<.08||d2(s,divide(c,t))>10**2)return;
  const x=p%w,y=Math.floor(p/w);let count=0,xsum=0,ysum=0,xxsum=0,yysum=0,xysum=0,lo=1,hi=0,strong=0,opposed=0,anchor=0;
  for(let yy=Math.max(0,y-radius);yy<=Math.min(h-1,y+radius);yy++)for(let xx=Math.max(0,x-radius);xx<=Math.min(w-1,x+radius);xx++){
    const q=yy*w+xx,alpha=data[q*4+3]/255;if(q===p||alpha<.08)continue;
    const i=q*4,r=data[i],g=data[i+1],b=data[i+2],tq=(r*c[0]+g*c[1]+b*c[2])/norm;
    if(tq<alpha-.06||tq>1.035||(r-Math.round(c[0]*tq))**2+(g-Math.round(c[1]*tq))**2+(b-Math.round(c[2]*tq))**2>100)continue;
    count++;xsum+=alpha;ysum+=tq;xxsum+=alpha*alpha;yysum+=tq*tq;xysum+=alpha*tq;lo=Math.min(lo,alpha);hi=Math.max(hi,alpha);
    if(alpha>=.92&&tq>=.9&&original.labels[q]===end.candidate)anchor++;
    if(Math.abs(alpha-a)>.075&&Math.abs(tq-t)>.045){if((alpha-a)*(tq-t)>0)strong++;else opposed++;}
  }
  const vx=count*xxsum-xsum*xsum,vy=count*yysum-ysum*ysum,cv=count*xysum-xsum*ysum;
  if(count<8||hi-lo<.20||anchor<1||strong<3||opposed>0||vx<=1e-8||vy<=1e-8||cv/Math.sqrt(vx*vy)<.88||cv/vx<.3)return;
  return t;
}
/** Prove progression along actual source samples along a ray. A flat
 * third stroke between two inks is not a continuous source trajectory. */
function rayBridge(data:Pixels,w:number,h:number,p:number,original:V2Regions,end:Endpoint,radius:number){
  const s=rgb(data,p),x=p%w,y=Math.floor(p/w),alpha=data[p*4+3];
  for(const [dx,dy] of dirs){
    let last=0,levels=0,anchor=false;
    for(let d=1;d<=radius;d++){
      const xx=x+d*dx,yy=y+d*dy;if(xx<0||xx>=w||yy<0||yy>=h)break;
      const q=yy*w+xx;if(data[q*4+3]<128||Math.abs(data[q*4+3]-alpha)>30)break;
      const c=rgb(data,q),fit=project(c,s,end.rgb);if(!fit||fit.t<-.12||fit.t>1.12||fit.err>9**2||fit.t<last-.14)break;
      if(fit.t>last+.12&&fit.t<.88)levels++;
      if(original.labels[q]===end.candidate&&fit.t>=.8){anchor=true;break;}
      if(fit.t-last>.65)break;last=Math.max(last,fit.t);
    }
    if(anchor&&levels>=2)return true;
  }return false;
}
function endpointSupport(data:Pixels,w:number,h:number,p:number,org:V2Regions,a:Endpoint,b:Endpoint,radius:number){
  const x=p%w,y=Math.floor(p/w),start=rgb(data,p),alpha=data[p*4+3];
  let ax=0,ay=0,bx=0,by=0,na=0,nb=0,levels=0,varied=0,valid=0,minT=1,maxT=0;
  for(let yy=Math.max(0,y-radius);yy<=Math.min(h-1,y+radius);yy++)for(let xx=Math.max(0,x-radius);xx<=Math.min(w-1,x+radius);xx++){
    const q=yy*w+xx;if(q===p||data[q*4+3]<128||Math.abs(data[q*4+3]-alpha)>35)continue;
    const c=rgb(data,q),fit=project(c,a.rgb,b.rgb);if(!fit||fit.err>12**2||fit.t<-.12||fit.t>1.12)continue;
    if(org.labels[q]===a.candidate&&fit.t<=.16){na++;ax+=xx-x;ay+=yy-y;}
    if(org.labels[q]===b.candidate&&fit.t>=.84){nb++;bx+=xx-x;by+=yy-y;}
    if(fit.t>.10&&fit.t<.90&&d2(c,start)>3**2){levels|=1<<Math.min(7,Math.floor(fit.t*8));varied++;minT=Math.min(minT,fit.t);maxT=Math.max(maxT,fit.t);}valid++;
  }
  let bins=0;for(let k=levels;k;k&=k-1)bins++;
  const oppose=na>0&&nb>0&&((ax/na)*(bx/nb)+(ay/na)*(by/nb)<-.25);
  // The actual source must have a broad range of intermediate samples, not
  // just the two ink islands and a uniform third tone dependent on palette.
  return na>=2&&nb>=2&&valid>=10&&bins>=2&&varied>=3&&maxT-minT>=.15&&
    (oppose||na>=4&&nb>=4&&bins>=3);
}
function exactFlat(data:Pixels,w:number,h:number,p:number){
  const x=p%w,y=Math.floor(p/w),i=p*4;if(x<1||y<1||x+1>=w||y+1>=h||data[i+3]<240)return false;
  for(let yy=y-1;yy<=y+1;yy++)for(let xx=x-1;xx<=x+1;xx++){const j=(yy*w+xx)*4;if(data[j+3]<240||data[j]!==data[i]||data[j+1]!==data[i+1]||data[j+2]!==data[i+2])return false;}
  return true;
}

/** Independently validate a single alternative. Bounded exhaustive source
 * label validation; if budget/geometry/fidelity is inconclusive, no lower
 * physical count is granted. All source/label/mask inputs remain immutable. */
export function validateV3Hypothesis(data:Pixels,w:number,h:number,original:V2Regions,hypothesis:V3Hypothesis,fabricHex:string,originalProof?:V2Reconstruction):V3SelectionResult {
  const anchors:V3AnchorEvidence[]=[];
  const fail=(status:V3SelectionResult['status'],reason:string):V3SelectionResult=>({status,reason,anchors});
  const n=w*h;if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>MAX_PIXELS||data.length!==n*4||!/^#[0-9a-f]{6}$/i.test(fabricHex))return fail('rejected','Invalid image or fabric.');
  if(hypothesis.densityMask&&hypothesis.densityMask.length!==n||hypothesis.densityMix&&hypothesis.densityMix.length!==n||!!hypothesis.densityMask!==!!hypothesis.densityMix)return fail('rejected','Invalid density proposal dimensions.');
  const mapping=mappingFor(original,hypothesis,n);if(!mapping)return fail('rejected','Independent source anchors do not map one-to-one, or proposal creates evidence.');
  const {map,removedIds}=mapping,removed=new Set(removedIds),de=errorMetric();
  const initial=originalProof??verifyV2Palette(data,w,h,original,fabricHex),alternative=verifyV2Palette(data,w,h,hypothesis.regions,fabricHex);
  if(!initial.masks||!alternative.masks)return fail('ambiguous','No full image proof is available.');
  const paletteMap=new Int16Array(hypothesis.regions.candidates.length).fill(-1);let index=0;
  for(let i=0;i<hypothesis.regions.candidates.length;i++)if(hypothesis.regions.candidates[i].protected)paletteMap[i]=index++;
  const endpoints:Endpoint[]=original.candidates.flatMap((c,i)=>map[i]>=0?[{candidate:i,palette:paletteMap[map[i]],rgb:c.rgb}]:[]);
  const oldPalette=new Map<number,number>();
  for(let i=0;i<initial.palette.length;i++){const c=original.candidates.findIndex(a=>a.protected&&code(a.rgb)===code(initial.palette[i].rgb));if(c>=0)oldPalette.set(i,c);}
  const initialMasks=initial.masks,baseMasks=alternative.masks;
  const masks:V2Masks={primary:baseMasks.primary.slice(),secondary:baseMasks.secondary.slice(),mix:baseMasks.mix.slice(),background:baseMasks.background};
  const proof:V2Reconstruction={...alternative,masks};
  const unit=Math.max(2,Math.round(Math.max(w,h)/256));
  const statistics=new Map<number,{entry:V3AnchorEvidence;blocks:[BlockSum,BlockSum]}>();
  for(const id of removedIds){const entry:V3AnchorEvidence={rgb:original.candidates[id].rgb,labeledPixels:0,witnessedPixels:0,densityPixels:0,mixturePixels:0,bridgePixels:0,protectedFlatPixels:0,unwitnessedLabeledPixels:0,unwitnessedOtherPixels:0,maxError:0,spatialMax:[0,0]};anchors.push(entry);statistics.set(id,{entry,blocks:[new BlockSum(w,h,unit,true),new BlockSum(w,h,unit*3,true)]});}
  const radius=radiusFor(w,h);let witnessCount=0,patched=0,work=0,exhausted=false;
  const endpointByOriginal=new Map(endpoints.map(e=>[e.candidate,e]));
  const spend=(n:number)=>{work+=n;if(work>MAX_LOCAL_VISITS){exhausted=true;return false;}return true;};
  const neighborhood=(r:number)=>(r*2+1)**2;
  // RGB geometry generates only a bounded set of candidate hypotheses; the
  // expensive source witness does not enumerate every possible palette pair
  // for every pixel. A far, same-ray dense ink remains eligible even when
  // many unrelated darker swatches are closer in Euclidean RGB.
  const plans=new Map<number,{bridges:Endpoint[];density:Endpoint[];pairs:{a:Endpoint;b:Endpoint;e:number}[]}>();
  for(const id of removedIds){
    const c=original.candidates[id].rgb;
    const bridges=endpoints.filter(e=>de(c,e.rgb)<=5).sort((a,b)=>d2(c,a.rgb)-d2(c,b.rgb)).slice(0,4);
    const density=endpoints.flatMap(e=>{
      const k=e.rgb,norm=k[0]*k[0]+k[1]*k[1]+k[2]*k[2];if(norm<625)return [];
      const t=(k[0]*c[0]+k[1]*c[1]+k[2]*c[2])/norm,err=d2(c,divide(k,t));return t>=.04&&t<=.99&&err<=14**2?[{e,err}]:[];
    }).sort((a,b)=>a.err-b.err).slice(0,4).map(v=>v.e);
    const pairs:{a:Endpoint;b:Endpoint;e:number}[]=[];
    for(let i=0;i<endpoints.length;i++)for(let j=i+1;j<endpoints.length;j++){
      const a=endpoints[i],b=endpoints[j];if(d2(a.rgb,b.rgb)<20**2)continue;
      const f=project(c,a.rgb,b.rgb);if(!f||f.t<.03||f.t>.97||f.err>16**2)continue;
      const e=de(c,f.value);if(e<=7)pairs.push({a,b,e});
    }
    pairs.sort((a,b)=>a.e-b.e);plans.set(id,{bridges,density,pairs:pairs.slice(0,6)});
  }
  const adaptedRadius=(id:number)=>Math.max(radius,Math.min(14,Math.ceil(Math.sqrt(original.candidates[id]?.largestComponent??0)*.8+3)));
  const densityParentRadius=new Map<number,number>();
  for(const [id,plan] of plans)for(const e of plan.density)densityParentRadius.set(e.candidate,Math.max(densityParentRadius.get(e.candidate)??radius,adaptedRadius(id)));
  const densityParents=endpoints.filter(e=>densityParentRadius.has(e.candidate));
  const densityCache=new Map<string,number|null>();
  // A true replicated texel is a compact connected component of exactly
  // the same RGBA; caching one witnessed source patch is more stable than
  // repeatedly validating grid-aligned fragments after a nearest resize.
  // Its component center-to-edge offset contracts each witness radius,
  // preserving actual local evidence at every replayed source pixel.
  let componentMap:Int32Array|undefined,componentQueue:Int32Array|undefined;
  const components:{center:number;offset:number}[]=[];
  function compactPatch(p:number):{id:number;center:number;offset:number}|undefined{
    componentMap??=new Int32Array(n).fill(-1);componentQueue??=new Int32Array(n);
    const labels=componentMap,queue=componentQueue;
    if(labels[p]>=0)return {id:labels[p],...components[labels[p]]};if(labels[p]===-2)return;
    const next=components.length,pi=p*4,alpha=data[pi+3],r=data[pi],g=data[pi+1],b=data[pi+2];
    const x0=p%w,y0=Math.floor(p/w);let xmin=x0,xmax=x0,ymin=y0,ymax=y0,head=0,tail=1;queue[0]=p;labels[p]=next;
    const visit=(v:number)=>{const j=v*4;if(labels[v]===-1&&data[j]===r&&data[j+1]===g&&data[j+2]===b&&data[j+3]===alpha){labels[v]=next;queue[tail++]=v;}};
    while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);if(x)visit(q-1);if(x+1<w)visit(q+1);if(q>=w)visit(q-w);if(q+w<n)visit(q+w);}
    if(tail<4||xmax-xmin>14||ymax-ymin>14){for(let j=0;j<tail;j++)labels[queue[j]]=-2;return;}
    const cx=(xmin+xmax)/2,cy=(ymin+ymax)/2;let center=p,best=Infinity;
    for(let j=0;j<tail;j++){const q=queue[j],score=(q%w-cx)**2+(Math.floor(q/w)-cy)**2;if(score<best){best=score;center=q;}}
    const x=center%w,y=Math.floor(center/w),offset=Math.max(x-xmin,xmax-x,y-ymin,ymax-y);
    if(offset>8){for(let j=0;j<tail;j++)labels[queue[j]]=-2;return;}
    const patch={center,offset};components.push(patch);return {id:next,...patch};
  }
  const densityAt=(p:number,end:Endpoint,r:number):Fit|undefined=>{
    const s=rgb(data,p),alpha=data[p*4+3]/255;if(alpha<.1||alpha>=.96)return;
    // Morphology-dependent support radius may be larger when native texels
    // were replicated by nearest-neighbor sampling. A broader population is
    // not a looser color/alpha test; both nested witnesses must still pass.
    const patch=compactPatch(p),effective=patch?Math.max(r,patch.offset*2+3):r;
    for(const scale of [...new Set([effective,Math.min(18,effective+Math.max(3,Math.floor(effective*.6))),Math.min(22,effective*2+2)])]){
      const tile=Math.max(1,Math.floor(scale/3)),x=p%w,y=Math.floor(p/w),offset=patch?.offset??tile-1;
      // Identically replicated source pixels may share a witnessed patch only
      // within a small tile: contract radius by maximum tile offset, so
      // every replayed pixel still has the actual local population.
      const cacheKey=patch?`${end.candidate}:${scale}:patch-${patch.id}`:`${end.candidate}:${scale}:${Math.floor(x/tile)},${Math.floor(y/tile)}:${key(s)}:${data[p*4+3]}`;
      let t=densityCache.get(cacheKey);
      if(t===undefined){
        const small=Math.max(radius,scale-offset),large=Math.max(radius*2,scale*2-offset);
        if(!spend(neighborhood(small)))return;
        const center=patch?.center??p;const v=localDensity(data,w,h,center,original,end,small);t=null;
        if(v!==undefined){if(!spend(neighborhood(large)))return;if(localDensity(data,w,h,center,original,end,large)!==undefined)t=v;}
        if(densityCache.size<32768)densityCache.set(cacheKey,t);
      }
      if(t===null||t===undefined)continue;
      const mix=Math.round((1-sat(t))*255),value=divide(end.rgb,1-mix/255),error=de(s,value);
      if(error<=5)return {a:end.palette,b:-3,mix,value,kind:'density',error};
    }
  };
  const bestFit=(p:number,id:number):Fit|undefined=>{
    const s=rgb(data,p),alpha=data[p*4+3]/255;let best:Fit|undefined;
    const consider=(fit:Fit)=>{if(fit.error<=5&&(!best||fit.error<best.error))best=fit;};
    const plan=plans.get(id)!;
    if(alpha<.96){
      const preferred=hypothesis.densityMask?.[p]??-1,endpoint=endpointByOriginal.get(preferred);
      // Even if an external hypothesis nominated an anchor, the independent
      // solver must be color/alpha-consistent with its proposed density.
      if(endpoint){const fit=densityAt(p,endpoint,adaptedRadius(id));if(fit&&Math.abs(fit.mix-hypothesis.densityMix![p])<=3)consider(fit);}
      for(const end of plan.density){if(end===endpoint)continue;const fit=densityAt(p,end,adaptedRadius(id));if(fit)consider(fit);if(exhausted)return;}
    }
    if(alpha>=.50&&!exactFlat(data,w,h,p)){
      // One local noise/codec mode is only safely interchangeable with the
      // retained ink when an actual graded bridge exists, not just ΔE.
      for(const end of plan.bridges){const error=de(s,end.rgb);if(error>3.2)continue;if(!spend(radius*16))return;if(rayBridge(data,w,h,p,original,end,radius*2))consider({a:end.palette,b:-1,mix:0,value:end.rgb,kind:'bridge',error});}
      for(const {a,b} of plan.pairs){
        const fit=project(s,a.rgb,b.rgb);if(!fit||fit.t<.05||fit.t>.95||fit.err>12**2||de(s,fit.value)>5)continue;
        if(!spend(neighborhood(radius*2)))return;
        if(!endpointSupport(data,w,h,p,original,a,b,radius*2))continue;
        consider({a:a.palette,b:b.palette,mix:fit.mix,value:fit.value,kind:'mixture',error:de(s,fit.value)});
      }
    }
    return best;
  };
  // Every original removed label and each originally modeled member of the
  // removed pigment is considered. Tiny unsupported marks cannot disappear
  // under the global image percentile. No sample-subset can certify removal.
  for(let p=0;p<n;p++){
    if(!data[p*4+3])continue;
    const id=original.labels[p],a=oldPalette.get(initialMasks.primary[p]),b=oldPalette.get(initialMasks.secondary[p]);
    const weak=id<0||!original.candidates[id]?.protected;
    const source=removed.has(id)?id:(weak&&a!==undefined&&removed.has(a)?a:weak&&b!==undefined&&removed.has(b)?b:-1);
    if(source<0){
      // Some opacity-correlated pixels were unsettled even before the
      // hierarchy. Replay explicit sparse hypotheses and evaluate other
      // nearby retained density parents only on originally unlabeled,
      // imperfect pixels. No retained authored label is ever changed.
      if(weak&&data[p*4+3]<245&&data[p*4+3]>=26){
        const s=rgb(data,p),alpha=data[p*4+3]/255,current=reconstruct(proof,p),currentError=current?de(s,current):Infinity;
        if(currentError>1.2){
          const suggested=endpointByOriginal.get(hypothesis.densityMask?.[p]??-1);
          const possible:Endpoint[]=[];if(suggested)possible.push(suggested);
          for(const endpoint of densityParents){
            if(endpoint===suggested)continue;
            const c=endpoint.rgb,nn=c[0]*c[0]+c[1]*c[1]+c[2]*c[2];if(nn<625)continue;
            const t=(s[0]*c[0]+s[1]*c[1]+s[2]*c[2])/nn;
            if(t>=alpha-.06&&t<.97&&t>.08&&d2(s,divide(c,t))<=10**2)possible.push(endpoint);
          }
          if(possible.length){
            if(++witnessCount>MAX_WITNESS_PIXELS)return fail('ambiguous','Bounded local validation budget exhausted; no removal certified.');
            let best:Fit|undefined,uncertain=false;
            for(const endpoint of possible.slice(0,4)){
              const r=densityParentRadius.get(endpoint.candidate)??radius,fit=densityAt(p,endpoint,r);
              if(exhausted)return fail('ambiguous','Deterministic local-neighborhood work budget exhausted; no removal certified.');
              if(!fit||endpoint===suggested&&Math.abs(fit.mix-hypothesis.densityMix![p])>3)continue;
              if(!best||fit.error<best.error-1){best=fit;uncertain=false;}else if(Math.abs(fit.error-best.error)<=1&&fit.a!==best.a)uncertain=true;
            }
            if(best&&!uncertain&&best.error+.4<currentError){masks.primary[p]=best.a;masks.secondary[p]=-3;masks.mix[p]=best.mix;patched++;}
          }
        }
      }
      continue;
    }
    if(++witnessCount>MAX_WITNESS_PIXELS)return fail('ambiguous','Bounded local validation budget exhausted; no removal certified.');
    const stats=statistics.get(source)!,entry=stats.entry,s=rgb(data,p),alpha=data[p*4+3]/255;
    if(id===source)entry.labeledPixels++;
    if(exactFlat(data,w,h,p))entry.protectedFlatPixels++;
    const fit=bestFit(p,source);if(exhausted)return fail('ambiguous','Deterministic local-neighborhood work budget exhausted; no removal certified.');if(!fit){if(id===source)entry.unwitnessedLabeledPixels++;else entry.unwitnessedOtherPixels++;entry.maxError=100;for(const block of stats.blocks)block.add(p,alpha,s,undefined);continue;}
    entry.witnessedPixels++;if(fit.kind==='density')entry.densityPixels++;else if(fit.kind==='bridge')entry.bridgePixels++;else entry.mixturePixels++;
    entry.maxError=Math.max(entry.maxError,fit.error);for(const block of stats.blocks)block.add(p,alpha,s,fit.value);
    // Replace only under the independent local certificate. Keep any more
    // accurate accepted V2 assignment only if it represents the same sparse
    // mixture; no unsupported global nearest-fill is substituted.
    if(masks.primary[p]!==fit.a||masks.secondary[p]!==fit.b||masks.mix[p]!==fit.mix){masks.primary[p]=fit.a;masks.secondary[p]=fit.b;masks.mix[p]=fit.mix;patched++;}
  }
  let unsupported=false;
  for(const {entry,blocks} of statistics.values()){
    entry.spatialMax=[blocks[0].result(de).max,blocks[1].result(de).max];
    if(!entry.labeledPixels||entry.protectedFlatPixels>0||entry.maxError>5||entry.witnessedPixels<entry.labeledPixels||entry.spatialMax.some(e=>e>4.5))unsupported=true;
  }
  const baseline=spatialErrors(data,w,h,initial,de),alt=spatialErrors(data,w,h,proof,de);
  const result={anchors,baseline,alternative:alt,reconstruction:proof};
  if(unsupported){proof.accepted=false;proof.reason='Removed source color lacks an exhaustive local mixture/density witness or contains an independent opaque plateau.';return {status:'ambiguous',reason:proof.reason,...result};}
  // Compare identical image metrics at native and two linear-light spatial
  // scales. A global blur cannot license a loss of coherent local color.
  const allowed=Math.max(5,Math.min(64,Math.ceil(original.visibleWeight*.0005)));
  if(alt.coverage<98.5||alt.coverage<baseline.coverage-.4||alt.p95>6||alt.p95>baseline.p95+2||alt.mean>baseline.mean+1.5||alt.largestResidual>allowed||alt.spatialP95.some((e,i)=>e>4.5||e>baseline.spatialP95[i]+2)||alternative.unexplainedAccent&&(alt.coverage<99.999999||alt.max>7)){proof.accepted=false;proof.reason='Alternative fails native/spatial reconstruction or residual guard.';return {status:'ambiguous',reason:proof.reason,...result};}
  // Preserve the model's real measured weights when certified local repairs
  // were needed. Density/background endpoints never become physical inks.
  if(patched){
    let mass=0,density=0,tonal=0,residual=0;const weights=new Float64Array(proof.palette.length);
    for(let p=0;p<n;p++){const alpha=data[p*4+3]/255;if(!alpha)continue;mass+=alpha;const a=masks.primary[p],b=masks.secondary[p];if(a<0){residual+=alpha;continue;}if(b!==-1)tonal+=alpha;if(b===-3)density+=alpha;if(b>=0){const t=masks.mix[p]/255;weights[a]+=alpha*(1-t);weights[b]+=alpha*t;}else weights[a]+=alpha;}
    proof.palette=proof.palette.map((p,i)=>({...p,weight:weights[i]}));proof.modeledCoverage=alt.coverage;proof.p95Error=alt.p95;proof.maxError=alt.max;proof.residualWeight=residual;proof.residualLargest=alt.largestResidual;proof.residualLargestAny=alt.largestResidual;proof.residualComponents=alt.residualComponents;proof.edgeResidualWeight=0;proof.tonalCoverage=100*tonal/mass;proof.densityCoverage=100*density/mass;
  }
  proof.unexplainedAccent=false;proof.accepted=true;proof.reason='Experimental sparse RGB reconstruction: local source witnesses and two spatial scales agree; not a physical print separation.';
  return {status:'accepted',reason:proof.reason,...result};
}
