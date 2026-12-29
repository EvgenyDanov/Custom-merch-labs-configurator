/** Offline-only digital addition certificate. Previously confirmed source
 * swatches are retained verbatim; supplemental colors must improve actual
 * local reconstruction in a registered higher-resolution source, with a
 * corresponding premultiplied primary signal. Never confirms physical forms. */
import type {V2Rgb} from './screenV2Regions';
import type {V4ComparisonSample} from './screenV4Candidates';
import {checkV4HighResRegistration,type V4HighResReport,type V4HighResSupplement} from './screenV4HighRes';
import {fitScreenV4Overprint,screenV4ReplayOverprint,type ScreenV4OverprintOptions,type ScreenV4OverprintResult} from './screenV4Overprint';
import {validateV4Spatial} from './screenV4SpatialValidation';
import {screenRgbToLabD50} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';
import type {V4Pigment} from './screenV4Result';
type Pixels=Uint8Array|Uint8ClampedArray;
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,MAX_SUPPLEMENTS=8,MAX_WORK=10_000_000;
export interface V4HighResSelectionOptions {
  baselineConfirmed:boolean;substrateRgb?:V2Rgb;whiteBase?:ScreenV4OverprintOptions['whiteBase'];
  /** Budget of fit candidate evaluations across the entire intervention. */
  maxWork?:number;
}
export interface V4HighResSelectionSupport {rgb:V2Rgb;localDensityMass:number;localDensityPercent:number;grossSampleDensityPercent:number;localFittedMass:number;anchorPixels:number}
export interface V4HighResSelectionMetrics {
  sample:string;dimensions:[number,number];evaluatedPixels:number;evaluatedMass:number;
  coverage:number;p95:number;mean:number;max:number;
  baselineCoverage:number;baselineP95:number;baselineMean:number;baselineMax:number;
  /** Fraction of local source opacity with old error > 7 and with new error ≤ 6. */
  improvedMassPercent:number;alternativeInkMassPercent:number;
  baselineSpatialAccepted:boolean;alternativeSpatialAccepted:boolean;
  baselineSpatialReasons:string[];alternativeSpatialReasons:string[];
  baselineMissingFeatures:number;alternativeMissingFeatures:number;
  baselineProtectedLost:number;alternativeProtectedLost:number;
  baselineSupport:V4HighResSelectionSupport[];alternativeSupport:V4HighResSelectionSupport[];
  baselineEncodedChosen:number;alternativeEncodedChosen:number;
}
export interface V4HighResSelectionForward {
  projectedCells:number;positiveCells:number;signal:number;residualImprovement:number;signalRetained:number;
  baselineError:number;alternativeError:number;accepted:boolean;
}
export interface V4HighResSelectionTrial {
  rgb:V2Rgb;sampleName:string;accepted:boolean;reason:string;
  opaqueSupportPixels:number;coherentPixels:number;componentCount:number;largestExtent:number;
  metrics:V4HighResSelectionMetrics[];forward?:V4HighResSelectionForward;
}
export interface V4HighResSelectionResult {
  accepted:boolean;reason:string;diagnosticOnly:true;physicallyCalibrated:false;canConfirmPrintability:false;
  /** One bundled hypothesis: all prior swatches survive, and every new
   * swatch must survive independent leave-one-addition-out ablation. */
  palette:V2Rgb[];paletteSupport?:V4Pigment[];
  coverage?:number;p95?:number;trials:V4HighResSelectionTrial[];work:number;reportBudgetExceeded:boolean;
}
const hex=(c:V2Rgb)=>c.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const rgbOk=(x:V2Rgb)=>Array.isArray(x)&&x.length===3&&x.every(n=>Number.isInteger(n)&&n>=0&&n<=255);
const imageOk=(d:Pixels,w:number,h:number)=>Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w*h<=MAX_PIXELS&&
 (d instanceof Uint8Array||d instanceof Uint8ClampedArray)&&d.length===w*h*4;
const dist=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const at=(d:Pixels,p:number):V2Rgb=>[d[p*4],d[p*4+1],d[p*4+2]];
const dirs=[[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]] as const;
interface Geometry {mask:Uint8Array;opaquePixels:number;coherentPixels:number;components:number;extent:number}
/** Independent stricter core/line test (not reconstructed source). Exact-ish
 * stable opaque pixels, plus isolated true opaque marks with a coherent
 * local neighborhood. No global area threshold. */
