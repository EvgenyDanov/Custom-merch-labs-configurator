import {screenRgbToLabD50, type ScreenLab} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';

/** V4 research only. These are digital RGB approximations, not measured ink
 * reflectances, halftone geometry or a production separation. In particular,
 * a small residual cannot prove the number of printing forms or suitability.
 * The input palette is independently proposed; no equipment limit enters
 * this solver. At most two ink densities coexist at a pixel, but any number
 * of palette inks may be used over the artwork (up to a resource guard). */
export type ScreenV4Rgb=readonly [number,number,number];
export interface ScreenV4Ink {rgb:ScreenV4Rgb;id?:string}
export type ScreenV4BlendModel='opaque-over'|'multiply-screen';
export interface ScreenV4OverprintOptions {
  substrateRgb?:ScreenV4Rgb;
  /** Optional separately modeled white base. Auto means compare absent and
   * solid white base, not infer a production underbase rule from RGB. */
  allowWhiteBase?:boolean;
  whiteBase?:'none'|'solid'|'variable'|'auto';
  /** Do not mistake opaque white art or opaque substrate-colored art for
   * absence of ink. Explicit technology/artwork evidence is needed. */
  allowWhiteBaseArtwork?:boolean;
  allowFabricEndpoint?:boolean;
  maxActiveInks?:1|2;
  models?:readonly ScreenV4BlendModel[];
  /** Optional legacy digital raster compositor. Multiplicative screen still
   * operates in linear light. This is not a physical ink model. */
  opaqueSpace?:'linear'|'encoded';
  maxWork?:number;
  maxDeltaE?:number;
  /** Per extra active ink regularizer, in approximate ΔE00 units. */
  sparsityPenalty?:number;
  /** For larger palettes, default search uses bounded bin-local proposals.
   * Exhaustive enumerates all allowed pairs, within the work budget. */
  exhaustive?:boolean;
  includeMasks?:boolean;
  includeResidual?:boolean;
  /** Optional visible-pixel evaluation mask for deterministic holdout tests.
   * Source alpha remains unchanged; only nonzero mask pixels enter metrics. */
  evaluationMask?:Uint8Array;
  /** Protected native/spatial seed labels aligned to the source pixel grid.
   * -1 is not an anchor. Labels must correspond to this exact palette. */
  localEvidence?:{labels:Int16Array;radius?:number;requirePairWitness?:boolean};
  /** Per-block residual diagnostics, omitted if not requested. */
  blockSize?:number;
}
export interface ScreenV4OverprintMasks {
  /** -1 means no ink on this pixel. In opaque-over, second is drawn last.
   * In multiply-screen order is not identifiable. */
  primary:Int16Array;secondary:Int16Array;
  primaryDensity:Uint8Array;secondaryDensity:Uint8Array;whiteBaseDensity:Uint8Array;
  /** Exact source alpha, not recomputed. Densities are unassociated; bake
   * source alpha once when converting a diagnostic density to coverage. */
  sourceAlpha:Uint8Array;
  /** 0 unexamined/transparent, 1 opaque-over, 2 multiply-screen. */
  model:Uint8Array;
  alphaBaked:false;
  opaqueSpace:'linear'|'encoded';
}
export interface ScreenV4InkSupport {
  index:number;id?:string;rgb:ScreenV4Rgb;
  pixels:number;densityMass:number;densityPercent:number;
  /** Density counted only on pixels within the requested residual threshold. */
  fittedDensityMass:number;fittedDensityPercent:number;
  directAnchorPixels:number;directAnchorMass:number;
}
export interface ScreenV4ModelMetric {coverage:number;p95DeltaE:number;meanDeltaE:number;maxDeltaE:number}
export interface ScreenV4OverprintResult {
  /** Complete means all visible pixels were examined within the budget,
   * NOT that a model, palette, count or physical print is confirmed. */
  complete:boolean;reason:'ok'|'budget'|'invalid'|'empty';
  diagnosticOnly:true;physicallyCalibrated:false;canConfirmPrintability:false;
  examinedPixels:number;visiblePixels:number;visibleMass:number;examinedMass:number;
  work:number;searchExhaustive:boolean;
  fittedCoverage:number;p95DeltaE:number;meanDeltaE:number;maxDeltaE:number;
  residualLargest:number;residualComponents:number;
  overlapCoverage:number;whiteBaseCoverage:number;ambiguousCoverage:number;
  localPairEvidence:{available:boolean;complete:boolean;pairPixels:number;witnessedPixels:number;unwitnessedPixels:number;witnessedDensityMass:number;unwitnessedDensityMass:number;unwitnessedLargest:number};
  blockResiduals?:{size:number;columns:number;rows:number;visibleMass:Float32Array;coverage:Float32Array;meanDeltaE:Float32Array;maxDeltaE:Float32Array};
  paletteSupport:ScreenV4InkSupport[];
  modelCounts:Record<ScreenV4BlendModel,number>;
  /** Best one-ink-or-base-only comparator, and best models separately. */
  competing:{singleInk:ScreenV4ModelMetric;opaqueOver:ScreenV4ModelMetric;multiplyScreen:ScreenV4ModelMetric};
  masks?:ScreenV4OverprintMasks;residual?:Float32Array;
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,MAX_CACHE=65536,DEFAULT_WORK=1_200_000,MAX_WORK=10_000_000;
type Vec=[number,number,number];
type BaseMode=0|1|2; // absent / solid / variable
interface Spec {i:number;j:number;model:ScreenV4BlendModel;base:BaseMode}
interface LinearCandidate {spec:Spec;a:number;b:number;base:number;pred:Vec;loss:number}
interface ColorCandidate extends LinearCandidate {e:number;score:number;key:string}
interface Fit {selected?:ColorCandidate;single?:ColorCandidate;opaque?:ColorCandidate;screen?:ColorCandidate;alternatives?:ColorCandidate[];ambiguous:boolean;directAnchor?:number}
interface Target {v:Vec;w:Vec}
const sat=(x:number)=>Math.max(0,Math.min(1,x));
const rgbOk=(x:ScreenV4Rgb)=>Array.isArray(x)&&x.length===3&&x.every(n=>Number.isFinite(n)&&n>=0&&n<=255);
const lins=Float64Array.from({length:256},(_,i)=>{const s=i/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;});
const lin=(x:number)=>Number.isInteger(x)?lins[x]:(x/255<=.04045?x/255/12.92:((x/255+.055)/1.055)**2.4);
const toLin=(x:ScreenV4Rgb):Vec=>[lin(x[0]),lin(x[1]),lin(x[2])];
const encode=(x:number)=>sat(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055);
const srgb=(x:number)=>Math.round(encode(x)*255);
const toEncoded=(x:Vec):Vec=>[encode(x[0]),encode(x[1]),encode(x[2])];
const fromEncoded=(x:Vec):Vec=>[lin(x[0]*255),lin(x[1]*255),lin(x[2]*255)];
const toRgb=(x:Vec):Vec=>[srgb(x[0]),srgb(x[1]),srgb(x[2])];
const WHITE:Vec=[1,1,1];
const blend=(a:Vec,b:Vec,t:number):Vec=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const subtract=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:Vec,b:Vec,w:Vec)=>a[0]*b[0]*w[0]+a[1]*b[1]*w[1]+a[2]*b[2]*w[2];
const loss=(a:Vec,t:Target)=>((a[0]-t.v[0])**2*t.w[0]+(a[1]-t.v[1])**2*t.w[1]+(a[2]-t.v[2])**2*t.w[2]);
const target=(rgb:ScreenV4Rgb):Target=>{const v=toLin(rgb);return {v,w:[1/(.025+v[0])**.8,1/(.025+v[1])**.8,1/(.025+v[2])**.8]};};
const project=(from:Vec,to:Vec,t:Target)=>{const d=subtract(to,from),norm=dot(d,d,t.w);return norm<1e-14?0:sat(dot(subtract(t.v,from),d,t.w)/norm);};
function bestSegment(a:Vec,b:Vec,t:Target){const s=project(a,b,t),v=blend(a,b,s);return {weights:[1-s,s],v,loss:loss(v,t)};}
interface PolyFit {weights:number[];v:Vec;loss:number}
function triangle(a:Vec,b:Vec,c:Vec,t:Target):PolyFit {
  const u=subtract(b,a),v=subtract(c,a),p=subtract(t.v,a),uu=dot(u,u,t.w),vv=dot(v,v,t.w),uv=dot(u,v,t.w),pu=dot(p,u,t.w),pv=dot(p,v,t.w),det=uu*vv-uv*uv;
  if(det>1e-12*Math.max(1,uu*vv)){
    const s=(pu*vv-pv*uv)/det,r=(pv*uu-pu*uv)/det;
    if(s>=0&&r>=0&&s+r<=1){const q:Vec=[a[0]+s*u[0]+r*v[0],a[1]+s*u[1]+r*v[1],a[2]+s*u[2]+r*v[2]];return {weights:[1-s-r,s,r],v:q,loss:loss(q,t)};}
  }
  const x=bestSegment(a,b,t),y=bestSegment(a,c,t),z=bestSegment(b,c,t);
  return x.loss<=y.loss&&x.loss<=z.loss?{...x,weights:[...x.weights,0]}:y.loss<=z.loss?{...y,weights:[y.weights[0],0,y.weights[1]]}:{...z,weights:[0,...z.weights]};
}
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot0=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function tetra(a:Vec,b:Vec,c:Vec,d:Vec,t:Target):PolyFit {
  // In 3D, the exact interior solution is independent of metric. Otherwise
  // the constrained minimum lies on a triangular face (including its edges).
  const u=subtract(b,a),v=subtract(c,a),s=subtract(d,a),p=subtract(t.v,a),det=dot0(u,cross(v,s));
  if(Math.abs(det)>1e-10){const x=dot0(p,cross(v,s))/det,y=dot0(u,cross(p,s))/det,z=dot0(u,cross(v,p))/det;
    if(x>=0&&y>=0&&z>=0&&x+y+z<=1)return {weights:[1-x-y-z,x,y,z],v:t.v,loss:0};}
  const verts=[a,b,c,d];let best:PolyFit|undefined;
  for(let omit=0;omit<4;omit++){const k=[0,1,2,3].filter(v=>v!==omit),f=triangle(verts[k[0]],verts[k[1]],verts[k[2]],t);if(!best||f.loss<best.loss){const weights=[0,0,0,0];k.forEach((v,i)=>weights[v]=f.weights[i]);best={...f,weights};}}
  return best!;
}
function unmixOver(spec:Spec,s:Vec,inks:Vec[],t:Target):LinearCandidate {
  const a=inks[spec.i],b=spec.j>=0?inks[spec.j]:undefined;
  const substrate=spec.base===1?WHITE:s;let f:PolyFit,base=spec.base===1?1:0,inkA=0,inkB=0;
  if(spec.base===2){
    if(b){f=tetra(s,WHITE,a,b,t);inkB=f.weights[3];inkA=inkB<1-1e-12?f.weights[2]/(1-inkB):0;const m=f.weights[0]+f.weights[1];base=m>1e-12?f.weights[1]/m:0;}
    else{f=triangle(s,WHITE,a,t);inkA=f.weights[2];const m=f.weights[0]+f.weights[1];base=m>1e-12?f.weights[1]/m:0;}
  }else if(b){f=triangle(substrate,a,b,t);inkB=f.weights[2];inkA=inkB<1-1e-12?f.weights[1]/(1-inkB):0;}
  else{f=bestSegment(substrate,a,t);inkA=f.weights[1];}
  return {spec,a:sat(inkA),b:sat(inkB),base:sat(base),pred:f.v,loss:f.loss};
}
function attenuate(s:Vec,ink:Vec,a:number):Vec{return [s[0]*(1-a*(1-ink[0])),s[1]*(1-a*(1-ink[1])),s[2]*(1-a*(1-ink[2]))];}
function screenPredict(s:Vec,inkA:Vec,inkB:Vec|undefined,a:number,b:number,base:number):Vec {const u=attenuate(blend(s,WHITE,base),inkA,a);return inkB?attenuate(u,inkB,b):u;}
function unmixScreen(spec:Spec,s:Vec,inks:Vec[],t:Target,coarse=false):LinearCandidate {
  const i=inks[spec.i],j=spec.j>=0?inks[spec.j]:undefined;
  const variable=spec.base===2,solid=spec.base===1;
  let best:LinearCandidate|undefined;
  const setA=(b:number,base:number)=>{const u=blend(s,WHITE,base),v=j?attenuate(u,j,b):u;return project(v,attenuate(v,i,1),t);};
  const setB=(a:number,base:number)=>{if(!j)return 0;const u=attenuate(blend(s,WHITE,base),i,a);return project(u,attenuate(u,j,1),t);};
  const setBase=(a:number,b:number)=>{const from=screenPredict(s,i,j,a,b,0),to=screenPredict(s,i,j,a,b,1);return project(from,to,t);};
  const consider=(a:number,b:number,base:number)=>{const pred=screenPredict(s,i,j,a,b,base),e=loss(pred,t);if(!best||e<best.loss)best={spec,a,b,base,pred,loss:e};};
  // Conditional least squares: each density is linear with the others held
  // fixed. Coarse starting values plus alternating bounded exact projections
  // avoid a catalogue of hand-picked RGB shades. This is not a global proof.
  const bases=variable?[0,.5,1]:[solid?1:0];
  const ys=j?(coarse?[0,.5,1]:[0,.25,.5,.75,1]):[0];
  for(const initialBase of bases)for(const y of ys){const a=setA(y,initialBase);consider(a,y,initialBase);}
  let {a,b,base}=best!;
  const loops=coarse?2:24;
  for(let k=0;k<loops;k++){
    const oldA=a,oldB=b,oldBase=base;
    if(variable)base=setBase(a,b);a=setA(b,base);b=setB(a,base);
    consider(a,b,base);
    if(Math.abs(a-oldA)+Math.abs(b-oldB)+Math.abs(base-oldBase)<1e-5)break;
  }
  return best!;
}
function predict(s:Vec,inks:Vec[],spec:Spec,a:number,b:number,base:number,opaqueSpace:'linear'|'encoded'='linear'):Vec {
  if(spec.model==='multiply-screen')return screenPredict(s,inks[spec.i],spec.j>=0?inks[spec.j]:undefined,a,b,base);
  if(opaqueSpace==='encoded'){const u=blend(blend(toEncoded(s),WHITE,base),toEncoded(inks[spec.i]),a);return fromEncoded(spec.j>=0?blend(u,toEncoded(inks[spec.j]),b):u);}
  const u=blend(blend(s,WHITE,base),inks[spec.i],a);return spec.j>=0?blend(u,inks[spec.j],b):u;
}
/** Forward digital replay of explicitly provided densities, for independent
 * tests and diagnostics; does NOT model measured opacity/ICC/trapping. */
