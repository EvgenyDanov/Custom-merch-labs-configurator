import {screenRgbToLabD50, type ScreenLab} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';
import type {ScreenV4Ink,ScreenV4Rgb} from './screenV4Overprint';

/** Research-only, locally witnessed observed ink-state model. In the spirit
 * of Neugebauer area coverage, state AB contributes to both nominal inks;
 * these RGB states are NOT measured primaries. Even perfect crossings cannot
 * distinguish overprint from a deliberately authored third spot in their
 * intersections. No production suitability or ink removal follows. */
export interface ScreenV4ObservedOptions {
  /** Reliable native anchors mapped to the supplied palette; -1 is unknown.
   * Literal palette colors and labeled pixels remain independent inks. */
  labels:Int16Array;
  substrateRgb?:ScreenV4Rgb;
  allowFabricEndpoint?:boolean;
  /** Inspect existing palette labels for state proposals; the fit still
   * preserves these labels as independent author colors. */
  inspectLabeledStates?:boolean;
  /** Discover states in nonzero training positions only; known state colors
   * may be locally witnessed in other positions, never learned there. */
  trainingMask?:Uint8Array;evaluationMask?:Uint8Array;
  radius?:number;minPatches?:number;stateTolerance?:number;maxWork?:number;maxDeltaE?:number;minImprovement?:number;
  space?:'linear'|'encoded';includeMasks?:boolean;includeResidual?:boolean;
}
export interface ScreenV4ObservedState {
  index:number;inkA:number;inkB:number;
  /** Literal observed modal RGB, not averaged or synthesized. */
  rgb:ScreenV4Rgb;matchedPaletteIndex?:number;
  trainingWitnesses:number;trainingPatches:number;trainingComponents:number;
  localWitnesses:number;observedPixels:number;locallyWitnessedPixels:number;unwitnessedObservedPixels:number;
  ambiguous:true;canRemoveInk:false;
}
export interface ScreenV4ObservedMetric {coverage:number;p95DeltaE:number;meanDeltaE:number;maxDeltaE:number}
export interface ScreenV4ObservedMasks {
  primary:Int16Array;secondary:Int16Array;firstDensity:Uint8Array;secondDensity:Uint8Array;
  observedState:Int16Array;overprintStateWeight:Uint8Array;backgroundWeight:Uint8Array;
  sourceAlpha:Uint8Array;alphaBaked:false;predictedRgba:Uint8ClampedArray;
}
export interface ScreenV4ObservedResult {
  complete:boolean;reason:'ok'|'no-witness'|'budget'|'invalid'|'empty';
  diagnosticOnly:true;physicallyCalibrated:false;canConfirmPrintability:false;canRemoveInk:false;
  states:ScreenV4ObservedState[];work:number;visiblePixels:number;examinedPixels:number;visibleMass:number;
  space:'linear'|'encoded';linear:ScreenV4ObservedMetric;encoded:ScreenV4ObservedMetric;
  baselineLinear:ScreenV4ObservedMetric;baselineEncoded:ScreenV4ObservedMetric;
  fittedCoverage:number;p95DeltaE:number;meanDeltaE:number;maxDeltaE:number;residualLargest:number;residualComponents:number;
  /** Sum source alpha × AB area weight / included visible alpha mass. */
  overprintDensityPercent:number;
  paletteSupport:{index:number;rgb:ScreenV4Rgb;densityMass:number;densityPercent:number;fittedDensityMass:number;directAnchorPixels:number}[];
  masks?:ScreenV4ObservedMasks;residual?:Float32Array;
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,MAX_GROUPS=2048,MAX_STATES=12,DEFAULT_WORK=10_000_000,MAX_WORK=40_000_000;
type Vec=[number,number,number];type Space='linear'|'encoded';
const sat=(x:number)=>Math.max(0,Math.min(1,x));
const code=(x:ScreenV4Rgb)=>x[0]*65536+x[1]*256+x[2];
const rgbOk=(x:ScreenV4Rgb)=>Array.isArray(x)&&x.length===3&&x.every(v=>Number.isInteger(v)&&v>=0&&v<=255);
const unpack=(c:number):Vec=>[c>>16,(c>>8)&255,c&255];
const dist=(a:ScreenV4Rgb,b:ScreenV4Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const lins=Float64Array.from({length:256},(_,i)=>{const x=i/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});
const srgb=(x:number)=>Math.round(sat(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055)*255);
const toSpace=(c:ScreenV4Rgb,space:Space):Vec=>space==='linear'?[lins[c[0]],lins[c[1]],lins[c[2]]]:[c[0]/255,c[1]/255,c[2]/255];
const fromSpace=(x:Vec,space:Space):Vec=>space==='linear'?[srgb(x[0]),srgb(x[1]),srgb(x[2])]:x.map(v=>Math.round(sat(v)*255)) as Vec;
const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const err=(a:Vec,b:Vec)=>dot(sub(a,b),sub(a,b));
const mix=(v:Vec[],w:number[]):Vec=>[v.reduce((s,x,i)=>s+x[0]*w[i],0),v.reduce((s,x,i)=>s+x[1]*w[i],0),v.reduce((s,x,i)=>s+x[2]*w[i],0)];
interface Poly {weights:number[];loss:number}
function segment(a:Vec,b:Vec,t:Vec):Poly {const s=sub(b,a),d=dot(s,s),z=d>1e-14?sat(dot(sub(t,a),s)/d):0,w=[1-z,z];return {weights:w,loss:err(mix([a,b],w),t)};}
function triangle(a:Vec,b:Vec,c:Vec,t:Vec):Poly {
  const u=sub(b,a),v=sub(c,a),p=sub(t,a),uu=dot(u,u),vv=dot(v,v),uv=dot(u,v),pu=dot(p,u),pv=dot(p,v),det=uu*vv-uv*uv;
  if(det>1e-12){const x=(pu*vv-pv*uv)/det,y=(pv*uu-pu*uv)/det;if(x>=0&&y>=0&&x+y<=1){const weights=[1-x-y,x,y];return {weights,loss:err(mix([a,b,c],weights),t)};}}
  const x=segment(a,b,t),y=segment(a,c,t),z=segment(b,c,t);
  return x.loss<=y.loss&&x.loss<=z.loss?{weights:[...x.weights,0],loss:x.loss}:y.loss<=z.loss?{weights:[y.weights[0],0,y.weights[1]],loss:y.loss}:{weights:[0,...z.weights],loss:z.loss};
}
function poly(v:Vec[],t:Vec):Poly {
  if(v.length===1)return {weights:[1],loss:err(v[0],t)};
  if(v.length===2)return segment(v[0],v[1],t);if(v.length===3)return triangle(v[0],v[1],v[2],t);
  const u=sub(v[1],v[0]),b=sub(v[2],v[0]),c=sub(v[3],v[0]),p=sub(t,v[0]),d=dot(u,cross(b,c));
  if(Math.abs(d)>1e-10){const x=dot(p,cross(b,c))/d,y=dot(u,cross(p,c))/d,z=dot(u,cross(b,p))/d;if(x>=0&&y>=0&&z>=0&&x+y+z<=1)return {weights:[1-x-y-z,x,y,z],loss:0};}
  let best:Poly|undefined;for(let omit=0;omit<4;omit++){const k=[0,1,2,3].filter(i=>i!==omit),r=triangle(v[k[0]],v[k[1]],v[k[2]],t);if(!best||r.loss<best.loss){const weights=[0,0,0,0];for(let i=0;i<3;i++)weights[k[i]]=r.weights[i];best={weights,loss:r.loss};}}return best!;
}
/** Nonnegative quantised weights jointly summing exactly 255. */
function quant(weights:number[]):number[]{const q=weights.map(s=>Math.floor(sat(s)*255)),seq=weights.map((s,i)=>({i,f:sat(s)*255-q[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);let need=255-q.reduce((s,x)=>s+x,0);for(let i=0;need>0;i++,need--)q[seq[i%seq.length].i]++;if(need<0){const order=q.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v||a.i-b.i);for(let i=0;need<0;i++,need++)q[order[i%order.length].i]--;}return q;}
class Budget {work=0;exhausted=false;constructor(readonly max:number){}take(n=1){if(this.exhausted||this.work+n>this.max){this.exhausted=true;return false;}this.work+=n;return true;}}
class Metric {
  private hist=new Float64Array(401);private total=0;private sum=0;private max=0;private fine=0;
  add(e:number,w:number,threshold:number){this.hist[Math.min(400,Math.ceil(e*4))]+=w;this.total+=w;this.sum+=e*w;this.max=Math.max(this.max,e);if(e<=threshold)this.fine+=w;}
  result(mass:number):ScreenV4ObservedMetric{if(!mass)return {coverage:0,p95DeltaE:100,meanDeltaE:100,maxDeltaE:100};let sum=0,p95=100;for(let i=0;i<401;i++){sum+=this.hist[i];if(sum>=mass*.95){p95=i/4;break;}}const missing=Math.max(0,mass-this.total);return {coverage:100*this.fine/mass,p95DeltaE:p95,meanDeltaE:(this.sum+100*missing)/mass,maxDeltaE:missing>1e-8?100:this.max};}
}
function components(mask:Uint8Array,w:number,h:number){const q=new Int32Array(mask.length);let largest=0,count=0;for(let p=0;p<mask.length;p++)if(mask[p]){mask[p]=0;q[0]=p;count++;let i=0,n=1;const add=(a:number)=>{if(mask[a]){mask[a]=0;q[n++]=a;}};while(i<n){const k=q[i++],x=k%w;if(x>0)add(k-1);if(x+1<w)add(k+1);if(k>=w)add(k-w);if(k+w<mask.length)add(k+w);}largest=Math.max(largest,n);}return {largest,count};}
interface Crossing {a:number;b:number;p:number;color:number}
interface Group {a:number;b:number;points:number[];colors:Map<number,number>}
interface InternalState {value:ScreenV4ObservedState;allowed:Uint8Array;witnessed:Uint8Array;rgb:Vec}
const axes=[[1,0],[0,1],[1,1],[1,-1]] as const;
function integralLabels(labels:Int16Array,rgba:Uint8Array|Uint8ClampedArray,w:number,h:number,training?:Uint8Array){const stride=w+1,t=new Int32Array((h+1)*stride);for(let y=0;y<h;y++){let sum=0;for(let x=0;x<w;x++){const p=y*w+x;sum+=labels[p]>=0&&rgba[p*4+3]>=128&&(!training||training[p])?1:0;const k=(y+1)*stride+x+1;t[k]=sum+t[k-stride];}}return t;}
function anyLabels(t:Int32Array,w:number,h:number,x:number,y:number,r:number){const s=w+1,x0=Math.max(0,x-r),y0=Math.max(0,y-r),x1=Math.min(w,x+r+1),y1=Math.min(h,y+r+1);return t[y1*s+x1]-t[y1*s+x0]-t[y0*s+x1]+t[y0*s+x0];}
function discoverCrossings(data:Uint8Array|Uint8ClampedArray,w:number,h:number,palette:readonly ScreenV4Ink[],options:ScreenV4ObservedOptions,budget:Budget,visit:(x:Crossing)=>void,training?:Uint8Array,filter?:(p:number)=>boolean){
  const n=w*h,r=options.radius!,tol=options.stateTolerance!,labels=options.labels,integ=integralLabels(labels,data,w,h,training);
  const col=(p:number):Vec=>[data[p*4],data[p*4+1],data[p*4+2]];
  const anchor=(p:number,label:number)=>labels[p]===label&&data[p*4+3]>=128&&(!training||training[p])&&dist(col(p),palette[label].rgb)<=Math.max(12,tol*2);
  const ray=(x:number,y:number,dx:number,dy:number,c:Vec)=>{
    for(let k=1;k<=r;k++){
      if(!budget.take())return -1;const xx=x+dx*k,yy=y+dy*k;if(xx<0||xx>=w||yy<0||yy>=h)return -1;
      const p=yy*w+xx;if(data[p*4+3]<128||training&&!training[p])return -1;const rgb=col(p);
      if(dist(rgb,c)<=tol)continue;
      const label=labels[p];if(label<0||!anchor(p,label))return -1;
      // Actual endpoint continuation, not a coincidental seed distant
      // through unrelated colors: the next pixel or neighbor is an anchor.
      const beyondX=xx+dx,beyondY=yy+dy;
      if(beyondX>=0&&beyondX<w&&beyondY>=0&&beyondY<h&&anchor(beyondY*w+beyondX,label))return label;
      if(xx>0&&anchor(p-1,label)||xx+1<w&&anchor(p+1,label)||yy>0&&anchor(p-w,label)||yy+1<h&&anchor(p+w,label))return label;
      return -1;
    }return -1;
  };
  for(let p=0;p<n&&!budget.exhausted;p++){
    if(!budget.take())break;if(data[p*4+3]<128||training&&!training[p]||!options.inspectLabeledStates&&labels[p]>=0||filter&&!filter(p))continue;
    const x=p%w,y=Math.floor(p/w);if(anyLabels(integ,w,h,x,y,r)<4)continue;const c=col(p),aligned=new Set<number>();
    for(const [dx,dy] of axes){const a=ray(x,y,dx,dy,c);if(a<0)continue;const b=ray(x,y,-dx,-dy,c);if(a===b)aligned.add(a);if(aligned.size>2)break;}
    if(aligned.size!==2)continue;const [a,b]=[...aligned].sort((a,b)=>a-b);
    // Distinct colors, not one ink's minute antialias fluctuation.
    if(dist(c,palette[a].rgb)<tol*2||dist(c,palette[b].rgb)<tol*2||dist(palette[a].rgb,palette[b].rgb)<tol*2)continue;
    const lab=screenRgbToLabD50(c);if(screenDeltaE2000(lab,screenRgbToLabD50(palette[a].rgb))<5||screenDeltaE2000(lab,screenRgbToLabD50(palette[b].rgb))<5)continue;
    visit({a,b,p,color:code(c)});
  }
}
/** Connected observed components carrying actual witness pixels. One broad
 * fill has one component regardless of how many patch cells it spans. */
function connectedWitnesses(data:Uint8Array|Uint8ClampedArray,w:number,h:number,rgb:Vec,points:number[],tol:number,budget:Budget,training?:Uint8Array){
  const n=w*h,seen=new Uint8Array(n),q=new Int32Array(n);let count=0;
  const match=(p:number)=>data[p*4+3]>=128&&(!training||training[p])&&Math.max(Math.abs(data[p*4]-rgb[0]),Math.abs(data[p*4+1]-rgb[1]),Math.abs(data[p*4+2]-rgb[2]))<=tol;
  for(const p of points){if(seen[p]||!match(p))continue;seen[p]=1;q[0]=p;let start=0,end=1;count++;
    const add=(j:number)=>{if(!seen[j]&&match(j)){seen[j]=1;q[end++]=j;}};
    while(start<end){if(!budget.take())return;const j=q[start++],x=j%w;if(x>0)add(j-1);if(x+1<w)add(j+1);if(j>=w)add(j-w);if(j+w<n)add(j+w);}
  }return {count,seen};
}
function localSquares(points:number[],w:number,h:number,r:number,budget:Budget){
  // 2D range-add then prefix: O(n + witnesses), not O(radius²·witnesses).
  const stride=w+1,d=new Int32Array((w+1)*(h+1));for(const p of points){const x=p%w,y=Math.floor(p/w),x0=Math.max(0,x-r),x1=Math.min(w,x+r+1),y0=Math.max(0,y-r),y1=Math.min(h,y+r+1);d[y0*stride+x0]++;d[y0*stride+x1]--;d[y1*stride+x0]--;d[y1*stride+x1]++;}
  const out=new Uint8Array(w*h);for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){if(!budget.take())return;const k=y*stride+x;row+=d[k];d[k]=row+(y?d[k-stride]:0);out[y*w+x]=d[k]>0?1:0;}}return out;
}
const bad:ScreenV4ObservedMetric={coverage:0,p95DeltaE:100,meanDeltaE:100,maxDeltaE:100};
function empty(reason:ScreenV4ObservedResult['reason'],work=0):ScreenV4ObservedResult{return {complete:false,reason,diagnosticOnly:true,physicallyCalibrated:false,canConfirmPrintability:false,canRemoveInk:false,states:[],work,visiblePixels:0,examinedPixels:0,visibleMass:0,space:'linear',linear:{...bad},encoded:{...bad},baselineLinear:{...bad},baselineEncoded:{...bad},fittedCoverage:0,p95DeltaE:100,meanDeltaE:100,maxDeltaE:100,residualLargest:0,residualComponents:0,overprintDensityPercent:0,paletteSupport:[]};}
interface Fit {i:number;j:number;da:number;db:number;ab:number;bg:number;state:number;rgb:Vec;e:number}
function fitStates(inks:Vec[],colors:Vec[],rgb:ScreenV4Rgb,lab:ScreenLab,space:Space,i:number,j:number,state:number,withAB:boolean,allowFabric:boolean,substrate:Vec):Fit {
  // Order of local states: [A-only, B-only?, AB?, fabric?]. Area weights
  // are not ink densities; the observed AB weight contributes twice.
  const v=[inks[i]];if(j>=0)v.push(inks[j]);if(withAB)v.push(colors[state]);if(allowFabric)v.push(substrate);
  const f=poly(v,toSpace(rgb,space)),q=quant(f.weights),pred=fromSpace(mix(v,q.map(x=>x/255)),space),ab=withAB?q[j>=0?2:1]:0,bg=allowFabric?q.at(-1)!:0;
  return {i,j,da:q[0]+ab,db:j>=0?q[1]+ab:0,ab,bg,state:withAB&&ab>0?state:-1,rgb:pred,e:screenDeltaE2000(lab,screenRgbToLabD50(pred))};
}
function better(a:Fit,b:Fit){return a.e<b.e-1e-9||Math.abs(a.e-b.e)<=1e-9&&(a.ab<b.ab||a.ab===b.ab&&(Number(a.da>0)+Number(a.db>0)<Number(b.da>0)+Number(b.db>0)));}

/** Learn literal observed colors only through repeated crossing witnesses;
 * evaluate bounded local convex state models on exact source pixels. The
 * supplied palette is never reduced. A lower RGB residual is not proof of
 * physical overprint, especially for unrelated authored spots/photos. */
export function fitScreenV4ObservedStates(data:Uint8Array|Uint8ClampedArray,w:number,h:number,palette:readonly ScreenV4Ink[],options:ScreenV4ObservedOptions):ScreenV4ObservedResult {
  const n=w*h,budget=new Budget(options?.maxWork??DEFAULT_WORK),substrate=options?.substrateRgb??[255,255,255],r=options?.radius??Math.min(16,Math.max(3,Math.round(Math.max(w,h)/64))),tol=options?.stateTolerance??6,minPatches=options?.minPatches??3,space=options?.space??'linear',threshold=options?.maxDeltaE??5,minImprovement=options?.minImprovement??.5;
  if(!options||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>MAX_PIXELS||!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||data.length!==n*4||!Array.isArray(palette)||palette.length<2||palette.length>MAX_PALETTE||!palette.every(x=>x&&rgbOk(x.rgb))||new Set(palette.map(x=>code(x.rgb))).size!==palette.length||!rgbOk(substrate)||!(options.labels instanceof Int16Array)||options.labels.length!==n||options.labels.some(v=>v< -1||v>=palette.length)||!Number.isInteger(r)||r<2||r>32||!Number.isInteger(tol)||tol<1||tol>16||!Number.isInteger(minPatches)||minPatches<2||minPatches>20||!Number.isInteger(budget.max)||budget.max<1||budget.max>MAX_WORK||!['linear','encoded'].includes(space)||!Number.isFinite(threshold)||threshold<0||threshold>100||!Number.isFinite(minImprovement)||minImprovement<0||minImprovement>10||[options.trainingMask,options.evaluationMask].some(m=>m&&(!(m instanceof Uint8Array)||m.length!==n)))return empty('invalid');
  const opts={...options,radius:r,stateTolerance:tol};const train=options.trainingMask,groups=new Map<string,Group>(),literal=new Map(palette.map((p,i)=>[code(p.rgb),i]));
  const colorAt=(p:number)=>data[p*4]*65536+data[p*4+1]*256+data[p*4+2];
  let visiblePixels=0,visibleMass=0;for(let p=0;p<n;p++)if(data[p*4+3]&&(!options.evaluationMask||options.evaluationMask[p])){visiblePixels++;visibleMass+=data[p*4+3]/255;}
  if(!visiblePixels)return empty('empty');
  discoverCrossings(data,w,h,palette,opts,budget,x=>{
    const c=unpack(x.color),bin=(c[0]>>4)*256+(c[1]>>4)*16+(c[2]>>4),k=x.a+'/'+x.b+'/'+bin;let g=groups.get(k);if(!g){if(groups.size>=MAX_GROUPS){budget.exhausted=true;return;}g={a:x.a,b:x.b,points:[],colors:new Map};groups.set(k,g);}g.points.push(x.p);g.colors.set(x.color,(g.colors.get(x.color)??0)+1);
  },train);
  if(budget.exhausted)return {...empty('budget',budget.work),visiblePixels,visibleMass,space};
  const internal:InternalState[]=[];const patchSide=Math.max(4,r),patchCols=Math.ceil(w/patchSide),patch=(p:number)=>Math.floor(Math.floor(p/w)/patchSide)*patchCols+Math.floor((p%w)/patchSide);
  const prepared:{a:number;b:number;tpoints:number[];rgb:Vec;patches:number;components:number}[]=[];
  for(const g of [...groups.values()].sort((a,b)=>b.points.length-a.points.length||a.a-b.a||a.b-b.b)){
    const modal=[...g.colors.entries()].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0][0],rgb=unpack(modal),p=g.points.filter(v=>dist(unpack(colorAt(v)),rgb)<=tol),patches=new Set(p.map(patch)).size;if(patches<minPatches)continue;
    // Training selects the actual color and witness positions. Check the
    // observed connectivity in the original image, not connectivity cut by
    // training-mask boundaries (which could manufacture separate examples).
    const c=connectedWitnesses(data,w,h,rgb,p,tol,budget);if(!c||budget.exhausted)break;if(c.count<minPatches)continue;
    if(prepared.some(x=>x.a===g.a&&x.b===g.b&&dist(x.rgb,rgb)<=tol))continue;
    if(prepared.length>=MAX_STATES){budget.exhausted=true;break;}prepared.push({a:g.a,b:g.b,tpoints:p,rgb,patches,components:c.count});
  }
  if(budget.exhausted)return {...empty('budget',budget.work),visiblePixels,visibleMass,space};
  // Re-witness only learned training state colors at other positions. A
  // held-out crossing may supply local support, but not invent C.
  const allPoints=prepared.map(p=>[...p.tpoints]);
  if(train&&prepared.length){discoverCrossings(data,w,h,palette,opts,budget,x=>{const c=unpack(x.color);prepared.forEach((g,i)=>{if(g.a===x.a&&g.b===x.b&&dist(c,g.rgb)<=tol&&!train[x.p])allPoints[i].push(x.p);});},undefined,p=>!train[p]&&prepared.some(g=>dist(unpack(colorAt(p)),g.rgb)<=tol));}
  for(let i=0;i<prepared.length&&!budget.exhausted;i++){
    const g=prepared[i],points=allPoints[i],allowed=localSquares(points,w,h,Math.max(2,Math.floor(r/2)),budget);if(!allowed||budget.exhausted)break;const witnessed=new Uint8Array(n);for(const p of points)witnessed[p]=1;
    let observedPixels=0,localPixels=0;for(let p=0;p<n;p++){if(!budget.take())break;if(data[p*4+3]>=128&&dist(unpack(colorAt(p)),g.rgb)<=tol){observedPixels++;if(witnessed[p])localPixels++;}}
    internal.push({value:{index:i,inkA:g.a,inkB:g.b,rgb:g.rgb,matchedPaletteIndex:literal.get(code(g.rgb)),trainingWitnesses:g.tpoints.length,trainingPatches:g.patches,trainingComponents:g.components,localWitnesses:points.length,observedPixels,locallyWitnessedPixels:localPixels,unwitnessedObservedPixels:observedPixels-localPixels,ambiguous:true,canRemoveInk:false},allowed,witnessed,rgb:g.rgb});
  }
  if(budget.exhausted)return {...empty('budget',budget.work),visiblePixels,visibleMass,space};
  const spaces=['linear','encoded'] as const,inks=spaces.map(s=>palette.map(p=>toSpace(p.rgb,s))),stateColors=spaces.map(s=>internal.map(g=>toSpace(g.rgb,s))),bg=spaces.map(s=>toSpace(substrate,s)),allowFabric=!!options.allowFabricEndpoint;
  const metrics=[new Metric(),new Metric()],baseMetrics=[new Metric(),new Metric()],cache=[new Map<number,Fit>(),new Map<number,Fit>()],support=palette.map((p,index)=>({index,rgb:p.rgb,densityMass:0,densityPercent:0,fittedDensityMass:0,directAnchorPixels:0}));
  const masks:ScreenV4ObservedMasks|undefined=options.includeMasks?{primary:new Int16Array(n).fill(-1),secondary:new Int16Array(n).fill(-1),firstDensity:new Uint8Array(n),secondDensity:new Uint8Array(n),observedState:new Int16Array(n).fill(-1),overprintStateWeight:new Uint8Array(n),backgroundWeight:new Uint8Array(n),sourceAlpha:Uint8Array.from({length:n},(_,i)=>data[4*i+3]),alphaBaked:false,predictedRgba:new Uint8ClampedArray(n*4)}:undefined;
  if(masks)for(let p=0;p<n;p++)masks.predictedRgba[p*4+3]=data[p*4+3];
  const res=options.includeResidual?new Float32Array(n):undefined,badMask=new Uint8Array(n);let examinedPixels=0,abMass=0;
  for(let p=0;p<n;p++){
    const alpha=data[p*4+3]/255;if(!alpha||options.evaluationMask&&!options.evaluationMask[p])continue;
    if(!budget.take()){badMask[p]=1;if(res)res[p]=100;continue;}
    const k=colorAt(p),rgb=unpack(k),lab=screenRgbToLabD50(rgb),direct=literal.get(k)??(options.labels[p]>=0?options.labels[p]:undefined);
    const computed: {fit:Fit;base:Fit}[]=[];
    for(let si=0;si<2&&!budget.exhausted;si++){
      const s=spaces[si];let base:Fit|undefined;
      // Literal authored/labeled spot always wins over a local state. Even
      // if an overlap can reproduce its RGB exactly, it is not erased.
      if(direct!==undefined){const c=palette[direct].rgb as Vec;base={i:direct,j:-1,da:255,db:0,ab:0,bg:0,state:-1,rgb:c,e:screenDeltaE2000(lab,screenRgbToLabD50(c))};computed.push({fit:base,base});continue;}
      base=cache[si].get(k);if(!base){for(let i=0;i<palette.length;i++){if(!budget.take())break;const x=fitStates(inks[si],stateColors[si],rgb,lab,s,i,-1,-1,false,allowFabric,bg[si]);if(!base||better(x,base))base=x;}if(base&&cache[si].size<65536&&!budget.exhausted)cache[si].set(k,base);}
      if(!base||budget.exhausted)break;
      const alternates:Fit[]=[];
      for(const g of internal){
        if(!g.allowed[p]||dist(rgb,g.rgb)<=tol&&!g.witnessed[p])continue; // exact-ish state must have its OWN four-sided witness
        if(!budget.take(2))break;const i=g.value.inkA,j=g.value.inkB,state=g.value.index;
        const local=fitStates(inks[si],stateColors[si],rgb,lab,s,i,j,state,false,allowFabric,bg[si]);if(better(local,base))base=local;
        const candidate=fitStates(inks[si],stateColors[si],rgb,lab,s,i,j,state,true,allowFabric,bg[si]);if(candidate.ab>0)alternates.push(candidate);
      }
      let fit=base;for(const c of alternates)if(c.e+minImprovement<base.e&&better(c,fit))fit=c;
      computed.push({fit,base});
    }
    if(budget.exhausted||computed.length!==2){badMask[p]=1;if(res)res[p]=100;continue;}
    examinedPixels++;for(let si=0;si<2;si++){metrics[si].add(computed[si].fit.e,alpha,threshold);baseMetrics[si].add(computed[si].base.e,alpha,threshold);}const chosen=computed[space==='linear'?0:1].fit;
    const e=chosen.e;if(res)res[p]=e;if(e>threshold)badMask[p]=1;abMass+=chosen.ab*alpha/255;
    const assign=(i:number,d:number)=>{if(i<0||!d)return;support[i].densityMass+=d*alpha/255;if(e<=threshold)support[i].fittedDensityMass+=d*alpha/255;};assign(chosen.i,chosen.da);assign(chosen.j,chosen.db);if(direct!==undefined)support[direct].directAnchorPixels++;
    if(masks){masks.primary[p]=chosen.da?chosen.i:-1;masks.secondary[p]=chosen.db?chosen.j:-1;masks.firstDensity[p]=chosen.da;masks.secondDensity[p]=chosen.db;masks.observedState[p]=chosen.state;masks.overprintStateWeight[p]=chosen.ab;masks.backgroundWeight[p]=chosen.bg;masks.predictedRgba.set(chosen.rgb,p*4);}
  }
  const a=metrics[0].result(visibleMass),b=metrics[1].result(visibleMass),selected=space==='linear'?a:b,cc=components(badMask,w,h);for(const x of support)x.densityPercent=100*x.densityMass/visibleMass;
  return {complete:!budget.exhausted&&examinedPixels===visiblePixels,reason:budget.exhausted?'budget':internal.length?'ok':'no-witness',diagnosticOnly:true,physicallyCalibrated:false,canConfirmPrintability:false,canRemoveInk:false,states:internal.map(g=>g.value),work:budget.work,visiblePixels,examinedPixels,visibleMass,space,linear:a,encoded:b,baselineLinear:baseMetrics[0].result(visibleMass),baselineEncoded:baseMetrics[1].result(visibleMass),fittedCoverage:selected.coverage,p95DeltaE:selected.p95DeltaE,meanDeltaE:selected.meanDeltaE,maxDeltaE:selected.maxDeltaE,residualLargest:cc.largest,residualComponents:cc.count,overprintDensityPercent:100*abMass/visibleMass,paletteSupport:support,masks,residual:res};
}
/** Per-ink diagnostic area density, source alpha applied once. An AB state
 * appears in both corresponding ink arrays, so channel sums may exceed 1. */
export function screenV4ObservedCoverage(m:ScreenV4ObservedMasks,index:number):Uint8Array {const out=new Uint8Array(m.sourceAlpha.length);for(let p=0;p<out.length;p++){const d=m.primary[p]===index?m.firstDensity[p]:m.secondary[p]===index?m.secondDensity[p]:0;out[p]=Math.round(d*m.sourceAlpha[p]/255);}return out;}