function geometry(data:Pixels,w:number,h:number,rgb:V2Rgb):Geometry {
 const n=w*h,raw=new Uint8Array(n),positive=new Uint8Array(n),mask=new Uint8Array(n),seen=new Uint8Array(n),q=new Int32Array(n);let opaquePixels=0,coherentPixels=0,components=0,extent=0;
 for(let p=0;p<n;p++)if(data[p*4+3]>=247&&dist(at(data,p),rgb)<=10){raw[p]=1;opaquePixels++;}
 const index=(x:number,y:number)=>x>=0&&x<w&&y>=0&&y<h?y*w+x:-1;
 for(let p=0;p<n;p++)if(raw[p]){
  const x=p%w,y=Math.floor(p/w),c=at(data,p);let same=0,transparent=0,foreign=0,uniform=true,foreignColor:V2Rgb|undefined;
  for(const [dx,dy] of dirs){const t=index(x+dx,y+dy);if(t<0||data[t*4+3]<16){transparent++;continue;}
   if(raw[t]&&dist(c,at(data,t))<=10){same++;continue;}
   const nc=at(data,t);foreign++;if(data[t*4+3]<247||dist(c,nc)<25||foreignColor&&dist(foreignColor,nc)>12)uniform=false;foreignColor??=nc;
  }
  const line=[[1,0],[0,1],[1,1],[1,-1]].some(([dx,dy])=>{const a=index(x-dx,y-dy),b=index(x+dx,y+dy);return a>=0&&b>=0&&raw[a]&&raw[b]&&dist(c,at(data,a))<=10&&dist(c,at(data,b))<=10;});
  if(line||same>=3||data[4*p+3]===255&&dist(c,rgb)<=3&&(transparent===8||same===0&&foreign>=6&&uniform))positive[p]=1;
 }
 for(let p=0;p<n;p++)if(raw[p]&&!seen[p]){
  seen[p]=1;q[0]=p;let start=0,end=1,count=0,x0=w,x1=0,y0=h,y1=0;
  while(start<end){const k=q[start++],x=k%w,y=Math.floor(k/w);count+=positive[k];x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);for(const [dx,dy] of dirs){const z=index(x+dx,y+dy);if(z>=0&&raw[z]&&!seen[z]){seen[z]=1;q[end++]=z;}}}
  const span=Math.max(x1-x0+1,y1-y0+1);if(!(end===1&&count===1||end>=4&&count>=4&&span===2||span>=3&&count>=2&&count/end>=.20))continue;
  components++;extent=Math.max(extent,span);for(let i=0;i<end;i++){mask[q[i]]=1;coherentPixels++;}
 }
 return {mask,opaquePixels,coherentPixels,components,extent};
}
class Work {used=0;constructor(readonly max:number){}remaining(){return Math.max(0,this.max-this.used);}consume(x:number){this.used+=x;}}
interface FitReplay {
 output:Uint8ClampedArray;errors:Float32Array;chosenEncoded:number;coverage:number;p95:number;mean:number;max:number;
 evaluatedPixels:number;evaluatedMass:number;protectedLost:number;support:V4HighResSelectionSupport[];
 alternativeInkMassPercent:number;
}
function accumulate(hist:Float64Array,x:number,a:number){hist[Math.min(400,Math.ceil(x*4))]+=a;}
function quantile(hist:Float64Array,mass:number,p=.95){let n=0;for(let i=0;i<hist.length;i++){n+=hist[i];if(n>=p*mass)return i/4;}return 100;}
function fitLocal(data:Pixels,w:number,h:number,palette:V2Rgb[],evalMask:Uint8Array,protectedSwatches:readonly V2Rgb[],substrate:V2Rgb,whiteBase:ScreenV4OverprintOptions['whiteBase'],work:Work,targetInk?:V2Rgb):FitReplay|undefined {
 // Give the old and new palette the SAME generous local model family; the
 // old competitor is the smaller error of linear/encoded source-over plus
 // multiplicative reflectance. No artificial equipment or anchor count cap.
 const fits:ScreenV4OverprintResult[]=[],replays:Uint8ClampedArray[]=[];
 for(const opaqueSpace of ['linear','encoded'] as const){
  if(work.remaining()<1)return;
  const f=fitScreenV4Overprint(data,w,h,palette.map(rgb=>({rgb})),{substrateRgb:substrate,whiteBase,opaqueSpace,exhaustive:true,maxWork:work.remaining(),maxDeltaE:6,includeMasks:true,includeResidual:true,evaluationMask:evalMask});
  work.consume(f.work);if(!f.complete||!f.masks)return;
  fits.push(f);replays.push(screenV4ReplayOverprint(f.masks,palette.map(rgb=>({rgb})),substrate));
 }
 const output=new Uint8ClampedArray(data),errors=new Float32Array(w*h),hist=new Float64Array(401),protectedKeys=new Set(protectedSwatches.map(hex));
 const support:V4HighResSelectionSupport[]=palette.map(rgb=>({rgb,localDensityMass:0,localDensityPercent:0,grossSampleDensityPercent:0,localFittedMass:0,anchorPixels:0}));
 const labs=palette.map(screenRgbToLabD50),index=palette.findIndex(c=>targetInk&&hex(c)===hex(targetInk));
 let mass=0,sampleMass=0,good=0,sum=0,max=0,pixels=0,protectedLost=0,chosenEncoded=0,targetMass=0;
 for(let p=0;p<w*h;p++){
  const a=data[4*p+3]/255;sampleMass+=a;if(!a||!evalMask[p])continue;
  if(fits.some(f=>f.masks!.sourceAlpha[p]!==data[p*4+3]))return;
  const rgb=at(data,p),lab=screenRgbToLabD50(rgb),known=protectedKeys.has(hex(rgb))?palette.findIndex(c=>hex(c)===hex(rgb)):-1;
  // In addition to both fitted families, allow an actual full-density
  // literal opaque swatch fallback. This prevents a degenerate substrate
  // endpoint from making the old palette an unfairly weak competitor.
  let nearest=0,best=Infinity;for(let i=0;i<palette.length;i++){const e=screenDeltaE2000(lab,labs[i]);if(e<best){best=e;nearest=i;}}
  let chosen=-1;for(let i=0;i<2;i++)if(fits[i].masks!.model[p]){const e=screenDeltaE2000(lab,screenRgbToLabD50(at(replays[i],p)));if(e<best-1e-8){best=e;chosen=i;}}
  const d:number[]=new Array(palette.length).fill(0);let pred:V2Rgb;
  if(known>=0){pred=palette[known];best=0;d[known]=1;}
  else if(chosen<0){pred=palette[nearest];d[nearest]=1;}
  else{pred=at(replays[chosen],p);const m=fits[chosen].masks!;if(m.primary[p]>=0)d[m.primary[p]]+=m.primaryDensity[p]/255;if(m.secondary[p]>=0)d[m.secondary[p]]+=m.secondaryDensity[p]/255;if(chosen===1)chosenEncoded++;}
  output.set(pred,4*p);mass+=a;pixels++;errors[p]=best;sum+=a*best;max=Math.max(max,best);if(best<=6)good+=a;accumulate(hist,best,a);
  if(known>=0&&d[known]<.999)protectedLost++;
  for(let i=0;i<d.length;i++)if(d[i]){support[i].localDensityMass+=d[i]*a;if(best<=6)support[i].localFittedMass+=d[i]*a;if(hex(rgb)===hex(palette[i])&&d[i]>.999)support[i].anchorPixels++;}
  if(index>=0&&best<=6)targetMass+=d[index]*a;
 }
 if(!mass||!sampleMass)return;
 for(const x of support){x.localDensityPercent=100*x.localDensityMass/mass;x.grossSampleDensityPercent=100*x.localDensityMass/sampleMass;}
 return {output,errors,chosenEncoded,coverage:100*good/mass,p95:quantile(hist,mass),mean:sum/mass,max,evaluatedPixels:pixels,evaluatedMass:mass,protectedLost,support,alternativeInkMassPercent:100*targetMass/mass};
}
function metrics(data:Pixels,w:number,h:number,mask:Uint8Array,name:string,baseline:FitReplay,alternative:FitReplay):V4HighResSelectionMetrics {
 const a=validateV4Spatial(data,baseline.output,w,h),b=validateV4Spatial(data,alternative.output,w,h);
 let better=0;for(let p=0;p<w*h;p++)if(mask[p]&&data[p*4+3]&&baseline.errors[p]>7&&alternative.errors[p]<=6&&baseline.errors[p]-alternative.errors[p]>=3)better+=data[p*4+3]/255;
 return {sample:name,dimensions:[w,h],evaluatedPixels:alternative.evaluatedPixels,evaluatedMass:alternative.evaluatedMass,coverage:alternative.coverage,p95:alternative.p95,mean:alternative.mean,max:alternative.max,
  baselineCoverage:baseline.coverage,baselineP95:baseline.p95,baselineMean:baseline.mean,baselineMax:baseline.max,improvedMassPercent:100*better/alternative.evaluatedMass,alternativeInkMassPercent:alternative.alternativeInkMassPercent,
  baselineSpatialAccepted:a.accepted,alternativeSpatialAccepted:b.accepted,baselineSpatialReasons:a.reasonCodes,alternativeSpatialReasons:b.reasonCodes,baselineMissingFeatures:a.missingFeatureComponents,alternativeMissingFeatures:b.missingFeatureComponents,baselineProtectedLost:baseline.protectedLost,alternativeProtectedLost:alternative.protectedLost,
  baselineSupport:baseline.support,alternativeSupport:alternative.support,baselineEncodedChosen:baseline.chosenEncoded,alternativeEncodedChosen:alternative.chosenEncoded};
}
interface Cell {oldDelta:[number,number,number];newDelta:[number,number,number]}
function forward(primary:Pixels,w:number,h:number,hi:V4ComparisonSample,mask:Uint8Array,old:FitReplay,next:FitReplay):{metrics:V4HighResSelectionForward;mask:Uint8Array}{
 const sx=hi.width/w,sy=hi.height/h,den=sx*sy,cells=new Map<number,Cell>(),primaryMask=new Uint8Array(w*h);
 for(let p=0;p<mask.length;p++)if(mask[p]){
  const x=p%hi.width,y=Math.floor(p/hi.width),a=hi.data[4*p+3]/255;
  for(let yy=Math.floor(y/sy);yy<Math.min(h,Math.ceil((y+1)/sy));yy++)for(let xx=Math.floor(x/sx);xx<Math.min(w,Math.ceil((x+1)/sx));xx++){
   const dx=Math.min(x+1,(xx+1)*sx)-Math.max(x,xx*sx),dy=Math.min(y+1,(yy+1)*sy)-Math.max(y,yy*sy);if(dx<=0||dy<=0||xx<0||yy<0)continue;const q=yy*w+xx,v=cells.get(q)??{oldDelta:[0,0,0],newDelta:[0,0,0]},weight=dx*dy*a/den;
   for(let k=0;k<3;k++){v.oldDelta[k]+=(hi.data[4*p+k]-old.output[4*p+k])*weight;v.newDelta[k]+=(hi.data[4*p+k]-next.output[4*p+k])*weight;}cells.set(q,v);
  }
 }
 let signal=0,gain=0,dot=0,norm=0,count=0,positive=0,baselineError=0,alternativeError=0;
 for(const [p,v] of cells){
  const d=v.oldDelta.map((x,k)=>x-v.newDelta[k]),s=d.reduce((t,x)=>t+Math.abs(x),0);if(s<1.5)continue;
  const x=p%w,y=Math.floor(p/w),x0=x*sx,x1=(x+1)*sx,y0=y*sy,y1=(y+1)*sy;const full=[0,0,0];
  // Exact area-averaged premultiplied high source in only affected cells.
  // Never confuse straight-alpha RGB with already composited RGB.
  for(let yy=Math.floor(y0);yy<Math.min(hi.height,Math.ceil(y1));yy++)for(let xx=Math.floor(x0);xx<Math.min(hi.width,Math.ceil(x1));xx++){
   const dx=Math.min(x1,xx+1)-Math.max(x0,xx),dy=Math.min(y1,yy+1)-Math.max(y0,yy);if(dx<=0||dy<=0||xx<0||yy<0)continue;const j=4*(yy*hi.width+xx),a=hi.data[j+3]*dx*dy/(den*255);for(let k=0;k<3;k++)full[k]+=a*hi.data[j+k];
  }
  const alpha=primary[4*p+3]/255;let eb=0,en=0;
  for(let k=0;k<3;k++){const target=primary[4*p+k]*alpha,without=full[k]-v.oldDelta[k],withInk=full[k]-v.newDelta[k];eb+=Math.abs(target-without);en+=Math.abs(target-withInk);dot+=d[k]*(target-without);norm+=d[k]*d[k];}
  count++;signal+=s;gain+=eb-en;baselineError+=eb;alternativeError+=en;if(eb>en)positive++;if(alpha)primaryMask[p]=1;
 }
 const improvement=signal?gain/signal:0,retained=norm?dot/norm:0;
 const accepted=count>0&&signal>=10&&positive/count>=.60&&improvement>=.30&&retained>=.4&&retained<=1.8;
 return {metrics:{projectedCells:count,positiveCells:positive,signal,residualImprovement:improvement,signalRetained:retained,baselineError,alternativeError,accepted},mask:primaryMask};
}
function trial(s:V4HighResSupplement):V4HighResSelectionTrial{return {rgb:s.rgb,sampleName:s.sampleName,accepted:false,reason:'Hypothesis not verified.',opaqueSupportPixels:0,coherentPixels:0,componentCount:0,largestExtent:0,metrics:[]};}
/** Independent adjudication for an already confirmed source palette +
 * proposed high-resolution supplements. The old palette is not removed or
 * changed. New swatches are each ablated against old+ALL other additions;
 * acceptance requires positive local superiority, not a global RGB score. */