export function screenV4PredictOverprint(substrateRgb:ScreenV4Rgb,inkA:ScreenV4Rgb,inkB:ScreenV4Rgb|undefined,a:number,b:number,whiteBase:number,model:ScreenV4BlendModel,opaqueSpace:'linear'|'encoded'='linear'):ScreenV4Rgb {
  const inks=[toLin(inkA),...(inkB?[toLin(inkB)]:[])];return toRgb(predict(toLin(substrateRgb),inks,{i:0,j:inkB?1:-1,base:2,model},sat(a),sat(b),sat(whiteBase),opaqueSpace));
}
const rgbKey=(x:ScreenV4Rgb)=>Math.round(x[0])*65536+Math.round(x[1])*256+Math.round(x[2]);
const quant=(x:number)=>Math.round(sat(x)*255)/255;
const setKey=(x:LinearCandidate)=>[...(x.a>=1/255?[x.spec.i]:[]),...(x.b>=1/255&&x.spec.j>=0?[x.spec.j]:[])].sort((a,b)=>a-b).join(',');
function actualCandidate(x:LinearCandidate,s:Vec,inks:Vec[],t:Target,lab:ScreenLab,penalty:number,allowBaseArtwork:boolean,allowFabric:boolean,opaqueSpace:'linear'|'encoded'='linear'):ColorCandidate|undefined {
  const a=quant(x.a),b=quant(x.b),base=quant(x.base);
  const active=Number(a>0)+Number(x.spec.j>=0&&b>0);
  if(!active&&!(base>0?allowBaseArtwork:allowFabric))return;
  const pred=predict(s,inks,x.spec,a,b,base,opaqueSpace),p=toRgb(pred),e=screenDeltaE2000(lab,screenRgbToLabD50(p));
  return {...x,a,b,base,pred,loss:loss(pred,t),e,score:e+Math.max(0,active-1)*penalty,key:setKey({...x,a,b})};
}
const cmp=(x:ColorCandidate,y:ColorCandidate)=>x.score-y.score||x.e-y.e||x.base-y.base||x.spec.i-y.spec.i||x.spec.j-y.spec.j||x.spec.model.localeCompare(y.spec.model);
class Metric {
  hist=new Float64Array(401);sum=0;max=0;mass=0;covered=0;
  add(e:number,w:number,threshold:number){this.hist[Math.min(400,Math.ceil(e*4))]+=w;this.mass+=w;this.sum+=e*w;this.max=Math.max(this.max,e);if(e<=threshold)this.covered+=w;}
  get(total:number):ScreenV4ModelMetric {if(!total)return {coverage:0,p95DeltaE:100,meanDeltaE:100,maxDeltaE:100};let sum=0,q=100;for(let i=0;i<this.hist.length;i++){sum+=this.hist[i];if(sum>=.95*total){q=i/4;break;}}
    const missing=Math.max(0,total-this.mass);return {coverage:100*this.covered/total,p95DeltaE:q,meanDeltaE:(this.sum+100*missing)/total,maxDeltaE:missing>1e-8?100:this.max};}
}
function components(mask:Uint8Array,w:number,h:number){const queue=new Int32Array(mask.length);let largest=0,count=0;for(let p=0;p<mask.length;p++)if(mask[p]){mask[p]=0;queue[0]=p;count++;let i=0,k=1;const add=(q:number)=>{if(mask[q]){mask[q]=0;queue[k++]=q;}};while(i<k){const q=queue[i++],x=q%w;if(x>0)add(q-1);if(x+1<w)add(q+1);if(q>=w)add(q-w);if(q+w<mask.length)add(q+w);}largest=Math.max(largest,k);}return {largest,count};}
/** Separable dilated anchor labels, using Chebyshev radius and unsigned
 * 32-bit sets. Counts actual native seed pixels, not inferred hue. There is
 * no invented endpoint support in transparent pixels. */
