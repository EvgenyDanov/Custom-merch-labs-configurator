import {screenDeltaE2000} from './screenAnalysis';
import {screenRgbToLabD50,type ScreenLab} from './screenColorLab';

/** Independent, DIGITAL fidelity check for V4 hypotheses. It is not a
 * physical press/plate certificate, nor a photographic suitability test.
 * Nothing here fits a model or chooses its inks; keep the external photo
 * veto and independent source-ink witness even if reconstruction is exact. */
export type V4SpatialPixels=Uint8Array|Uint8ClampedArray;
export interface V4SpatialValidationOptions {
  /** Error above this threshold is a high-error residual (Delta E 00). */
  errorThreshold?:number;
  minCoverage?:number;
  maxP95?:number;
  maxMean?:number;
  maxSpatialP95?:number;
  maxPartitionP95?:number;
  /** Alpha-equivalent residual area / total visible ink-weight. */
  maxCoherentResidualFraction?:number;
}
export interface V4SpatialStatistics {
  visibleWeight:number;
  coverage:number;
  p95:number;
  mean:number;
  max:number;
  highErrorWeight:number;
}
export interface V4SpatialBlockScale extends V4SpatialStatistics { size:number; shiftedP95:number; shiftedMax:number; blocks:number; shiftedBlocks:number }
export interface V4SpatialFold extends V4SpatialStatistics { fold:0|1|2|3 }
export interface V4SpatialComponent {
  pixels:number; weight:number; meanError:number; maxError:number;
  bbox:[number,number,number,number]; interiorWeight:number;
  erasedFeature:boolean; introducedFeature:boolean; coherentResidual:boolean;
  /** Stable visible low-opacity source structure, not an isolated fringe texel. */
  lowOpacityFeature:boolean;
}
export type V4SpatialReason='invalid-input'|'invalid-options'|'alpha-mismatch'|'empty-image'|'native-coverage'|'native-p95'|'native-mean'|'spatial-p95'|'partition-p95'|'independent-feature-loss'|'introduced-feature'|'coherent-residual';
export interface V4SpatialValidation extends V4SpatialStatistics {
  accepted:boolean;
  status:'accepted'|'rejected'|'invalid';
  reasonCodes:V4SpatialReason[];
  interpretation:'digital-reconstruction-only';
  /** A perfect fit may be a photo/process image: always assess applicability separately. */
  applicability:'not-assessed';
  alphaMatches:boolean;
  largestResidual:number;
  largestResidualWeight:number;
  residualComponents:number;
  /** Bounded number of reported examples, counts always cover all components. */
  componentExamples:V4SpatialComponent[];
  missingFeatureComponents:number;
  introducedFeatureComponents:number;
  coherentResidualComponents:number;
  highErrorMass:number;
  spatialP95:[number,number];
  spatialMax:[number,number];
  blocks:V4SpatialBlockScale[];
  partitionBlockSize:number;
  partitions:V4SpatialFold[];
  /** Partition metrics are independent, disjoint spatial blocks, not proof
   * that the caller trained on complementary blocks. The verifier never
   * trains, estimates colors or takes data-driven split decisions. */
  trainingExclusionVerified:false;
}