export function fitV4HighResSelection(data:Pixels,w:number,h:number,comparisonSamples:readonly V4ComparisonSample[],baselinePalette:readonly V4Pigment[],report:V4HighResReport,options:V4HighResSelectionOptions):V4HighResSelectionResult {
 const old=baselinePalette?.map(p=>p.rgb)??[],adds=report?.supplements?.map(s=>s.rgb)??[],palette=[...old,...adds],maxWork=options?.maxWork??2_500_000;
 const work=new Work(maxWork),trials:V4HighResSelectionTrial[]=[];
 const finish=(reason:string,accepted=false,paletteSupport?:V4Pigment[],coverage?:number,p95?:number):V4HighResSelectionResult=>({accepted,reason,diagnosticOnly:true,physicallyCalibrated:false,canConfirmPrintability:false,palette,trials,work:work.used,reportBudgetExceeded:!!report?.budgetExceeded,...(paletteSupport?{paletteSupport}:{}),...(coverage!==undefined?{coverage}:{}),...(p95!==undefined?{p95}:{})});
 const substrate=options?.substrateRgb??[255,255,255],whiteBase=options?.whiteBase??'none';
 if(!options?.baselineConfirmed||!imageOk(data,w,h)||!Array.isArray(comparisonSamples)||!Array.isArray(baselinePalette)||!baselinePalette.length||!Array.isArray(report?.supplements)||!Array.isArray(report?.sampleChecks)||!adds.length||adds.length>MAX_SUPPLEMENTS||palette.length>MAX_PALETTE||!palette.every(rgbOk)||new Set(palette.map(hex)).size!==palette.length||!baselinePalette.every(p=>Number.isFinite(p.coverage)&&p.coverage>0&&p.coverage<=100)||!rgbOk(substrate)||!['none','solid','variable','auto'].includes(whiteBase)||!Number.isInteger(maxWork)||maxWork<1||maxWork>MAX_WORK)return finish('Invalid or unconfirmed baseline/addition input; no palette changed.');
 const support:V4Pigment[]=baselinePalette.map(p=>({rgb:p.rgb,coverage:p.coverage}));let coverage=100,p95=0;
 for(const proposal of report.supplements){
  const t=trial(proposal);trials.push(t);
  const samples=comparisonSamples.filter(s=>(s.name??'alternate')===proposal.sampleName&&Math.max(s.width,s.height)===proposal.sampleSide),registered=report.sampleChecks.filter(s=>s.accepted&&s.sampleName===proposal.sampleName&&s.sampleSide===proposal.sampleSide);
  if(samples.length!==1||registered.length!==1||!imageOk(samples[0].data,samples[0].width,samples[0].height)||!checkV4HighResRegistration(data,w,h,samples[0]).accepted){t.reason='Actual higher-resolution source was not uniquely registered.';return finish(t.reason);}
  if(!proposal.hypothetical||!Number.isFinite(proposal.independentPixels)||proposal.independentPixels<1||!Number.isFinite(proposal.projectedSignal)||proposal.projectedSignal<10||!Number.isFinite(proposal.projectionResidualImprovement)||proposal.projectionResidualImprovement<.3||!Number.isFinite(proposal.projectionSignalRetained)||proposal.projectionSignalRetained<.4||proposal.projectionSignalRetained>1.8){t.reason='Supplement has no positive independent geometry/forward proposal.';return finish(t.reason);}
  const hi=samples[0],g=geometry(hi.data,hi.width,hi.height,proposal.rgb);Object.assign(t,{opaqueSupportPixels:g.opaquePixels,coherentPixels:g.coherentPixels,componentCount:g.components,largestExtent:g.extent});
  if(!g.coherentPixels||!g.components){t.reason='No actual stable opaque core, uninterrupted line, or coherent detached mark at higher resolution.';return finish(t.reason);}
  // Removing just this addition tests its unique necessity even when a
  // previous proposal mistakenly supplied several shades of the same ink.
  const ablated=palette.filter(c=>hex(c)!==hex(proposal.rgb));
  const highOld=fitLocal(hi.data,hi.width,hi.height,ablated,g.mask,old,substrate,whiteBase,work),highNew=fitLocal(hi.data,hi.width,hi.height,palette,g.mask,old,substrate,whiteBase,work,proposal.rgb);
  if(!highOld||!highNew){t.reason='Incomplete bounded fit on actual high-resolution anchor support.';return finish(t.reason);}
  const highMetrics=metrics(hi.data,hi.width,hi.height,g.mask,hi.name??'higher-source',highOld,highNew);t.metrics.push(highMetrics);
  const independent=highMetrics.alternativeSpatialAccepted&&highMetrics.baselineProtectedLost===0&&highMetrics.alternativeProtectedLost===0&&highMetrics.coverage>=98.5&&highMetrics.p95<=6&&highMetrics.alternativeInkMassPercent>=65&&highMetrics.improvedMassPercent>=65&&highMetrics.baselineMean-highMetrics.mean>=4&&highMetrics.baselineP95>7;
  if(!independent){t.reason='Old/other swatches can reproduce the local anchor, or new local fidelity/support was not demonstrated.';return finish(t.reason);}
  const f=forward(data,w,h,hi,g.mask,highOld,highNew);t.forward=f.metrics;if(!f.metrics.accepted){t.reason='Higher-source difference does not survive in the actual primary sample.';return finish(t.reason);}
  const primaryOld=fitLocal(data,w,h,ablated,f.mask,old,substrate,whiteBase,work),primaryNew=fitLocal(data,w,h,palette,f.mask,old,substrate,whiteBase,work,proposal.rgb);
  if(!primaryOld||!primaryNew){t.reason='Incomplete bounded fit on registered primary cells.';return finish(t.reason);}
  const lowMetrics=metrics(data,w,h,f.mask,'primary',primaryOld,primaryNew);t.metrics.push(lowMetrics);
  // The diluted trace can already be numerically explainable in primary
  // RGB, so its independent forward direction (above), not a forced pure
  // primary anchor, corroborates the genuine higher-source new color.
  const lowPass=lowMetrics.alternativeSpatialAccepted&&lowMetrics.baselineProtectedLost===0&&lowMetrics.alternativeProtectedLost===0&&lowMetrics.coverage>=98.5&&lowMetrics.p95<=6&&lowMetrics.mean<=lowMetrics.baselineMean+.25&&lowMetrics.coverage>=lowMetrics.baselineCoverage-1;
  if(!lowPass){t.reason='Supplemented palette fails independent reconstruction of the actual primary trace.';return finish(t.reason);}
  const p=highMetrics.alternativeSupport.find(x=>hex(x.rgb)===hex(proposal.rgb));if(!p||p.grossSampleDensityPercent<=0){t.reason='No positive high-resolution density support for added ink.';return finish(t.reason);}
  support.push({rgb:proposal.rgb,coverage:p.grossSampleDensityPercent});coverage=Math.min(coverage,highMetrics.coverage,lowMetrics.coverage);p95=Math.max(p95,highMetrics.p95,lowMetrics.p95);
  t.accepted=true;t.reason='Independent high-resolution anchor cannot be reconstructed by existing/other swatches; primary trace corroborates addition.';
 }
 return finish('Every supplemental swatch passed localized ablation, registered forward trace, and independent spatial reconstruction; original confirmed swatches retained.',true,support,coverage,p95);
}