function neighborEvidence(labels:Int16Array,rgba:Uint8Array|Uint8ClampedArray,w:number,h:number,nInks:number,radius:number){
  const n=w*h,used=new Set<number>();for(let p=0;p<n;p++)if(labels[p]>=0&&rgba[p*4+3])used.add(labels[p]);
  // Two linear scans per distinct witnessed palette channel. Bound work
  // separately from the forward-fit budget; never silently pass a partial map.
  if(n*used.size*2>24_000_000)return;
  const flags=new Uint32Array(n),rowFlags=new Uint8Array(n);
  for(const label of used){const bit=(1<<label)>>>0;
    for(let y=0;y<h;y++){const off=y*w;let count=0;const anchor=(x:number)=>labels[off+x]===label&&rgba[(off+x)*4+3]>0?1:0;for(let x=0;x<=Math.min(radius,w-1);x++)count+=anchor(x);
      for(let x=0;x<w;x++){rowFlags[off+x]=count>0?1:0;const drop=x-radius,enter=x+radius+1;if(drop>=0)count-=anchor(drop);if(enter<w)count+=anchor(enter);}}
    for(let x=0;x<w;x++){let count=0;for(let y=0;y<=Math.min(radius,h-1);y++)count+=rowFlags[y*w+x];for(let y=0;y<h;y++){if(count>0)flags[y*w+x]|=bit;const drop=y-radius,enter=y+radius+1;if(drop>=0)count-=rowFlags[drop*w+x];if(enter<h)count+=rowFlags[enter*w+x];}}
  }return flags;
}
const badMetric:ScreenV4ModelMetric={coverage:0,p95DeltaE:100,meanDeltaE:100,maxDeltaE:100};
function empty(reason:'invalid'|'empty'):ScreenV4OverprintResult {return {complete:false,reason,diagnosticOnly:true,physicallyCalibrated:false,canConfirmPrintability:false,examinedPixels:0,visiblePixels:0,visibleMass:0,examinedMass:0,work:0,searchExhaustive:false,fittedCoverage:0,p95DeltaE:100,meanDeltaE:100,maxDeltaE:100,residualLargest:0,residualComponents:0,overlapCoverage:0,whiteBaseCoverage:0,ambiguousCoverage:0,localPairEvidence:{available:false,complete:false,pairPixels:0,witnessedPixels:0,unwitnessedPixels:0,witnessedDensityMass:0,unwitnessedDensityMass:0,unwitnessedLargest:0},paletteSupport:[],modelCounts:{'opaque-over':0,'multiply-screen':0},competing:{singleInk:{...badMetric},opaqueOver:{...badMetric},multiplyScreen:{...badMetric}}};}