const MAX_PIXELS=1_048_576,MAX_SIDE=2048,MAX_EXAMPLES=24;
const DEFAULTS:Required<V4SpatialValidationOptions>={errorThreshold:7,minCoverage:98.5,maxP95:6,maxMean:3,maxSpatialP95:6,maxPartitionP95:10,maxCoherentResidualFraction:.0045};
// Threshold values are diagnostic safety/fidelity hypotheses, NOT measured
// print tolerances. Exposed bounded options are for reproducible experiments.
function parseOptions(options:V4SpatialValidationOptions):Required<V4SpatialValidationOptions>|undefined{
  if(!options||typeof options!=='object')return;
  const o={...DEFAULTS,...options};
  if(Object.keys(options).some(k=>!Object.hasOwn(DEFAULTS,k)))return;
  const bounds:Record<keyof typeof DEFAULTS,[number,number]>={errorThreshold:[3,20],minCoverage:[90,100],maxP95:[0,20],maxMean:[0,20],maxSpatialP95:[0,20],maxPartitionP95:[0,25],maxCoherentResidualFraction:[.0001,.02]};
  for(const key of Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]){const v=o[key],b=bounds[key];if(typeof v!=='number'||!Number.isFinite(v)||v<b[0]||v>b[1])return;}
  return o;
}
function validDimensions(w:number,h:number){return Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>=1&&h>=1&&w<=MAX_SIDE&&h<=MAX_SIDE&&w*h<=MAX_PIXELS;}
function isPixels(d:unknown):d is V4SpatialPixels{return d instanceof Uint8Array||d instanceof Uint8ClampedArray;}
const rgbKey=(d:V4SpatialPixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];
const rgb=(k:number):[number,number,number]=>[Math.floor(k/65536),(k>>8)&255,k&255];
function metric(){
  const labs=new Map<number,ScreenLab>(),pairs=new Map<number,number>();
  const lab=(k:number)=>{const prev=labs.get(k);if(prev)return prev;const v=screenRgbToLabD50(rgb(k));if(labs.size<32768)labs.set(k,v);return v;};
  return (a:number,b:number)=>{if(a===b)return 0;const k=Math.min(a,b)*16777216+Math.max(a,b),old=pairs.get(k);if(old!==undefined)return old;const de=screenDeltaE2000(lab(a),lab(b));if(pairs.size<65536)pairs.set(k,de);return de;};
}
const BYTE_VALUES=Float64Array.from({length:256},(_,i)=>i);
const LINEAR=Float64Array.from({length:256},(_,i)=>{const v=i/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
function linearRgbToLab(r:number,g:number,b:number):ScreenLab{
  // Continuous linear-light weighted means: use same D50 transform as the
  // main matcher without re-quantizing to 8 bits after spatial filtering.
  const f=(t:number)=>t>216/24389?Math.cbrt(t):(24389/27*t+16)/116;
  const x=f((.4360747*r+.3850649*g+.1430804*b)/.96422),y=f(.2225045*r+.7168786*g+.0606169*b),z=f((.0139322*r+.0971045*g+.7141733*b)/.82521);
  return [116*y-16,500*(x-y),200*(y-z)];
}
class Statistics {
  weight=0; errorSum=0; max=0; high=0;
  // Quarter Delta E precision; upward binning gives conservative p95.
  private hist=new Float64Array(801);
  add(error:number,weight:number,cutoff:number){if(!weight)return;this.weight+=weight;this.errorSum+=error*weight;this.max=Math.max(this.max,error);if(error>cutoff)this.high+=weight;this.hist[Math.min(800,Math.ceil(error*4))]+=weight;}
  finish():V4SpatialStatistics{
    let p95=0,acc=0;if(this.weight){const target=this.weight*.95;for(let i=0;i<this.hist.length;i++){acc+=this.hist[i];if(acc>=target){p95=i/4;break;}}}
    return {visibleWeight:this.weight,coverage:this.weight?Math.max(0,100-100*this.high/this.weight):0,p95,mean:this.weight?this.errorSum/this.weight:0,max:this.max,highErrorWeight:this.high};
  }
}

/** Four disjoint whole spatial-block folds; fixed before seeing image RGB.
 * A caller may train on the complement of a chosen fold. Splitting random
 * pixels is not equivalent: nearby pixels are highly correlated. */
export function v4SpatialPartitionBlockSize(w:number,h:number):number{
  if(!validDimensions(w,h))return 0;
  return Math.max(8,Math.ceil(Math.max(w,h)/16));
}
export function v4SpatialPartition(x:number,y:number,w:number,h:number):0|1|2|3 {
  if(!validDimensions(w,h)||!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||x<0||y<0||x>=w||y>=h)throw new RangeError('Invalid spatial partition coordinate');
  const size=v4SpatialPartitionBlockSize(w,h);
  return ((Math.floor(x/size)&1)+2*(Math.floor(y/size)&1)) as 0|1|2|3;
}

/** Two different grid origins per scale prevent a feature or cancellation
 * from being privileged by its exact bounding-box/discrete sampling origin.
 * Accumulate premultiplied linear-light RGB and divide by visible alpha mass
 * exactly once. Identical source/predicted alpha was previously established. */
class SpatialGrid {
  private sums:Float64Array;
  private cols:number;
  private count=0;
  constructor(private w:number,h:number,private size:number,private shift:number){
    this.cols=Math.ceil((w+shift)/size);this.sums=new Float64Array(this.cols*Math.ceil((h+shift)/size)*7);
  }
  add(x:number,y:number,a:number,src:number,pred:number){
    const k=(Math.floor((x+this.shift)/this.size)+this.cols*Math.floor((y+this.shift)/this.size))*7,s=this.sums;
    if(!s[k])this.count++;
    s[k]+=a;s[k+1]+=a*LINEAR[src>>16];s[k+2]+=a*LINEAR[(src>>8)&255];s[k+3]+=a*LINEAR[src&255];
    s[k+4]+=a*LINEAR[pred>>16];s[k+5]+=a*LINEAR[(pred>>8)&255];s[k+6]+=a*LINEAR[pred&255];
  }
  finish(cutoff:number){
    const stats=new Statistics(),s=this.sums;
    for(let k=0;k<s.length;k+=7){const a=s[k];if(!a)continue;
      const same=s[k+1]===s[k+4]&&s[k+2]===s[k+5]&&s[k+3]===s[k+6];
      const e=same?0:screenDeltaE2000(linearRgbToLab(s[k+1]/a,s[k+2]/a,s[k+3]/a),linearRgbToLab(s[k+4]/a,s[k+5]/a,s[k+6]/a));
      stats.add(e,a,cutoff);
    }
    return {...stats.finish(),count:this.count};
  }
}

/** Residual topology with an independent, symmetric disappearance/addition
 * witness. A shifted straight boundary usually retains matching neighboring
 * source/predicted interiors on opposite sides, unlike an isolated lost hue
 * surrounded by unchanged color. High contrast line and micro-island
 * features cannot be hidden behind the alpha-weighted global averages. */
function components(original:V4SpatialPixels,predicted:V4SpatialPixels,w:number,h:number,errors:Float32Array,cutoff:number,totalWeight:number,maxFraction:number,de:(a:number,b:number)=>number){
  const n=w*h,mask=new Uint8Array(n),visited=new Uint8Array(n),queue=new Int32Array(n);
  for(let p=0;p<n;p++)if(original[p*4+3]&&errors[p]>cutoff)mask[p]=1;
  let residualComponents=0,largestResidual=0,largestResidualWeight=0,missingFeatureComponents=0,introducedFeatureComponents=0,coherentResidualComponents=0;
  const componentExamples:V4SpatialComponent[]=[];
  // Four-connected boundaries and eight-connected components preserve
  // diagonal strokes without allowing corner-only contacts to masquerade as
  // interior or high-confidence contextual evidence.
  const strength=Math.max(12,cutoff*1.5);
  // A reconstructed shade can be on the local ink's RGB direction despite
  // a large lightness difference. This local cue is used only when raw
  // source is strongly discrepant, not to infer palettes or physical ink.
  const sameRgbDirection=(a:number,b:number)=>{
    const ac=rgb(a),bc=rgb(b),am=Math.max(...ac),bm=Math.max(...bc);
    return am>=16&&bm>=16&&Math.max(...ac.map((v,i)=>Math.abs(v/am-bc[i]/bm)))<=.10;
  };
  for(let p=0;p<n;p++)if(mask[p]&&!visited[p]){
    let head=0,tail=1;queue[0]=p;visited[p]=1;residualComponents++;
    let weight=0,sum=0,max=0,strongWeight=0,interiorWeight=0,x0=w,y0=h,x1=0,y1=0;
    let boundary=0,transparent=0,erase=0,create=0,sourceContinuity=0,predContinuity=0,sourceContrast=0,predContrast=0;
    let lowWeight=0,lowStableWeight=0,lowStablePixels=0,lowBoundary=0,lowTransparent=0,lowContinuation=0,lowErased=0;
    while(head<tail){
      const q=queue[head++],x=q%w,y=Math.floor(q/w),a=original[q*4+3]/255,error=errors[q];
      x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
      weight+=a;sum+=a*error;max=Math.max(max,error);
      const strong=a>=.5&&error>=strength;if(strong)strongWeight+=a;
      const lowStrong=a<.5&&error>=Math.max(18,strength);
      // A low-alpha source RGB is still authored artwork (straight alpha).
      // Require a coherent constant-color/alpha neighborhood before giving
      // it independent veto power. A tiny isolated noisy fringe is not
      // evidence; an interior patch or an uninterrupted thin stroke is.
      if(lowStrong){
        lowWeight+=a;
        const stable=(xx:number,yy:number)=>{
          if(xx<0||xx>=w||yy<0||yy>=h)return false;
          const r=yy*w+xx,i=q*4,j=r*4;
          return mask[r]!==0&&errors[r]>=Math.max(18,strength)&&
            original[j+3]>0&&original[j+3]<128&&Math.abs(original[i+3]-original[j+3])<=2&&
            Math.abs(original[i]-original[j])<=3&&Math.abs(original[i+1]-original[j+1])<=3&&Math.abs(original[i+2]-original[j+2])<=3;
        };
        let core=true;
        for(let dy=-1;dy<=1&&core;dy++)for(let dx=-1;dx<=1;dx++)if(!stable(x+dx,y+dy)){core=false;break;}
        const line=(dx:number,dy:number)=>stable(x-dx,y-dy)&&stable(x-2*dx,y-2*dy)&&stable(x+dx,y+dy)&&stable(x+2*dx,y+2*dy);
        if(core||line(1,0)||line(0,1)||line(1,1)||line(1,-1)){lowStableWeight+=a;lowStablePixels++;}
      }
      let allInner=true;
      const visit=(xx:number,yy:number,edge:boolean)=>{
        if(xx<0||xx>=w||yy<0||yy>=h){if(edge){allInner=false;if(strong)transparent+=a;if(lowStrong)lowTransparent+=a;}return;}
        const r=yy*w+xx;
        if(mask[r]){if(!visited[r]){visited[r]=1;queue[tail++]=r;}return;}
        if(!edge)return;
        allInner=false;
        const b=original[r*4+3]/255;
        if(lowStrong){
          if(!b)lowTransparent+=a;
          else{
            // Use raw source RGB regardless of adjacent opacity: source
            // continuity into a higher-alpha interior defeats the false
            // inference that an antialias fringe is a stand-alone color.
            const m=Math.min(a,b),sq=rgbKey(original,q),sr=rgbKey(original,r),pq=rgbKey(predicted,q),pr=rgbKey(predicted,r);
            const es=de(sq,sr),ep=de(pq,pr);
            lowBoundary+=m;if(es<=6||sameRgbDirection(sq,sr))lowContinuation+=m;
            if(es>=strength&&(ep<=6||sameRgbDirection(pq,pr)))lowErased+=m;
          }
        }
        if(!strong)return;
        if(b<.125){transparent+=a;return;}
        // Ignore low-alpha fringes for independent-color boundary proof.
        if(b<.5)return;
        const m=Math.min(a,b);boundary+=m;
        const es=de(rgbKey(original,q),rgbKey(original,r)),ep=de(rgbKey(predicted,q),rgbKey(predicted,r));
        if(es<=6)sourceContinuity+=m;if(ep<=6)predContinuity+=m;
        if(es>=strength)sourceContrast+=m;if(ep>=strength)predContrast+=m;
        if(es>=strength&&ep<=6)erase+=m;
        if(ep>=strength&&es<=6)create+=m;
      };
      visit(x-1,y,true);visit(x+1,y,true);visit(x,y-1,true);visit(x,y+1,true);
      visit(x-1,y-1,false);visit(x+1,y-1,false);visit(x-1,y+1,false);visit(x+1,y+1,false);
      if(allInner)interiorWeight+=a;
    }
    largestResidual=Math.max(largestResidual,tail);largestResidualWeight=Math.max(largestResidualWeight,weight);
    // One salient fully/mostly opaque pixel can establish an accent; a tiny
    // low-opacity difference on a JPEG/AA fringe cannot. Relative *boundary*
    // contrast and lack of continuation distinguish ordinary edge motion.
    // If a thin novel stripe lies exactly between two different fills, its
    // predictor may erase it into just ONE of the fills. The flattened
    // boundary then covers only half of its perimeter; require an additional
    // opposing-endpoint witness, rejecting ordinary linear/encoded AA
    // intermediate samples instead of simply lowering the perimeter gate.
    const offChordWitness=(d:V4SpatialPixels)=>{
      const project=(c:number,a:number,b:number,linear:boolean)=>{
        const [cr,cg,cb]=rgb(c),[ar,ag,ab]=rgb(a),[br,bg,bb]=rgb(b);
        const vals=linear?LINEAR:BYTE_VALUES;
        const x=vals[ar],y=vals[ag],z=vals[ab],dx=vals[br]-x,dy=vals[bg]-y,dz=vals[bb]-z,den=dx*dx+dy*dy+dz*dz;
        const t=den?Math.max(0,Math.min(1,((vals[cr]-x)*dx+(vals[cg]-y)*dy+(vals[cb]-z)*dz)/den)):0;
        const lab=linear?linearRgbToLab(x+t*dx,y+t*dy,z+t*dz):screenRgbToLabD50([x+t*dx,y+t*dy,z+t*dz]);
        return screenDeltaE2000(screenRgbToLabD50([cr,cg,cb]),lab);
      };
      for(let j=0;j<tail;j++){
        const q=queue[j],x=q%w,y=Math.floor(q/w);if(original[q*4+3]<128||errors[q]<strength)continue;
        const check=(a:number,b:number)=>{
          if(mask[a]||mask[b]||original[a*4+3]<128||original[b*4+3]<128)return false;
          const c=rgbKey(d,q),aa=rgbKey(d,a),bb=rgbKey(d,b);
          if(de(aa,bb)<strength||de(c,aa)<strength||de(c,bb)<strength)return false;
          return project(c,aa,bb,false)>6&&project(c,aa,bb,true)>6;
        };
        if(x>0&&x+1<w&&check(q-1,q+1)||y>0&&y+1<h&&check(q-w,q+w))return true;
      }
      return false;
    };
    const strongComponent=strongWeight>=.5&&strongWeight>=weight*.4;
    // At least two opaque-pixel equivalents across the low-alpha error
    // support, with a genuine stable substructure. This is a conservative
    // digital evidence threshold, not a physical minimum mesh opening.
    // Attached color must disappear into surrounding predicted color;
    // detached stable marks retain exact alpha but still lose their RGB.
    const lowOpacityFeature=lowWeight>=2&&lowStableWeight>=.5&&lowStablePixels>=5&&
      (lowBoundary===0&&lowTransparent>0||lowBoundary>0&&lowContinuation<=lowBoundary*.18&&lowErased>=lowBoundary*.65);
    const erasedFeature=lowOpacityFeature||strongComponent&&(
      boundary>0&&sourceContinuity<=boundary*.18&&(erase>=boundary*.68||erase>=boundary*.32&&sourceContrast>=boundary*.80&&offChordWitness(original))||boundary===0&&transparent>=strongWeight*2);
    const introducedFeature=strongComponent&&boundary>0&&predContinuity<=boundary*.18&&(create>=boundary*.68||create>=boundary*.32&&predContrast>=boundary*.80&&offChordWitness(predicted));
    const coherentResidual=weight>=Math.max(4,totalWeight*maxFraction)&&interiorWeight>=Math.max(2,weight*.12)&&sum/weight>cutoff;
    if(erasedFeature)missingFeatureComponents++;if(introducedFeature)introducedFeatureComponents++;if(coherentResidual)coherentResidualComponents++;
    const example:V4SpatialComponent={pixels:tail,weight,meanError:sum/weight,maxError:max,bbox:[x0,y0,x1-x0+1,y1-y0+1],interiorWeight,erasedFeature,introducedFeature,coherentResidual,lowOpacityFeature};
    // Keep at most MAX_EXAMPLES, prioritizing flagged features then largest
    // masses. Never accumulate an unbounded array of JPEG speckles.
    const score=(c:V4SpatialComponent)=>Number(c.erasedFeature||c.introducedFeature||c.coherentResidual)*n*2+c.weight;
    if(componentExamples.length<MAX_EXAMPLES)componentExamples.push(example);
    else{let min=0;for(let i=1;i<componentExamples.length;i++)if(score(componentExamples[i])<score(componentExamples[min]))min=i;if(score(example)>score(componentExamples[min]))componentExamples[min]=example;}
  }
  componentExamples.sort((a,b)=>Number(b.erasedFeature||b.introducedFeature||b.coherentResidual)-Number(a.erasedFeature||a.introducedFeature||a.coherentResidual)||b.weight-a.weight||a.bbox[1]-b.bbox[1]||a.bbox[0]-b.bbox[0]);
  return {residualComponents,largestResidual,largestResidualWeight,missingFeatureComponents,introducedFeatureComponents,coherentResidualComponents,componentExamples};
}

function invalid(reason:V4SpatialReason,alphaMatches=false):V4SpatialValidation{return {
  accepted:false,status:'invalid',reasonCodes:[reason],interpretation:'digital-reconstruction-only',applicability:'not-assessed',alphaMatches,
  visibleWeight:0,coverage:0,p95:0,mean:0,max:0,highErrorWeight:0,highErrorMass:0,largestResidual:0,largestResidualWeight:0,residualComponents:0,componentExamples:[],missingFeatureComponents:0,introducedFeatureComponents:0,coherentResidualComponents:0,
  spatialP95:[0,0],spatialMax:[0,0],blocks:[],partitionBlockSize:0,partitions:[],trainingExclusionVerified:false,
};}

export function validateV4Spatial(original:V4SpatialPixels,predicted:V4SpatialPixels,w:number,h:number,options:V4SpatialValidationOptions={}):V4SpatialValidation {
  if(!validDimensions(w,h)||!isPixels(original)||!isPixels(predicted)||original.length!==w*h*4||predicted.length!==original.length)return invalid('invalid-input');
  const o=parseOptions(options);if(!o)return invalid('invalid-options');
  // Require exact alpha, not merely a similar aggregate area. This includes
  // fully transparent pixels. Hidden RGB is never interpreted as artwork.
  let anyVisible=false;
  for(let i=3;i<original.length;i+=4){if(original[i]!==predicted[i])return invalid('alpha-mismatch');if(original[i])anyVisible=true;}
  if(!anyVisible)return invalid('empty-image',true);
  const size=Math.max(2,Math.round(Math.max(w,h)/256)),sizes=[size,size*3] as const;
  const grids=sizes.map(s=>[new SpatialGrid(w,h,s,0),new SpatialGrid(w,h,s,Math.floor(s/2))] as const);
  const errors=new Float32Array(w*h),native=new Statistics(),folds=Array.from({length:4},()=>new Statistics());
  const de=metric(),bs=v4SpatialPartitionBlockSize(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,a=original[p*4+3]/255;if(!a)continue;
    const src=rgbKey(original,p),pred=rgbKey(predicted,p),e=de(src,pred);errors[p]=e;
    native.add(e,a,o.errorThreshold);folds[(Math.floor(x/bs)&1)+2*(Math.floor(y/bs)&1)].add(e,a,o.errorThreshold);
    for(const gs of grids)for(const g of gs)g.add(x,y,a,src,pred);
  }
  const stats=native.finish(),parts=folds.map((f,i)=>({fold:i as V4SpatialFold['fold'],...f.finish()}));
  const blocks:V4SpatialBlockScale[]=grids.map(([base,shifted],index)=>{
    const a=base.finish(o.errorThreshold),b=shifted.finish(o.errorThreshold);
    return {size:sizes[index],visibleWeight:a.visibleWeight,coverage:Math.min(a.coverage,b.coverage),p95:Math.max(a.p95,b.p95),mean:Math.max(a.mean,b.mean),max:Math.max(a.max,b.max),highErrorWeight:Math.max(a.highErrorWeight,b.highErrorWeight),shiftedP95:b.p95,shiftedMax:b.max,blocks:a.count,shiftedBlocks:b.count};
  });
  const cc=components(original,predicted,w,h,errors,o.errorThreshold,stats.visibleWeight,o.maxCoherentResidualFraction,de);
  const reasonCodes:V4SpatialReason[]=[];
  if(stats.coverage+1e-8<o.minCoverage)reasonCodes.push('native-coverage');
  if(stats.p95>o.maxP95)reasonCodes.push('native-p95');if(stats.mean>o.maxMean)reasonCodes.push('native-mean');
  if(blocks.some(b=>b.p95>o.maxSpatialP95))reasonCodes.push('spatial-p95');
  if(parts.some(f=>f.visibleWeight>=8&&f.p95>o.maxPartitionP95))reasonCodes.push('partition-p95');
  if(cc.missingFeatureComponents)reasonCodes.push('independent-feature-loss');if(cc.introducedFeatureComponents)reasonCodes.push('introduced-feature');
  if(cc.coherentResidualComponents)reasonCodes.push('coherent-residual');
  const accepted=!reasonCodes.length;
  return {...stats,...cc,accepted,status:accepted?'accepted':'rejected',reasonCodes,interpretation:'digital-reconstruction-only',applicability:'not-assessed',alphaMatches:true,
    highErrorMass:stats.highErrorWeight*100/stats.visibleWeight,spatialP95:[blocks[0].p95,blocks[1].p95],spatialMax:[blocks[0].max,blocks[1].max],blocks,partitions:parts,partitionBlockSize:bs,trainingExclusionVerified:false};
}