/** A bounded sparse density solver. It fits raw unassociated artwork RGB
 * (the exact source alpha is preserved as an independent datum). Since ink
 * spectra, trapping, dot gain and screen order are unknown, even low errors
 * on a photograph are merely diagnostic. Callers must separately test
 * semantic suitability, independent pigment/shape evidence, palette stability,
 * and physical roles. */
export function fitScreenV4Overprint(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number,palette:readonly ScreenV4Ink[],options:ScreenV4OverprintOptions={}):ScreenV4OverprintResult {
  const substrate=options.substrateRgb??[255,255,255],n=width*height,maxWork=options.maxWork??(palette?.length>10?350_000:palette?.length>8?700_000:DEFAULT_WORK),threshold=options.maxDeltaE??5,penalty=options.sparsityPenalty??.35;
  const opaqueSpace=options.opaqueSpace??'linear',maxActive=options.maxActiveInks??2,models=options.models??['opaque-over','multiply-screen'],whiteMode=options.whiteBase??(options.allowWhiteBase?'auto':'none');
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||n>MAX_PIXELS||!(rgba instanceof Uint8Array||rgba instanceof Uint8ClampedArray)||rgba.length!==n*4||!Array.isArray(palette)||!palette.length||palette.length>MAX_PALETTE||!palette.every(p=>p&&rgbOk(p.rgb))||!rgbOk(substrate)||!Number.isInteger(maxWork)||maxWork<1||maxWork>MAX_WORK||!Number.isFinite(threshold)||threshold<0||threshold>100||!Number.isFinite(penalty)||penalty<0||penalty>10||!(maxActive===1||maxActive===2)||!models.length||models.some(x=>x!=='opaque-over'&&x!=='multiply-screen')||new Set(models).size!==models.length||!['none','solid','variable','auto'].includes(whiteMode)||opaqueSpace!=='linear'&&opaqueSpace!=='encoded')return empty('invalid');
  const evidence=options.localEvidence,radius=evidence?.radius??Math.min(12,Math.max(3,Math.round(Math.max(width,height)/100))),evaluation=options.evaluationMask,blockSize=options.blockSize;
  if(evaluation&&(!(evaluation instanceof Uint8Array)||evaluation.length!==n)||evidence&&(!(evidence.labels instanceof Int16Array)||evidence.labels.length!==n||!Number.isInteger(radius)||radius<1||radius>64||evidence.labels.some(v=>v< -1||v>=palette.length))||blockSize!==undefined&&(!Number.isInteger(blockSize)||blockSize<2||blockSize>256))return empty('invalid');
  const local=evidence?neighborEvidence(evidence.labels,rgba,width,height,palette.length,radius):undefined;
  const inkIds=new Set(palette.map(x=>rgbKey(x.rgb)));if(inkIds.size!==palette.length)return empty('invalid');
  const s=toLin(substrate),inks=palette.map(x=>toLin(x.rgb)),encodedS=toEncoded(s),encodedInks=inks.map(toEncoded);
  const baseModes:BaseMode[]=whiteMode==='solid'?[1]:whiteMode==='variable'?[2]:whiteMode==='auto'&&s.some(v=>v<1-1e-12)?[0,1]:[0];
  const singles:Spec[]=[],pairs:Spec[]=[];for(const model of models)for(const base of baseModes)for(let i=0;i<inks.length;i++){
    singles.push({i,j:-1,model,base});if(maxActive===2)for(let j=i+1;j<inks.length;j++)pairs.push({i,j,model,base});
  }
  // For large palettes, use color-bin proposals but refine and rank every
  // retained model on the exact RGB. The shortlist is never treated as proof
  // that an omitted model cannot fit. No percentage-area deletion occurs.
  const exhaustive=!!options.exhaustive||palette.length<=8||maxActive===1;
  const binCache=new Map<number,Spec[]>(),exactCache=new Map<number,Fit>(),anchorMap=new Map(palette.map((p,i)=>[rgbKey(p.rgb),i]));
  let work=0,budget=false;
  function candidate(spec:Spec,t:Target,coarse=false){if(work>=maxWork){budget=true;return;}work++;
    if(spec.model==='multiply-screen')return unmixScreen(spec,s,inks,t,coarse);
    if(opaqueSpace==='encoded'){const c=unmixOver(spec,encodedS,encodedInks,{v:toEncoded(t.v),w:[1,1,1]});const pred=fromEncoded(c.pred);return {...c,pred,loss:loss(pred,t)};}
    return unmixOver(spec,s,inks,t);
  }
  function shortlist(rgb:ScreenV4Rgb):Spec[] {
    if(exhaustive)return pairs;
    const key=(Math.floor(rgb[0]/16)*16+Math.floor(rgb[1]/16))*16+Math.floor(rgb[2]/16),old=binCache.get(key);if(old)return old;
    const t=target([Math.min(255,Math.floor(rgb[0]/16)*16+8),Math.min(255,Math.floor(rgb[1]/16)*16+8),Math.min(255,Math.floor(rgb[2]/16)*16+8)]),groups=new Map<string,LinearCandidate[]>();
    for(const spec of pairs){const c=candidate(spec,t,true);if(!c)break;const k=spec.model+'/'+spec.base;let a=groups.get(k);if(!a){a=[];groups.set(k,a);}a.push(c);}
    const out:Spec[]=[];for(const group of groups.values()){group.sort((a,b)=>a.loss-b.loss||a.spec.i-b.spec.i||a.spec.j-b.spec.j);out.push(...group.slice(0,8).map(x=>x.spec));}
    if(!budget)binCache.set(key,out);return out;
  }
  function fit(rgb:ScreenV4Rgb):Fit {
    const key=rgbKey(rgb),cached=exactCache.get(key);if(cached)return cached;
    const t=target(rgb),lab=screenRgbToLabD50(rgb),direct=anchorMap.get(key),allowBase=!!options.allowWhiteBaseArtwork,allowFabric=!!options.allowFabricEndpoint;
    const groups=new Map<string,LinearCandidate[]>();
    const add=(c:LinearCandidate|undefined)=>{if(!c)return;const active=Number(quant(c.a)>0)+Number(c.spec.j>=0&&quant(c.b)>0);if(!active&&!(quant(c.base)>0?allowBase:allowFabric))return;
      const k=c.spec.model+'/'+active;let g=groups.get(k);if(!g){g=[];groups.set(k,g);} // keep distinct ink sets for uncertainty
      const sk=setKey(c),old=g.findIndex(v=>setKey(v)===sk);if(old>=0){if(g[old].loss<=c.loss)return;g.splice(old,1);}g.push(c);g.sort((a,b)=>a.loss-b.loss||a.spec.i-b.spec.i||a.spec.j-b.spec.j);if(g.length>4)g.length=4;
    };
    let directCandidate:ColorCandidate|undefined;
    if(direct!==undefined){
      // A literal source ink anchor is positive evidence even if it is tiny
      // or lies inside a mixture gamut. Do not silently substitute two inks.
      for(const spec of singles.filter(x=>x.i===direct)){
        // A degenerate segment (e.g. opaque white on white cloth) must still
        // retain the author's explicit ink anchor instead of returning t=0.
        for(const base of spec.base===2?[0,1]:[spec.base===1?1:0]){
          if(work>=maxWork){budget=true;break;}work++;const pred=predict(s,inks,spec,1,0,base,opaqueSpace),c:LinearCandidate={spec,a:1,b:0,base,pred,loss:loss(pred,t)};add(c);
          const actual=actualCandidate(c,s,inks,t,lab,penalty,allowBase,allowFabric,opaqueSpace);
          if(actual&&actual.e<.01&&(!directCandidate||cmp(actual,directCandidate)<0))directCandidate=actual;
        }if(budget)break;
      }
      // If every enabled family has a direct exact fit, searching extra pairs
      // cannot improve the residual. This preserves literal anchors cheaply.
      if(directCandidate&&models.every(model=>[...groups.values()].some(g=>g.some(v=>v.spec.model===model&&toRgb(v.pred).every((x,i)=>x===rgb[i]))))){
        const all=[...groups.values()].flat().map(x=>actualCandidate(x,s,inks,t,lab,penalty,allowBase,allowFabric,opaqueSpace)).filter((v):v is ColorCandidate=>!!v).sort(cmp);
        const result:Fit={selected:directCandidate,single:directCandidate,opaque:all.find(x=>x.spec.model==='opaque-over'),screen:all.find(x=>x.spec.model==='multiply-screen'),ambiguous:false,directAnchor:direct};if(exactCache.size<MAX_CACHE&&!budget)exactCache.set(key,result);return result;
      }
    }
    for(const spec of singles){add(candidate(spec,t));if(budget)break;}
    if(!budget){for(const spec of shortlist(rgb)){add(candidate(spec,t));if(budget)break;}}
    // The rank prefilter uses weighted linear RGB; final ranking replays
    // quantised 8-bit density masks and measures approximate ΔE00 in Lab.
    const all=[...groups.values()].flat().map(x=>actualCandidate(x,s,inks,t,lab,penalty,allowBase,allowFabric,opaqueSpace)).filter((x):x is ColorCandidate=>!!x).sort(cmp);
    const selected=directCandidate??all[0],single=all.filter(x=>!x.key.includes(',')).sort((a,b)=>a.e-b.e||cmp(a,b))[0];
    const bestIn=(model:ScreenV4BlendModel)=>all.filter(x=>x.spec.model===model).sort((a,b)=>a.e-b.e||cmp(a,b))[0];
    const result:Fit={selected,single,opaque:bestIn('opaque-over'),screen:bestIn('multiply-screen'),alternatives:all,ambiguous:!!selected&&!directCandidate&&selected.e<=threshold&&all.some(c=>c.key!==selected.key&&c.e<=threshold&&Math.abs(c.score-selected.score)<=.5),directAnchor:directCandidate?direct:undefined};
    if(exactCache.size<MAX_CACHE&&!budget)exactCache.set(key,result);return result;
  }
  const support=palette.map((p,index)=>({index,id:p.id,rgb:p.rgb,pixels:0,densityMass:0,densityPercent:0,fittedDensityMass:0,fittedDensityPercent:0,directAnchorPixels:0,directAnchorMass:0}));
  let visiblePixels=0,visibleMass=0,examinedPixels=0,examinedMass=0,overlap=0,whiteMass=0,ambig=0,pairPixels=0,witnessedPixels=0,unwitnessedPixels=0,witnessedMass=0,unwitnessedMass=0;
  for(let p=0;p<n;p++)if(rgba[p*4+3]&&(!evaluation||evaluation[p])){visiblePixels++;visibleMass+=rgba[p*4+3]/255;}
  if(!visiblePixels)return empty('empty');
  const masks:ScreenV4OverprintMasks|undefined=options.includeMasks?{primary:new Int16Array(n).fill(-1),secondary:new Int16Array(n).fill(-1),primaryDensity:new Uint8Array(n),secondaryDensity:new Uint8Array(n),whiteBaseDensity:new Uint8Array(n),sourceAlpha:Uint8Array.from({length:n},(_,i)=>rgba[i*4+3]),model:new Uint8Array(n),alphaBaked:false,opaqueSpace}:undefined;
  const unsupported=evidence?new Uint8Array(n):undefined;
  const block=blockSize?{size:blockSize,columns:Math.ceil(width/blockSize),rows:Math.ceil(height/blockSize),visibleMass:new Float32Array(Math.ceil(width/blockSize)*Math.ceil(height/blockSize)),coverage:new Float32Array(Math.ceil(width/blockSize)*Math.ceil(height/blockSize)),meanDeltaE:new Float32Array(Math.ceil(width/blockSize)*Math.ceil(height/blockSize)),maxDeltaE:new Float32Array(Math.ceil(width/blockSize)*Math.ceil(height/blockSize))}:undefined;
  const addBlock=(p:number,e:number,alpha:number)=>{if(!block)return;const pos=Math.floor(Math.floor(p/width)/block.size)*block.columns+Math.floor((p%width)/block.size);block.visibleMass[pos]+=alpha;block.meanDeltaE[pos]+=e*alpha;block.maxDeltaE[pos]=Math.max(block.maxDeltaE[pos],e);if(e<=threshold)block.coverage[pos]+=alpha;};
  const isPair=(a:ColorCandidate)=>a.a>0&&a.b>0&&a.spec.j>=0;
  const witnessed=(a:ColorCandidate,p:number)=>!isPair(a)||!!local&&!!(local[p]&((1<<a.spec.i)>>>0))&&!!(local[p]&((1<<a.spec.j)>>>0));
  const residual=options.includeResidual?new Float32Array(n):undefined,bad=new Uint8Array(n),selM=new Metric(),singleM=new Metric(),opaqueM=new Metric(),screenM=new Metric(),counts:Record<ScreenV4BlendModel,number>={'opaque-over':0,'multiply-screen':0};
  for(let p=0;p<n;p++){
    const k=p*4,alpha=rgba[k+3]/255;if(!alpha||evaluation&&!evaluation[p])continue;
    if(budget){bad[p]=1;if(residual)residual[p]=100;addBlock(p,100,alpha);continue;}
    const q=fit([rgba[k],rgba[k+1],rgba[k+2]]);if(budget){bad[p]=1;if(residual)residual[p]=100;addBlock(p,100,alpha);continue;}
    examinedPixels++;examinedMass+=alpha;
    const proposed=q.selected;
    if(proposed&&isPair(proposed)){pairPixels++;const d=Math.min(proposed.a,proposed.b)*alpha;if(witnessed(proposed,p)){witnessedPixels++;witnessedMass+=d;}else if(evidence){unwitnessedPixels++;unwitnessedMass+=d;unsupported![p]=1;}}
    const a=proposed&&isPair(proposed)&&evidence?.requirePairWitness&&!witnessed(proposed,p)?q.alternatives?.find(v=>witnessed(v,p))??q.single:proposed;
    const e=a?.e??100;addBlock(p,e,alpha);selM.add(e,alpha,threshold);singleM.add(q.single?.e??100,alpha,threshold);opaqueM.add(q.opaque?.e??100,alpha,threshold);screenM.add(q.screen?.e??100,alpha,threshold);
    if(residual)residual[p]=e;if(e>threshold)bad[p]=1;
    if(!a)continue;counts[a.spec.model]++;
    if(a.a>0&&a.b>0)overlap+=Math.min(a.a,a.b)*alpha;whiteMass+=a.base*alpha;if(q.ambiguous)ambig+=alpha;
    const assign=(i:number,d:number)=>{if(i<0||!d)return;support[i].pixels++;support[i].densityMass+=d*alpha;if(e<=threshold)support[i].fittedDensityMass+=d*alpha;};assign(a.spec.i,a.a);assign(a.spec.j,a.b);
    if(q.directAnchor!==undefined){const z=support[q.directAnchor];z.directAnchorPixels++;z.directAnchorMass+=alpha;}
    if(masks){masks.primary[p]=a.a? a.spec.i:-1;masks.secondary[p]=a.b?a.spec.j:-1;masks.primaryDensity[p]=Math.round(a.a*255);masks.secondaryDensity[p]=Math.round(a.b*255);masks.whiteBaseDensity[p]=Math.round(a.base*255);masks.model[p]=a.spec.model==='opaque-over'?1:2;}
  }
  for(const x of support){x.densityPercent=100*x.densityMass/visibleMass;x.fittedDensityPercent=100*x.fittedDensityMass/visibleMass;}
  if(block)for(let i=0;i<block.visibleMass.length;i++)if(block.visibleMass[i]){block.coverage[i]=100*block.coverage[i]/block.visibleMass[i];block.meanDeltaE[i]/=block.visibleMass[i];}
  const m=selM.get(visibleMass),cc=components(bad,width,height);
  return {complete:!budget&&(!evidence||!!local)&&examinedPixels===visiblePixels,reason:budget||evidence&&!local?'budget':'ok',diagnosticOnly:true,physicallyCalibrated:false,canConfirmPrintability:false,examinedPixels,visiblePixels,visibleMass,examinedMass,work,searchExhaustive:exhaustive,fittedCoverage:m.coverage,p95DeltaE:m.p95DeltaE,meanDeltaE:m.meanDeltaE,maxDeltaE:m.maxDeltaE,residualLargest:cc.largest,residualComponents:cc.count,overlapCoverage:100*overlap/visibleMass,whiteBaseCoverage:100*whiteMass/visibleMass,ambiguousCoverage:100*ambig/visibleMass,localPairEvidence:{available:!!evidence,complete:!!local,pairPixels,witnessedPixels,unwitnessedPixels,witnessedDensityMass:witnessedMass,unwitnessedDensityMass:unwitnessedMass,unwitnessedLargest:unsupported?components(unsupported,width,height).largest:0},blockResiduals:block,paletteSupport:support,modelCounts:counts,competing:{singleInk:singleM.get(visibleMass),opaqueOver:opaqueM.get(visibleMass),multiplyScreen:screenM.get(visibleMass)},masks,residual};
}
/** Diagnostic coverage of one modeled ink or virtual white base (-1). No
 * film geometry; source alpha is baked exactly once here. */
export function screenV4OverprintCoverage(masks:ScreenV4OverprintMasks,index:number):Uint8Array {
  const n=masks.sourceAlpha.length,out=new Uint8Array(n);
  for(let p=0;p<n;p++){const d=index===-1?masks.whiteBaseDensity[p]:masks.primary[p]===index?masks.primaryDensity[p]:masks.secondary[p]===index?masks.secondaryDensity[p]:0;out[p]=Math.round(d*masks.sourceAlpha[p]/255);}return out;
}

/** Exact byte replay of the selected quantised density masks. RGB is zero
 * when unexamined/transparent; callers must score only modeled pixels or
 * explicitly penalize missing predictions. The original source alpha is
 * preserved, and no source alpha is multiplied into RGB. */
export function screenV4ReplayOverprint(masks:ScreenV4OverprintMasks,palette:readonly ScreenV4Ink[],substrateRgb:ScreenV4Rgb=[255,255,255]):Uint8ClampedArray {
  const n=masks.sourceAlpha.length,out=new Uint8ClampedArray(n*4),s=toLin(substrateRgb),inks=palette.map(x=>toLin(x.rgb));
  if(!inks.length||[masks.primary,masks.secondary,masks.primaryDensity,masks.secondaryDensity,masks.whiteBaseDensity,masks.model].some(x=>x.length!==n))throw Error('Invalid diagnostic mask replay');
  for(let p=0;p<n;p++){
    const k=p*4;out[k+3]=masks.sourceAlpha[p];if(!masks.model[p])continue;
    const i=masks.primary[p]>=0?masks.primary[p]:0,j=masks.secondary[p],a=masks.primaryDensity[p]/255,b=masks.secondaryDensity[p]/255,base=masks.whiteBaseDensity[p]/255;
    if(i>=inks.length||j>=inks.length||masks.model[p]>2)throw Error('Invalid diagnostic mask ink index');
    const model=masks.model[p]===1?'opaque-over':'multiply-screen';const rgb=toRgb(predict(s,inks,{i,j,model,base:2},a,b,base,masks.opaqueSpace));out.set(rgb,k);
  }return out;
}
