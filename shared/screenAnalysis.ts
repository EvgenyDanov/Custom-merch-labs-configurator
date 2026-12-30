import {findGrayPlateaus} from './screenGrayPlateaus';
import {prepareTonalContext,type TonalContextSpot} from './screenTonalContext';
import {screenTechnologyAllowed} from './printApplications';
import {screenPhotographicRisk,SCREEN_PHOTOGRAPHIC_REASON} from './screenPhotoSuitability';
/** Предварительное определение смесевых красок. Это не готовое цветоделение:
 *  не сокращаем картинку до заранее заданного количества цветов и не строим маски.
 *  Для RGB-книг сравнение в Lab D65, для ACB Lab — в общей системе D50; это не физические выкраски.
 */
import {screenRgbToLabD50,validLabD50,type ScreenLab,type ScreenCmyk} from './screenColorLab';
export type ScreenInkSample = {name:string;hex:string;labD50?:ScreenLab;cmyk?:ScreenCmyk};
export type ScreenInk = {
  role:'ink'|'underbase'; sourceHex:string; hex:string; name:string;
  deltaE:number|null; matchPercent:number|null;
  /** Приблизительная доля видимой (взвешенной по альфе) площади, в процентах. Не плотность формы. */
  coverage:number;
  /** Optional role in a preliminary tonal plan, not an actual production mask. */
  tonalRole?:'neutral'|'black'|'main'|'shadow';
  /** Visible white artwork printed by the same physical white underbase.
   * Coverage here describes only the original white region, not the base. */
  whiteArtwork?:{sourceHex:string;coverage:number};
};
export type ScreenAnalysis = {status:'ok'|'manual'|'empty';inks:ScreenInk[];reason?:string;mode?:'tonal';evidence?:{modeledCoverage:number;independentSpots:string[];opaqueDarkMatte?:boolean};reviewCodes?:('complex'|'form-limit'|'book'|'fabric'|'technology'|'alpha'|'invalid'|'photo')[];resampleEligible?:boolean;/** Server could not complete rendering/analysis; no visibility or color proof. Retry the current quote. */workerUnavailable?:true;/** Source colour references only; no physical form count is confirmed. */formCountsUnconfirmed?:true;/** Spatial continuous-tone conflict without a confident photo label. */continuousToneUnconfirmed?:true;/** An established continuous white-to-ink ramp with no separate residual. */singleTintRamp?:true;inference?:{method:'regional-v2';modeledCoverage:number;p95Error:number;coherentCoverage:number}};
export interface ScreenAnalysisOptions {
  fabricHex:string;maxForms:number;book:readonly ScreenInkSample[];technology:'plastisol'|'water'|'discharge';
  /** Internal worker-witnessed opaque rectangular image boundary. */
  sourceOpaqueFrame?:readonly number[];
}
export const MAX_SCREEN_ANALYSIS_PIXELS=1_048_576;
export const MAX_SCREEN_INK_BOOK=10_000;
const MAX_DETECTED=32;
type RGB=readonly [number,number,number];
type Lab=readonly [number,number,number];
const HEX=/^#[0-9a-f]{6}$/i;
const rgbFromHex=(s:string):RGB=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
const rgbHex=(rgb:RGB)=>'#'+rgb.map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('');
const srgbLinear=Array.from({length:256},(_,i)=>i/255<=.04045?i/255/12.92:((i/255+.055)/1.055)**2.4);
/** Standard linear sRGB -> XYZ D65 -> CIE Lab, 2° observer. */
export function screenRgbToLab(rgb:RGB):Lab {
  const [r,g,b]=rgb.map(v=>srgbLinear[Math.round(v)]);
  const f=(t:number)=>t>216/24389?Math.cbrt(t):(24389/27*t+16)/116;
  const x=f((.4124564*r+.3575761*g+.1804375*b)/.95047);
  const y=f(.2126729*r+.7151522*g+.072175*b);
  const z=f((.0193339*r+.119192*g+.9503041*b)/1.08883);
  return [116*y-16,500*(x-y),200*(y-z)];
}
const rad=Math.PI/180;
/** CIEDE2000, kL=kC=kH=1. See Sharma, Wu, Dalal (2005) and reference test pairs. */
export function screenDeltaE2000(a:Lab,b:Lab):number {
  const [l1,a1,b1]=a,[l2,a2,b2]=b;
  const c1=Math.hypot(a1,b1),c2=Math.hypot(a2,b2),cMean=(c1+c2)/2;
  const p7=cMean**7;
  const g=.5*(1-Math.sqrt(p7/(p7+25**7)));
  const ap1=a1*(1+g),ap2=a2*(1+g),cp1=Math.hypot(ap1,b1),cp2=Math.hypot(ap2,b2);
  const hue=(x:number,y:number)=>(Math.atan2(y,x)/rad+360)%360;
  const hp1=cp1===0?0:hue(ap1,b1),hp2=cp2===0?0:hue(ap2,b2);
  const dl=l2-l1,dc=cp2-cp1;
  let dh=hp2-hp1;
  if(cp1*cp2===0)dh=0;else if(dh>180)dh-=360;else if(dh< -180)dh+=360;
  const dH=2*Math.sqrt(cp1*cp2)*Math.sin(dh*rad/2);
  const lm=(l1+l2)/2,cm=(cp1+cp2)/2;
  let hm=hp1+hp2;
  if(cp1*cp2!==0)hm=Math.abs(hp1-hp2)<=180?hm/2:(hm<360?hm+360:hm-360)/2;
  const t=1-.17*Math.cos((hm-30)*rad)+.24*Math.cos(2*hm*rad)+.32*Math.cos((3*hm+6)*rad)-.2*Math.cos((4*hm-63)*rad);
  const sl=1+.015*(lm-50)**2/Math.sqrt(20+(lm-50)**2),sc=1+.045*cm,sh=1+.015*cm*t;
  const cm7=cm**7;
  const rt=-2*Math.sqrt(cm7/(cm7+25**7))*Math.sin(60*rad*Math.exp(-(((hm-275)/25)**2)));
  const dL=dl/sl,dC=dc/sc,dHn=dH/sh;
  return Math.sqrt(Math.max(0,dL*dL+dC*dC+dHn*dHn+rt*dC*dHn));
}
/** An explicitly approximate UI score, not a standardized percentage of color accuracy. */
export const screenMatchPercent=(deltaE:number):number=>Math.round(Math.max(0,100*Math.exp(-deltaE/25))*10)/10;

type Bin={rgb:RGB;lab:Lab;weight:number;core:number;maxAlpha:number;id:number};
type Cluster={rgb:RGB;lab:Lab;weight:number;core:number;maxAlpha:number;anchorWeight:number;anchorCore:number;tonalRole?:ScreenInk['tonalRole'];sourceBins?:Bin[]};
/** Conservative neutral white tolerance for resampled/JPEG artwork. Cream,
 * pale gray and tinted whites remain separate physical inks. */
const isArtworkWhite=(rgb:RGB)=>Math.min(...rgb)>=248&&Math.max(...rgb)-Math.min(...rgb)<=4;
/** Physical forms and source regions are distinct: a shared white screen
 * contributes one visible source anchor without a second physical row. */
export function screenSourceInks(inks:readonly ScreenInk[]):ScreenInk[]{
  return inks.flatMap(ink=>ink.role==='ink'?[ink]:ink.whiteArtwork?[{
    role:'ink' as const,sourceHex:ink.whiteArtwork.sourceHex,hex:ink.hex,
    name:'Белая краска (подложка)',deltaE:null,matchPercent:null,coverage:ink.whiteArtwork.coverage,
  }]:[]);
}
const dist2=(a:RGB,b:RGB)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const chordDistance=(p:RGB,a:RGB,b:RGB)=>{
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],d=x*x+y*y+z*z;
  if(!d)return Math.sqrt(dist2(p,a));
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*y+(p[2]-a[2])*z)/d));
  return Math.hypot(p[0]-a[0]-t*x,p[1]-a[1]-t*y,p[2]-a[2]-t*z);
};
// JPEG can filter chroma separately from luma: a pixel in a very narrow
// antialiased edge may have a valid mixture of Cb/Cr but luma corresponding
// to the nearer endpoint, far from the RGB chord. Do not treat this as an
// unconstrained color similarity; it is only a candidate for contextual
// validation against the two physical fills and neighbouring blend pixels.
const jpegComponents=([r,g,b]:RGB):RGB=>[.299*r+.587*g+.114*b,-.168736*r-.331264*g+.5*b,.5*r-.418688*g-.081312*b];
function jpegMixDistance(p:RGB,a:RGB,b:RGB) {
  const [ly,cb,cr]=jpegComponents(p),[ay,ab,ar]=jpegComponents(a),[by,bb,br]=jpegComponents(b);
  const x=bb-ab,y=br-ar,d=x*x+y*y;
  const t=d?Math.max(0,Math.min(1,((cb-ab)*x+(cr-ar)*y)/d)):0;
  const outsideLuma=Math.max(0,Math.min(ay,by)-ly,ly-Math.max(ay,by));
  return Math.hypot(outsideLuma,cb-ab-t*x,cr-ar-t*y);
}
const roundCoverage=(w:number,total:number)=>Math.round(w/total*10000)/100;
const exact=(d:Uint8Array|Uint8ClampedArray,i:number,j:number)=>d[j+3]!==0&&d[i]===d[j]&&d[i+1]===d[j+1]&&d[i+2]===d[j+2];
/** Constant-size histogram with alpha weights; neighbor evidence distinguishes repeated
 *  flat swatches from intermediate pixels on gradients/anti-aliased edges. */
function collect(d:Uint8Array|Uint8ClampedArray,w:number,h:number):{bins:Bin[];total:number;exact:boolean} {
  const n=32768,weights=new Float64Array(n),flat=new Float64Array(n),rSum=new Float64Array(n),gSum=new Float64Array(n),bSum=new Float64Array(n);
  const maxAlphas=new Uint8Array(n);
  let total=0;
  // Exact RGB for simple artwork; bounded fallback to 5-bit histogram for noisy photographs.
  let exactColors:Map<number,{weight:number;core:number;maxAlpha:number}>|undefined=new Map();
  const stride=w*4;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*stride+x*4,alpha=d[i+3]/255;
    if(!alpha)continue;
    const r=d[i],g=d[i+1],b=d[i+2],id=(r>>3)*1024+(g>>3)*32+(b>>3);
    maxAlphas[id]=Math.max(maxAlphas[id],d[i+3]);
    weights[id]+=alpha;rSum[id]+=r*alpha;gSum[id]+=g*alpha;bSum[id]+=b*alpha;total+=alpha;
    // A 5px interior rejects typical 1–4px mixed-color JPEG boundary bands.
    const xFlat=w===1||(x>1&&x<w-2&&exact(d,i,i-4)&&exact(d,i,i+4)&&exact(d,i,i-8)&&exact(d,i,i+8));
    const yFlat=h===1||(y>1&&y<h-2&&exact(d,i,i-stride)&&exact(d,i,i+stride)&&exact(d,i,i-2*stride)&&exact(d,i,i+2*stride));
    const isCore=xFlat&&yFlat;
    if(isCore)flat[id]+=alpha;
    if(exactColors){
      const key=r*65536+g*256+b;
      let item=exactColors.get(key);
      if(!item){
        if(exactColors.size>=512){exactColors=undefined;continue;}
        item={weight:0,core:0,maxAlpha:0};exactColors.set(key,item);
      }
      item.weight+=alpha;item.maxAlpha=Math.max(item.maxAlpha,d[i+3]);if(isCore)item.core+=alpha;
    }
  }
  const bins:Bin[]=[];
  if(exactColors){
    for(const [id,mass] of exactColors){
      const rgb:RGB=[id>>16,(id>>8)&255,id&255];
      bins.push({id,rgb,lab:screenRgbToLab(rgb),...mass});
    }
    return {bins,total,exact:true};
  }
  for(let id=0;id<n;id++)if(weights[id]){
    const rgb:RGB=[Math.round(rSum[id]/weights[id]),Math.round(gSum[id]/weights[id]),Math.round(bSum[id]/weights[id])];
    bins.push({id,rgb,lab:screenRgbToLab(rgb),weight:weights[id],core:flat[id],maxAlpha:maxAlphas[id]});
  }
  return {bins,total,exact:false};
}
/** A single continuous tint ramp on white may need one halftone ink, not dozens of
 *  distinct gray/colored inks. Only accept substantial continuous single-axis evidence;
 *  several separate flat swatches are not compressed. All colored-fabric ramps are reviewed. */
function whiteRamp(bins:Bin[],total:number):{cluster:Cluster;remaining:Bin[]}|undefined {
  if(bins.length<8)return;
  const white:RGB=[255,255,255];
  const substantial=bins.filter(b=>b.weight>=Math.min(2,total*.0003));
  if(substantial.length<8)return;
  const anchor=substantial.reduce((a,b)=>dist2(b.rgb,white)>dist2(a.rgb,white)?b:a);
  if(dist2(anchor.rgb,white)<55**2)return;
  // Even if each swatch contains tiny texture, disconnected groups of
  // discrete gray/shaded colors are not a continuous halftone ramp.
  const axis=anchor.rgb.map((v,i)=>v-white[i]),axisLen=dist2(anchor.rgb,white);
  const positions=substantial.map(b=>axis.reduce((s,v,i)=>s+(b.rgb[i]-white[i])*v,0)/axisLen).sort((a,b)=>a-b);
  if(positions.some((p,i)=>i>0&&(p-positions[i-1]>.18||(p-positions[i-1])*Math.sqrt(axisLen/3)>12)))return;
  let far=0,core=0,dominant=0;
  const remaining:Bin[]=[];let remainingMass=0,remainingCore=0;
  for(const bin of bins){
    const distance=chordDistance(bin.rgb,white,anchor.rgb);
    if(distance>6)far+=bin.weight;
    // Do not approve a simple ramp by silently deleting an opaque stray
    // hue, even a single pixel. Let the contextual tonal path below decide
    // whether it is an actual independent pigment or an edge residual.
    if(distance>12&&bin.weight>=1&&bin.maxAlpha>=128){remaining.push(bin);remainingMass+=bin.weight;remainingCore+=bin.core;}
    core+=bin.core;
    if(bin.weight>total*.1&&bin.core>bin.weight*.6)dominant++;
  }
  // Repeated flat swatches, independently chosen accents and multihue blends are not ramps.
  if(far>total*.0009||core>total*.48||dominant>=2)return;
  return {cluster:{rgb:anchor.rgb,lab:anchor.lab,weight:total-remainingMass,core:core-remainingCore,maxAlpha:anchor.maxAlpha,anchorWeight:anchor.weight,anchorCore:anchor.core},remaining};
}
/** Tonal printing inference uses alpha-weighted hue families and actual
 * local texture evidence. It estimates plausible spot inks/halftones, never
 * reduces a palette to the equipment budget and never produces film masks.
 * Separate stable flat colors stay in the normal spatial clustering path. */
const brightness=(rgb:RGB)=>Math.max(...rgb);
const hue=(rgb:RGB)=>{
  const [r,g,b]=rgb,max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
  return delta?((max===r?(g-b)/delta:max===g?(b-r)/delta+2:(r-g)/delta+4)*60+360)%360:0;
};
const hueDistance=(a:number,b:number)=>Math.min(Math.abs(a-b),360-Math.abs(a-b));
const weightOf=(bins:readonly Bin[])=>bins.reduce((sum,b)=>sum+b.weight,0);
const quantile=(bins:readonly Bin[],q:number,value:(bin:Bin)=>number)=>{
  const sorted=bins.slice().sort((a,b)=>value(a)-value(b));
  const target=weightOf(sorted)*q;let sum=0;
  for(const bin of sorted){sum+=bin.weight;if(sum>=target)return value(bin);}
  return sorted.length?value(sorted[sorted.length-1]):0;
};
const strongest=(bins:readonly Bin[])=>bins.reduce((a,b)=>b.weight>a.weight||b.weight===a.weight&&b.maxAlpha>a.maxAlpha?b:a);
const makeTonal=(anchor:Bin,bins:readonly Bin[],role:NonNullable<ScreenInk['tonalRole']>):Cluster=>({
  rgb:anchor.rgb,lab:anchor.lab,weight:weightOf(bins),core:bins.reduce((sum,b)=>sum+b.core,0),maxAlpha:anchor.maxAlpha,
  anchorWeight:anchor.weight,anchorCore:anchor.core,tonalRole:role,sourceBins:bins.slice(),
});
/** Positive ink chroma along the achromatic axis is the common color
 * geometry of tint/shade variation. Use actual source direction and score
 * the alpha-weighted residual; arbitrary intermediate hues or a broad
 * multicolor photo are not explained by a single spot hue simply because
 * they happen to have similar intensity. This is a color model, not an
 * assertion about an exact ink-mixing recipe or film separation. */
const chromaVector=(rgb:RGB):RGB=>{const mean=(rgb[0]+rgb[1]+rgb[2])/3;return [rgb[0]-mean,rgb[1]-mean,rgb[2]-mean];};
function tonalAxisSupport(bins:readonly Bin[],neutral:boolean) {
  const total=weightOf(bins);if(!total)return 0;
  if(neutral)return weightOf(bins.filter(b=>Math.hypot(b.lab[1],b.lab[2])<=8))/total;
  const anchor=bins.reduce((a,b)=>b.weight*(b.lab[1]**2+b.lab[2]**2)>a.weight*(a.lab[1]**2+a.lab[2]**2)?b:a);
  const axis=chromaVector(anchor.rgb),length=Math.hypot(...axis);if(!length)return 0;
  let covered=0;
  for(const b of bins){
    const v=chromaVector(b.rgb),mag=Math.hypot(...v),projection=v.reduce((n,x,k)=>n+x*axis[k],0)/length;
    const peripheral=Math.sqrt(Math.max(0,mag*mag-projection*projection));
    // Quantization uncertainty rises at low alpha, but it does not authorize
    // a distant hue. The fractional tolerance is relative to color strength.
    const uncertainty=Math.min(12,255/Math.max(1,b.maxAlpha)*1.5);
    if(projection>=0&&peripheral<=Math.max(8,mag*.30)+uncertainty)covered+=b.weight;
  }
  return covered/total;
}
/** Two authored textured materials may have the same hue but very different
 * chromatic strength at the same lightness. Hue family alone cannot decide
 * whether a muted bone/gray-tinted area is the shadow of a vivid ink.
 * Require both a genuine chroma gap (not a continuous tint ramp) AND
 * separate opaque spatial interiors meeting across a hard chroma edge.
 * This is a conservative source-material certificate, not a physical
 * recipe for diffuse photographic tone layers or a minimum-area filter. */
function tintedMaterialSplit(members:readonly Bin[],total:number,d:Uint8Array|Uint8ClampedArray,w:number,h:number,exactMode:boolean) {
  const mass=weightOf(members);if(members.length<12||mass<total*.12)return;
  const chroma=(b:Bin)=>Math.hypot(b.lab[1],b.lab[2]);
  let best:{cut:number;low:Bin[];vivid:Bin[];bridge:number}|undefined;
  for(let cut=20;cut<=40;cut+=4){
    const low=members.filter(b=>chroma(b)<cut),vivid=members.filter(b=>chroma(b)>=cut);
    const lo=weightOf(low),hi=weightOf(vivid);
    if(lo<mass*.16||hi<mass*.16||lo<total*.025||hi<total*.025)continue;
    const bridge=weightOf(members.filter(b=>Math.abs(chroma(b)-cut)<7))/mass;
    if(bridge>.035||best&&bridge>=best.bridge)continue;
    if(quantile(low,.50,chroma)>26||quantile(vivid,.50,chroma)<40||
      quantile(vivid,.10,chroma)-quantile(low,.90,chroma)<18)continue;
    // Same-hue shades separated only by luminance may be one dark-to-light
    // ramp. The muted and vivid axes must both exist in corresponding
    // perceptual lightness bands.
    const hist=(bs:Bin[],m:number)=>{const a=new Float64Array(20);for(const b of bs)a[Math.min(19,Math.floor(b.lab[0]/5))]+=b.weight/m;return a;};
    const a=hist(low,lo),b=hist(vivid,hi);
    let common=0,bands=0;for(let i=0;i<20;i++){common+=Math.min(a[i],b[i]);if(a[i]>=.025&&b[i]>=.025)bands++;}
    if(common<.12||bands<2)continue;
    best={cut,low,vivid,bridge};
  }
  if(!best)return;
  const labels=new Map<number,{kind:1|2;l:number;c:number}>();
  for(const [kind,group] of [[1,best.low],[2,best.vivid]] as const)for(const b of group)
    labels.set(b.id,{kind,l:b.lab[0],c:chroma(b)});
  const idAt=(i:number)=>exactMode?d[i]*65536+d[i+1]*256+d[i+2]:(d[i]>>3)*1024+(d[i+1]>>3)*32+(d[i+2]>>3);
  const ownAt=(i:number)=>d[i+3]>=240?labels.get(idAt(i)):undefined;
  const counts=[0,0,0],interiors=[0,0,0];let hardEdges=0,allEdges=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=(y*w+x)*4,v=ownAt(i);if(!v)continue;
    counts[v.kind]++;
    let same=0;
    for(const j of [i-4,i+4,i-w*4,i+w*4]){const n=ownAt(j);if(n?.kind===v.kind)same++;}
    if(same>=3)interiors[v.kind]++;
    for(const j of [i+4,i+w*4]){
      const n=ownAt(j);if(!n||n.kind===v.kind)continue;
      allEdges++;
      if(Math.abs(n.c-v.c)>=18&&Math.abs(n.l-v.l)<=19)hardEdges++;
    }
  }
  const lowMass=weightOf(best.low),vividMass=weightOf(best.vivid);
  if(counts[1]<lowMass*.75||counts[2]<vividMass*.75||
    interiors[1]<counts[1]*.70||interiors[2]<counts[2]*.70||
    hardEdges<Math.max(8,Math.sqrt(Math.min(counts[1],counts[2]))*.08)||
    hardEdges<allEdges*.65||allEdges>(counts[1]+counts[2])*.16)return;
  return best;
}
function tonalPlan(bins:Bin[],total:number,d:Uint8Array|Uint8ClampedArray,w:number,h:number,exactMode:boolean,darkFabric:boolean):{clusters:Cluster[];remaining:Bin[];uncertain:boolean;lightHighlights:boolean;grayPlateauAnchors?:string[]}|undefined {
  if(bins.length<8||w<12||h<12)return;
  type Family={neutral:boolean;minor:boolean;members:Bin[];mass:number;linked:number;all:number;texture:number;intrinsic:boolean;axisSupport:number;legacyIntrinsic:boolean;coverageTone:Float64Array};
  const neutral:Bin[]=[],chromatic:Bin[]=[];
  for(const b of bins){
    // The small chroma tolerance absorbs quantization close to a genuinely
    // achromatic axis; coherent deliberately colored fills remain excluded.
    if(Math.hypot(b.lab[1],b.lab[2])<8)neutral.push(b);else chromatic.push(b);
  }
  const families:Family[]=[];
  const chromaMass=(list:readonly Bin[])=>list.reduce((v,b)=>v+b.weight*(b.lab[1]**2+b.lab[2]**2),0);
  const totalChroma=chromaMass(chromatic);
  const add=(members:Bin[],isNeutral:boolean)=>{
    const mass=weightOf(members);
    // Small but chromatically significant accents can themselves contain
    // tonal variation. Never use absolute area alone to discard an accent.
    // Minor families may support a single ink only after the dominant
    // tonal model is established and they have their own spatial evidence.
    const minor=!isNeutral&&mass<total*.025&&mass>=Math.max(2,total*.001)&&totalChroma>0&&chromaMass(members)>=totalChroma*.006;
    if(minor){if(members.length>=2)families.push({neutral:false,minor:true,members,mass,linked:0,all:0,texture:0,intrinsic:false,axisSupport:1,legacyIntrinsic:false,coverageTone:new Float64Array(16)});return;}
    if(members.length<8||mass<total*.025)return;
    const core=members.reduce((n,b)=>n+b.core,0);
    // Several solid intentional color patches are not stochastic/tonal art.
    if(core>mass*.35)return;
    // Tonal evidence is not a single max-RGB range: highlights, diluted
    // chroma and darkness are different physical directions. Assess actual
    // perceptual lightness and chroma as well as brightness. Separately
    // observe alpha-weighted coverage variation during the spatial pass.
    // Constant pigment RGB with varying alpha is one ink, not extra colors.
    const measures:[(b:Bin)=>number,number,number][]=[
      [b=>brightness(b.rgb),16,32], [b=>b.lab[0],5,12], [b=>Math.hypot(b.lab[1],b.lab[2]),8,18],
    ];
    const intrinsic=measures.some(([value,step,minSpan])=>{
      const hist=new Map<number,number>();
      for(const b of members){const k=Math.floor(value(b)/step);hist.set(k,(hist.get(k)??0)+b.weight);}
      const bands=[...hist.values()].filter(v=>v>=mass*.007).length;
      const span=quantile(members,.95,value)-quantile(members,.05,value);
      return bands>=4&&span>=minSpan;
    });
    const oldHistogram=new Float64Array(16);for(const b of members)oldHistogram[Math.min(15,Math.floor(brightness(b.rgb)/16))]+=b.weight;
    const legacyIntrinsic=Array.from(oldHistogram).filter(v=>v>=mass*.007).length>=5&&quantile(members,.95,b=>brightness(b.rgb))-quantile(members,.05,b=>brightness(b.rgb))>=40;
    families.push({neutral:isNeutral,minor:false,members,mass,linked:0,all:0,texture:0,intrinsic,axisSupport:tonalAxisSupport(members,isNeutral),legacyIntrinsic,coverageTone:new Float64Array(16)});
  };
  add(neutral,true);
  // Hue seeds are weighted actual RGB sectors, not preselected Pantones or
  // a fixed K. Circular hue is invariant for ordinary darkening of spot ink.
  const sectors=Array.from({length:72},()=>[] as Bin[]);
  for(const b of chromatic)sectors[Math.min(71,Math.floor(hue(b.rgb)/5))].push(b);
  const pending=new Set(chromatic.map(b=>b.id));
  for(let n=0;n<72&&pending.size;n++){
    const masses=sectors.map(list=>list.reduce((sum,b)=>sum+(pending.has(b.id)?b.weight:0),0));
    let peak=-1,peakMass=0;
    for(let i=0;i<72;i++){
      let m=0;for(let j=-2;j<=2;j++)m+=masses[(i+j+72)%72];
      if(m>peakMass){peak=i;peakMass=m;}
    }
    if(peak<0||peakMass<Math.max(2,total*.001))break;
    const near=chromatic.filter(b=>pending.has(b.id)&&hueDistance(hue(b.rgb),peak*5+2.5)<=18);
    if(!near.length)break;
    const center=hue(strongest(near).rgb);
    const members=chromatic.filter(b=>pending.has(b.id)&&hueDistance(hue(b.rgb),center)<=18);
    for(const b of members)pending.delete(b.id);
    add(members,false);
  }
  if(!families.length)return;
  // Bounded one-pass spatial evidence. A photographic rainbow has few
  // neighbours from the same narrow hue sector, unlike textured lettering or
  // an isolated neutral halftone. Smooth two-color transitions and separate
  // flat stripes don't supply enough local tonal variation.
  const owner=new Map<number,Family>();for(const f of families)for(const b of f.members)owner.set(b.id,f);
  const familyAt=(i:number)=>d[i+3]>=16?owner.get(exactMode?d[i]*65536+d[i+1]*256+d[i+2]:(d[i]>>3)*1024+(d[i+1]>>3)*32+(d[i+2]>>3)):undefined;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,f=familyAt(i);if(!f)continue;
    f.coverageTone[Math.min(15,Math.floor(Math.max(d[i],d[i+1],d[i+2])*d[i+3]/255/16))]+=d[i+3]/255;
    for(const j of [x+1<w?i+4:-1,y+1<h?i+4*w:-1]){
      if(j<0||d[j+3]<16)continue;
      const g=familyAt(j),mass=Math.min(d[i+3],d[j+3])/255;
      f.all+=mass;if(g&&g!==f)g.all+=mass;
      if(g!==f)continue;
      f.linked+=mass;
      if(Math.max(Math.abs(d[i]-d[j]),Math.abs(d[i+1]-d[j+1]),Math.abs(d[i+2]-d[j+2]))>=10||Math.abs(d[i+3]-d[j+3])>=20)f.texture+=mass;
    }
  }
  const modeled=new Set<number>(),out:Cluster[]=[];
  const plans:{neutral:boolean;ids:Set<number>;clusters:Cluster[]}[]=[];
  let lightHighlights=false,uncertainTone=false;
  const grayPlateauAnchors:string[]=[];
  for(const f of families){
    const coverageBands=Array.from(f.coverageTone).map((mass,i)=>({mass,i})).filter(x=>x.mass>=f.mass*.012);
    const coverageVariation=coverageBands.length>=5&&coverageBands.at(-1)!.i-coverageBands[0].i>=4;
    if(!f.minor&&(!f.intrinsic&&!coverageVariation||!f.legacyIntrinsic&&f.axisSupport<.90))continue;
    if(f.minor){
      if(!out.length||f.linked<Math.max(1,f.mass*.15)||f.linked<f.all*.42)continue;
    }else if(f.linked<Math.max(20,f.mass*.25)||f.linked<f.all*.68||f.texture<f.linked*.07)continue;
    let members=f.members.slice();
    const before=out.length;
    if(!f.neutral&&plans.length&&totalChroma>0&&chromaMass(members)<totalChroma*.02){
      // A low-chroma shoulder around an already-supported neutral/ink family
      // is a candidate shade, not new independent pigment by virtue of hue
      // histogram binning. Contextual assignment below must explain it;
      // independent coherent swatches/accents remain ordinary candidates.
      const weak=quantile(members,.90,b=>Math.hypot(b.lab[1],b.lab[2]))<=26;
      const adjacent=plans.some(p=>!p.neutral&&hueDistance(hue(strongest(members).rgb),hue(p.clusters[0].rgb))<=36);
      if(weak&&(plans.some(p=>p.neutral)||adjacent))continue;
    }
    // Preserve independently solid white or gray elements in a tonal image;
    // a tonal light region on underbase is not an explicit flat white mark.
    // Other deliberately flat shades outside the planned ink anchors are
    // returned to ordinary clustering below, not silently discarded.
    const stable=members.filter(b=>b.core>=2&&b.core>=b.weight*.65);
    const stableMass=weightOf(stable);
    if(stableMass>f.mass*.18&&stable.length>=2){
      const sorted=stable.slice().sort((a,b)=>brightness(a.rgb)-brightness(b.rgb));
      if(brightness(sorted.at(-1)!.rgb)-brightness(sorted[0].rgb)>28)continue;
    }
    const stableIds=new Set(stable.map(b=>b.id));
    if(f.neutral){
      // A solid top-white element is distinct even when the neighbouring
      // photograph has bright tones carried by substrate or underbase.
      members=members.filter(b=>!stableIds.has(b.id)||brightness(b.rgb)<225);
      if(members.length<8)continue;
      const mass=weightOf(members);
      const dark=members.filter(b=>brightness(b.rgb)<=24),light=members.filter(b=>brightness(b.rgb)>=205);
      const middle=members.filter(b=>brightness(b.rgb)>24&&brightness(b.rgb)<205);
      let anchors:Bin[],roles:NonNullable<ScreenInk['tonalRole']>[];
      let perceptualSplit=false;
      const hasHighlights=weightOf(light)>=mass*.08;
      const black=dark.length?strongest(dark):undefined;
      const middleQ30=middle.length?quantile(middle,.3,b=>brightness(b.rgb)):0;
      const middlePeak=middle.length?strongest(middle.filter(b=>brightness(b.rgb)>=middleQ30)):undefined;
      // A black-and-gray tonal composition needn't contain bright whites:
      // if the true dark region and a distinct midtone each have strong
      // source support, both may require ink over the base even in a low-key
      // image. Do not infer this from merely a few dark pixels.
      const separatedDark=!hasHighlights&&black&&middlePeak&&weightOf(dark)>=mass*.15&&weightOf(middle)>=mass*.20&&quantile(middle,.5,b=>brightness(b.rgb))>=50&&screenDeltaE2000(black.lab,middlePeak.lab)>=8;
      if(black&&middle.length&&weightOf(dark)>=mass*.08&&weightOf(middle)>=mass*.12&&(hasHighlights||separatedDark)){
        const target=quantile(middle,.20,b=>brightness(b.rgb));
        const gray=hasHighlights?strongest(middle.filter(b=>Math.abs(brightness(b.rgb)-target)<=12)):middlePeak!;
        anchors=[black,gray];roles=['black','neutral'];
      }else{
        const target=quantile(members,.15,b=>brightness(b.rgb)),candidates=members.filter(b=>Math.abs(brightness(b.rgb)-target)<=12);
        anchors=[strongest(candidates)];roles=['neutral'];
        // A broad monochrome textured portrait on dark cloth may contain
        // substantial lighter/darker neutral tones without true black or
        // white peaks. A neutral halftone over a white base is not restricted
        // to one gray ink in this case. Use supported quantile neighborhoods
        // as actual shade representatives, only if they are appreciably
        // different and both cover a substantial tonal area. White cloth
        // remains free to use a single-ink ramp against its own substrate.
        if(darkFabric&&f.mass>=total*.8&&quantile(members,.95,b=>brightness(b.rgb))-quantile(members,.05,b=>brightness(b.rgb))>=80){
          const qLow=quantile(members,.40,b=>brightness(b.rgb)),qHigh=quantile(members,.90,b=>brightness(b.rgb));
          if(qHigh-qLow>=28){
            const low=strongest(members.filter(b=>Math.abs(brightness(b.rgb)-qLow)<=6)),high=strongest(members.filter(b=>Math.abs(brightness(b.rgb)-qHigh)<=6));
            if(screenDeltaE2000(low.lab,high.lab)>=8){
              const lowMass=weightOf(members.filter(b=>screenDeltaE2000(b.lab,low.lab)<=screenDeltaE2000(b.lab,high.lab)));
              if(lowMass>=mass*.15&&mass-lowMass>=mass*.15){anchors=[low,high];roles=['neutral','neutral'];perceptualSplit=true;}
            }
          }
          if(!perceptualSplit)uncertainTone=true;
        }
      }
      // A repeated narrow flat gray material can be swallowed by a tonal
      // partition even when its source swatch is distinct from the existing
      // dark gray. Preserve only source-supported bright plateau mode(s).
      // Do not change continuous-ramp, chromatic or high-white roles.
      let plateauSplit=false;
      if(f.mass>=total*.8&&anchors.some((a,i)=>roles[i]==='neutral'&&brightness(a.rgb)>24)&&!hasHighlights&&!perceptualSplit){
        const mids=anchors.filter((a,i)=>roles[i]==='neutral'&&brightness(a.rgb)>24);
        if(mids.length===1){
          const candidates=findGrayPlateaus(d,w,h,i=>familyAt(i)===f);
          for(const p of candidates){
            const avg=(rgb:RGB)=>(rgb[0]+rgb[1]+rgb[2])/3;
            if(p.tone-avg(mids[0].rgb)<35||anchors.some(a=>Math.abs(avg(a.rgb)-p.tone)<35))continue;
            const near=members.filter(b=>Math.abs(avg(b.rgb)-p.tone)<=5);
            if(!near.length)continue;
            const anchor=near.reduce((a,b)=>dist2(b.rgb,p.rgb)<dist2(a.rgb,p.rgb)?b:a);
            anchors.push(anchor);roles.push('neutral');plateauSplit=true;grayPlateauAnchors.push(rgbHex(anchor.rgb));
          }
        }
      }
      members=members.filter(b=>!stableIds.has(b.id)||anchors.some(a=>screenDeltaE2000(a.lab,b.lab)<=3));
      lightHighlights ||= weightOf(members.filter(b=>brightness(b.rgb)>=205))>=weightOf(members)*.08;
      const partitions=anchors.map(()=>[] as Bin[]);
      for(const b of members){
        let index=0;
        if(plateauSplit){
          const blackIndex=roles.indexOf('black');
          if(blackIndex>=0&&brightness(b.rgb)<=24)index=blackIndex;
          else{
            let best=Infinity;
            for(let i=0;i<anchors.length;i++)if(i!==blackIndex){
              const distance=screenDeltaE2000(b.lab,anchors[i].lab);
              if(distance<best){best=distance;index=i;}
            }
          }
        }else index=anchors.length===2&&(perceptualSplit?screenDeltaE2000(b.lab,anchors[1].lab)<screenDeltaE2000(b.lab,anchors[0].lab):brightness(b.rgb)>24)?1:0;
        partitions[index].push(b);
      }
      for(const [i,anchor] of anchors.entries())if(partitions[i].length)out.push(makeTonal(anchor,partitions[i],roles[i]));
    }else{
      // For a tonal ink, its best-supported lighter shade is a more useful
      // physical ink candidate than a middle/dark histogram mode that may
      // itself be a shadow. Pick an actual modal source bin within the
      // supported upper tone range, not a synthetic brightened RGB.
      const material=f.minor?undefined:tintedMaterialSplit(members,total,d,w,h,exactMode);
      const vivid=material?.vivid??members;
      const upper=quantile(vivid,.50,b=>brightness(b.rgb));
      const strength=quantile(vivid,.55,b=>Math.hypot(b.lab[1],b.lab[2]));
      const pigment=vivid.filter(b=>brightness(b.rgb)>=upper&&Math.hypot(b.lab[1],b.lab[2])>=strength);
      const weightedAnchor=(list:Bin[])=>list.reduce((a,b)=>b.weight*(b.lab[1]**2+b.lab[2]**2)>a.weight*(a.lab[1]**2+a.lab[2]**2)?b:a);
      const main=f.minor?weightedAnchor(vivid):pigment.length?weightedAnchor(pigment):weightedAnchor(vivid);
      const bright=brightness(main.rgb);
      // A substantial darker tail within this hue warrants a distinct shadow
      // ink instead of pretending that dozens of lightness values are inks.
      // Modest brightness variation can be a single spot ink halftone.
      const cut=bright-Math.max(25,bright*.18),shadow=vivid.filter(b=>brightness(b.rgb)<=cut);
      let anchors:Bin[]=[main],roles:NonNullable<ScreenInk['tonalRole']>[]=['main'];
      if(!f.minor&&f.intrinsic&&shadow.length>=3&&weightOf(shadow)>=f.mass*.08){
        const target=quantile(shadow,.5,b=>brightness(b.rgb));
        const chosen=strongest(shadow.filter(b=>Math.abs(brightness(b.rgb)-target)<=12));
        if(screenDeltaE2000(main.lab,chosen.lab)>=8){anchors.push(chosen);roles.push('shadow');}
      }
      const shadowIndex=anchors.length===2?1:0;
      const lowIndex=material?anchors.length:-1;
      if(material){
        // Pick an observed low-chroma midtone, not a desaturated version
        // of the yellow anchor. The light material is independent of the
        // vivid ink's luminance shadow partition.
        const mid=quantile(material.low,.55,b=>b.lab[0]);
        anchors.push(strongest(material.low.filter(b=>Math.abs(b.lab[0]-mid)<=6)));
        roles.push('main');
      }
      // An independently stable flat swatch not matching either tonal ink
      // still needs its own form, even when it shares the hue family.
      members=members.filter(b=>!stableIds.has(b.id)||anchors.some(a=>screenDeltaE2000(a.lab,b.lab)<=3));
      const partitions=anchors.map(()=>[] as Bin[]);
      for(const b of members){
        const index=material&&Math.hypot(b.lab[1],b.lab[2])<material.cut?lowIndex:brightness(b.rgb)<=cut?shadowIndex:0;
        partitions[index].push(b);
      }
      for(const [i,anchor] of anchors.entries())if(partitions[i].length)out.push(makeTonal(anchor,partitions[i],roles[i]));
    }
    for(const b of members)modeled.add(b.id);
    if(out.length>before)plans.push({neutral:f.neutral,ids:new Set(members.map(b=>b.id)),clusters:out.slice(before)});
  }
  if(!out.length)return;
  // A true dark, nearly neutral part of a colored tonal artwork may require
  // a black ink even if the neutral distribution is too narrow to propose a
  // full photographic gray family. Keep independent solid colors untouched.
  const darkNeutral=bins.filter(b=>!modeled.has(b.id)&&Math.hypot(b.lab[1],b.lab[2])<8&&brightness(b.rgb)<=55);
  const darkMass=weightOf(darkNeutral);
  const allNeutral=weightOf(neutral.filter(b=>!modeled.has(b.id)));
  if(plans.some(p=>!p.neutral)&&!plans.some(p=>p.neutral)&&darkNeutral.length>=2&&darkMass>=total*.015&&darkMass>=allNeutral*.65&&darkNeutral.reduce((sum,b)=>sum+b.core,0)<darkMass*.35){
    const anchor=strongest(darkNeutral),members=darkNeutral.filter(b=>b.core<2||b.core<b.weight*.65||screenDeltaE2000(anchor.lab,b.lab)<=3);
    if(weightOf(members)>=total*.015){
      const black=makeTonal(anchor,members,'black');out.push(black);
      plans.push({neutral:true,ids:new Set(members.map(b=>b.id)),clusters:[black]});
      for(const b of members)modeled.add(b.id);
    }
  }
  // Explain weak neighboring shade bins in a recognized tonal image using
  // the source ink's chromaticity direction. In RGB, mixtures towards black
  // or white change brightness/saturation along the achromatic axis; the
  // orthogonal hue component remains approximately in the ink direction.
  // Slightly wider residuals need positive spatial contact with that family;
  // an isolated different hue or coherent flat color remains a candidate.
  type Candidate={bin:Bin;plan:number;compatible:Set<number>;near:number;mixedNear:number;weakNeutral:boolean;extended:boolean;minimumContact:number;bridge?:[number,number];relaxedAlpha:boolean;neutralFringe:boolean};const candidates=new Map<number,Candidate>();
  for(const b of bins){
    if(modeled.has(b.id)||b.core>=2&&b.core>=b.weight*.65)continue;
    const c=b.lab,labC=Math.hypot(c[1],c[2]),v=chromaVector(b.rgb),mag=Math.hypot(...v);
    let best=-1,bestScore=Infinity;const compatible=new Set<number>();
    const rare=b.core===0&&b.weight<=total*.0005;
    for(const [i,p] of plans.entries()){
      const anchor=p.clusters.find(c=>c.tonalRole==='main')??p.clusters[0];
      const uncertainty=Math.min(15,255/Math.max(1,b.maxAlpha)*1.5);
      let score=Infinity;
      if(p.neutral){if(labC<=22+uncertainty*.5)score=labC/24;}
      else{
        const a=chromaVector(anchor.rgb),length=Math.hypot(...a);
        if(length){
          const dot=v.reduce((n,x,k)=>n+x*a[k],0)/length;
          const perp=Math.sqrt(Math.max(0,mag*mag-dot*dot));
          if(dot>=0&&hueDistance(hue(b.rgb),hue(anchor.rgb))<=36&&perp<=Math.max(7,mag*.45)+uncertainty)score=perp/Math.max(10,mag)+.05;
        }
      }
      if(Number.isFinite(score))compatible.add(i);
      if(score<bestScore){best=i;bestScore=score;}
    }
    let bridge:[number,number]|undefined;
    if(best<0&&rare){
      // A weak mixed tone between two established tonal families can be
      // slightly outside either individual hue model. Treat it as eligible
      // only with both families in its local spatial neighbourhood (below).
      // This is a geometric mixture hypothesis, not a minimum-area deletion.
      // An identical single pixel isolated from the transition is retained.
      let bestBridge=Infinity;
      for(let i=0;i<plans.length;i++)for(let j=i+1;j<plans.length;j++){
        const p=plans[i],q=plans[j];if(p.neutral&&q.neutral)continue;
        const ink=(p:typeof plans[number])=>p.clusters.find(c=>c.tonalRole==='main')??p.clusters[0];
        const pa=ink(p),qa=ink(q),a=chromaVector(pa.rgb),z=chromaVector(qa.rgb);
        const dot3=(a:RGB,b:RGB)=>a.reduce((n,x,k)=>n+x*b[k],0);
        const aa=dot3(a,a),zz=dot3(z,z),az=dot3(a,z),va=dot3(v,a),vz=dot3(v,z);
        const uncertainty=Math.min(15,255/Math.max(1,b.maxAlpha)*1.5);
        let error=Infinity,primary=i;
        if(p.neutral||q.neutral){
          const colored=p.neutral?qa:pa,axis=p.neutral?z:a,len=Math.hypot(...axis),proj=len?dot3(v,axis)/len:0;
          const perp=Math.sqrt(Math.max(0,mag*mag-proj*proj));
          const inkC=Math.hypot(colored.lab[1],colored.lab[2]);
          // Diluting a chromatic ink with black/gray/light tones may shift
          // the apparent hue. A vivid independent accent is not eligible.
          if(len&&proj>=0&&mag<=len*1.05+uncertainty&&labC<=inkC*.82+5&&hueDistance(hue(b.rgb),hue(colored.rgb))<=42&&perp<=Math.max(8,mag*.62)+uncertainty){error=perp/Math.max(10,mag);primary=p.neutral?j:i;}
        }else{
          // Independent chroma axes can mix; nonnegative coefficients and
          // a bounded total contribution keep the candidate in the ink cone.
          const det=aa*zz-az*az;
          if(det>1e-4){
            const ca=(va*zz-vz*az)/det,cz=(vz*aa-va*az)/det;
            const residual=Math.hypot(...v.map((x,k)=>x-ca*a[k]-cz*z[k]));
            if(ca>=.05&&cz>=.05&&ca+cz<=1.05&&residual<=8+uncertainty){error=residual/Math.max(10,mag);primary=ca>=cz?i:j;}
          }
        }
        if(error<bestBridge){bestBridge=error;bridge=[i,j];best=primary;}
      }
    }
    // A mostly neutral tonal image can have narrow colored fringes from
    // resampling, chroma correction or distressed texture. A handful of
    // RGB bins beyond the ordinary neutral envelope is not by itself a
    // new pigment. Only consider them where the established neutral plan
    // and a spatially continuous, weakening chroma fringe can explain them.
    // Strong, flat and isolated accents retain the existing selection path.
    const neutralFringe=best<0&&rare&&b.maxAlpha>=128&&labC<=32&&plans.some(p=>p.neutral);
    if(neutralFringe)best=plans.findIndex(p=>p.neutral);
    if(best>=0){
      const relaxedAlpha=rare&&b.maxAlpha<255&&labC<=8;
      candidates.set(b.id,{bin:b,plan:best,compatible,near:0,mixedNear:0,
        weakNeutral:labC<=24&&[...compatible].some(i=>plans[i].neutral),
        // A diluted shade/alpha fringe may lie slightly outside the immediate
        // edge of a modeled family. Expand context only for tiny unstructured
        // low-chroma or translucent candidates, never a vivid opaque accent.
        extended:b.core===0&&b.weight<=total*.005&&(labC<=24||b.maxAlpha<255),
        minimumContact:b.maxAlpha<=64&&labC<=20||relaxedAlpha?.60:.75,
        bridge,relaxedAlpha,neutralFringe,
      });
    }
  }
  if(candidates.size){
    const assigned=new Map<number,number>();for(const [i,p] of plans.entries())for(const id of p.ids)assigned.set(id,i);
    const idAt=(i:number)=>exactMode?d[i]*65536+d[i+1]*256+d[i+2]:(d[i]>>3)*1024+(d[i+1]>>3)*32+(d[i+2]>>3);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4;if(!d[i+3])continue;
      const candidate=candidates.get(idAt(i));if(!candidate)continue;
      if(candidate.neutralFringe){
        const mean=(d[i]+d[i+1]+d[i+2])/3;
        const ar=d[i]-mean,ag=d[i+1]-mean,ab=d[i+2]-mean,length2=ar*ar+ag*ag+ab*ab;
        if(length2<1)continue;
        let grayMin=Infinity,grayMax=-Infinity,gray=0,levels=0,minProjection=Infinity,maxProjection=-Infinity,adjacent=false;
        for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
          if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
          const j=((y+dy)*w+x+dx)*4;if(d[j+3]<128)continue;
          const m=(d[j]+d[j+1]+d[j+2])/3;
          const owner=assigned.get(idAt(j));
          if(owner!==undefined&&plans[owner].neutral&&Math.max(d[j],d[j+1],d[j+2])-Math.min(d[j],d[j+1],d[j+2])<=14){
            gray++;grayMin=Math.min(grayMin,m);grayMax=Math.max(grayMax,m);
          }
          const vr=d[j]-m,vg=d[j+1]-m,vb=d[j+2]-m,dot=(vr*ar+vg*ag+vb*ab)/length2;
          if(dot<.15||dot>.85)continue;
          const residual=(vr-dot*ar)**2+(vg-dot*ag)**2+(vb-dot*ab)**2;
          if(residual>Math.max(9,length2*.06))continue;
          levels|=1<<Math.min(6,Math.floor((dot-.15)/.1));
          minProjection=Math.min(minProjection,dot);maxProjection=Math.max(maxProjection,dot);
          if(Math.abs(dx)<=1&&Math.abs(dy)<=1)adjacent=true;
        }
        // Multiple distinct intermediate chroma levels, including an
        // adjacent weakening sample, and contrasting neutral luminances
        // are positive evidence of an edge fringe. A standalone weak
        // colored mark on a flat field does not satisfy this test.
        let bands=0;for(let bits=levels;bits;bits>>=1)bands+=bits&1;
        if(gray>=6&&grayMax-grayMin>=24&&bands>=3&&maxProjection-minProjection>=.2&&adjacent)candidate.near+=d[i+3]/255;
        continue;
      }
      if(candidate.bridge){
        const [a,b]=candidate.bridge,tones=new Set<number>();let hasA=false,hasB=false,adjacent=false;
        for(let dy=-5;dy<=5;dy++){
          for(let dx=-5;dx<=5;dx++){
            if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
            const j=((y+dy)*w+x+dx)*4;if(d[j+3]<16)continue;
            const id=idAt(j),owner=assigned.get(id);
            if(owner!==a&&owner!==b)continue;
            hasA ||= owner===a;hasB ||= owner===b;
            adjacent ||= Math.abs(dx)<=3&&Math.abs(dy)<=3;
            if(tones.size<3)tones.add(id);
            if(hasA&&hasB&&adjacent&&tones.size>=3)break;
          }
          if(hasA&&hasB&&adjacent&&tones.size>=3)break;
        }
        if(hasA&&hasB&&adjacent&&tones.size>=3)candidate.near+=d[i+3]/255;
        continue;
      }
      let near=false,mixed=false;
      // A neutral shade intermixed in a tonal colored region may be made
      // from the already-established gray/black ink; there need not be a
      // pure near-black pixel exactly next to every gray highlight. Require
      // multiple distinct neighboring model tones rather than a single flat
      // color, so standalone tiny accents don't disappear in uniform fills.
      let first=-1,second=-1,related=false;
      const visit=(dx:number,dy:number,extended:boolean)=>{
        if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)return;
        const j=((y+dy)*w+x+dx)*4;if(d[j+3]<16)return;
        const id=idAt(j),owner=assigned.get(id);
        if(owner===undefined)return;
        if(candidate.compatible.has(owner)){
          related=true;
          if(!extended)near=true;
        }
        if(candidate.weakNeutral||candidate.extended){if(first<0)first=id;else if(id!==first&&second<0)second=id;if(second>=0&&id!==first&&id!==second)mixed=true;}
      };
      for(let dy=-3;dy<=3;dy++){
        for(let dx=-3;dx<=3;dx++){
          visit(dx,dy,false);
          if(near&&(!candidate.weakNeutral||mixed))break;
        }
        if(near&&(!candidate.weakNeutral||mixed))break;
      }
      if((!near||candidate.relaxedAlpha&&!mixed)&&candidate.extended&&!(candidate.weakNeutral&&mixed)){
        // Bounded second ring: at most 72 additional neighbor probes, and
        // only for a very small ambiguous residual bin. Extended contact
        // needs a related tonal family AND varied neighboring shade bins.
        for(let dy=-5;dy<=5;dy++){
          for(let dx=-5;dx<=5;dx++){
            if(Math.abs(dx)<=3&&Math.abs(dy)<=3)continue;
            visit(dx,dy,true);
            if(related&&mixed)break;
          }
          if(related&&mixed)break;
        }
        if(related&&mixed)near=true;
      }
      if(near&&(!candidate.relaxedAlpha||mixed))candidate.near+=d[i+3]/255;
      else if(candidate.weakNeutral&&mixed)candidate.mixedNear+=d[i+3]/255;
    }
    // Keep an aggregate bound as well as a per-bin bound. Many weakly
    // supported colors must not be hidden simply because each one is rare.
    const fringeMass=[...candidates.values()].filter(c=>c.neutralFringe&&c.near>=c.bin.weight*.9).reduce((sum,c)=>sum+c.bin.weight,0);
    for(const {bin,plan,near,mixedNear,minimumContact,neutralFringe} of candidates.values()){
      if(neutralFringe ? fringeMass>total*.0015||near<bin.weight*.9 : near+mixedNear<bin.weight*minimumContact)continue;
      const p=plans[plan];
      const target=p.clusters.reduce((a,b)=>screenDeltaE2000(bin.lab,b.lab)<screenDeltaE2000(bin.lab,a.lab)?b:a);
      target.weight+=bin.weight;target.core+=bin.core;target.sourceBins?.push(bin);modeled.add(bin.id);
    }
  }
  // Residual colors are not a second standalone picture. The residual
  // histogram can exaggerate a narrow matte/fringe into a full spot color.
  // Compare actual neighboring source samples with the established tonal
  // family before clustering that residual. Keep coherent flat accents,
  // isolated pixels and anything lacking a local transition witness.
  const ownerByBin=new Map<number,Cluster>();
  for(const c of out)for(const b of c.sourceBins??[])ownerByBin.set(b.id,c);
  const residualBins=bins.filter(b=>!modeled.has(b.id)&&b.core<Math.max(1,b.weight*.25));
  const residualWeight=weightOf(residualBins);
  if(residualBins.length&&residualBins.length<=1024&&residualWeight<=total*.045){
    const evidence=new Map(residualBins.map(b=>[b.id,{b,covered:0,opaque:0,opaqueCovered:0,weights:new Map<Cluster,number>()}]));
    const binAt=(i:number)=>exactMode?d[i]*65536+d[i+1]*256+d[i+2]:(d[i]>>3)*1024+(d[i+1]>>3)*32+(d[i+2]>>3);
    const rgbAt=(i:number):RGB=>[d[i],d[i+1],d[i+2]];
    const lum=(r:RGB)=>.2126*r[0]+.7152*r[1]+.0722*r[2];
    const cRange=(r:RGB)=>Math.max(...r)-Math.min(...r);
    const compatibleHue=(a:RGB,b:RGB)=>cRange(a)<=24&&cRange(b)<=28||cRange(a)>10&&cRange(b)>10&&hueDistance(hue(a),hue(b))<=32;
    const matteCompatible=(dense:RGB,thin:RGB)=>{
      if(compatibleHue(dense,thin))return true;
      if(cRange(dense)<20&&cRange(thin)<=42)return true;
      const a=chromaVector(dense),b=chromaVector(thin),len=Math.hypot(...a),mag=Math.hypot(...b);
      if(!len)return false;
      const projection=b.reduce((n,x,k)=>n+x*a[k],0)/len;
      return projection>=0&&mag<=len+4&&Math.sqrt(Math.max(0,mag*mag-projection*projection))<=Math.max(14,.55*mag);
    };
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4,alpha=d[i+3];if(alpha<16)continue;
      const e=evidence.get(binAt(i));if(!e)continue;if(alpha>=240)e.opaque+=alpha/255;
      const color=rgbAt(i),light=lum(color);
      let best:Cluster|undefined,bestDistance=Infinity;
      const local=new Map<Cluster,{rgb:RGB;alpha:number;distance:number;dx:number;dy:number}[]>();
      let transparent=false;
      const emptySide:{dx:number;dy:number}[]=[];
      const nearby:{rgb:RGB;alpha:number;dx:number;dy:number}[]=[];
      for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
        if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
        const j=((y+dy)*w+x+dx)*4,a=d[j+3];
        if(a<=8){transparent=true;if(Math.abs(dx)<=2&&Math.abs(dy)<=2)emptySide.push({dx,dy});continue;}
        const r=rgbAt(j),owner=ownerByBin.get(binAt(j));
        nearby.push({rgb:r,alpha:a,dx,dy});
        if(owner){const list=local.get(owner)??[];list.push({rgb:r,alpha:a,distance:dist2(r,color),dx,dy});local.set(owner,list);}
      }
      for(const [owner,samples] of local){
        // A chromatic tint or near-neutral tonal texture: require close
        // actual family samples at similar opacity and distinct tones in
        // the neighborhood. Flat separately authored marks have no such
        // local tonal continuation merely because the anchor is nearby.
        const close=samples.filter(s=>Math.abs(s.alpha-alpha)<=20&&s.distance<=22*22&&compatibleHue(s.rgb,color));
        const bracket=close.some(a=>close.some(b=>
          a.dx*b.dx+a.dy*b.dy<0&&dist2(a.rgb,b.rgb)>=8*8&&chordDistance(color,a.rgb,b.rgb)<=7&&
          lum(color)>=Math.min(lum(a.rgb),lum(b.rgb))-3&&lum(color)<=Math.max(lum(a.rgb),lum(b.rgb))+3));
        const blend=close.length>=3&&bracket&&close.some(s=>s.distance<=13*13);
        // Alpha-linked lightening/fringe: the underlying family gets more
        // saturated/darker as opacity rises. Require a zero-opacity edge,
        // two distinctly different partial coverage levels of related hue,
        // and a higher-opacity source-family witness. Never infer absence
        // from transparency alone (semi-transparent authored accents exist).
        const high=samples.filter(s=>s.alpha>=Math.min(240,alpha+12)&&s.alpha>=96&&matteCompatible(s.rgb,color)&&lum(s.rgb)<=light+9);
        const low=nearby.filter(s=>s.alpha>=12&&s.alpha<=alpha-12&&matteCompatible(color,s.rgb)&&lum(s.rgb)>=light-9);
        const rising=nearby.filter(s=>s.alpha>=alpha+12&&matteCompatible(s.rgb,color)&&lum(s.rgb)<=light+9);
        const alphaFringe=transparent&&high.length>0&&low.length>0&&(rising.length>0||alpha>=240)&&
          high.some(a=>low.some(b=>lum(b.rgb)-lum(a.rgb)>=16))&&
          // The observed color must move toward the pale matte, not
          // introduce a new saturated pigment as opacity falls.
          high.some(s=>cRange(color)<=cRange(s.rgb)+18&&light>=lum(s.rgb)-5);
        // Terminal pixels in a coverage ramp have no lower-alpha
        // visible sample to inspect. Require two ordered brighter-alpha
        // witnesses, an opposite empty side, and contraction toward the
        // pale matte; do not extend the rule to opaque isolated colors.
        const terminal=alpha<=160&&high.some(a=>emptySide.some(z=>a.dx*z.dx+a.dy*z.dy<0)&&
          rising.some(b=>b.alpha<a.alpha-12&&b.alpha>=alpha+12&&
            b.dx*a.dx+b.dy*a.dy>0&&lum(b.rgb)>=lum(a.rgb)-8&&lum(b.rgb)<=light+9&&
            matteCompatible(a.rgb,b.rgb)&&cRange(color)<=cRange(a.rgb)+18));
        if(blend||alphaFringe||terminal){
          const nearest=samples.reduce((m,s)=>Math.min(m,s.distance),Infinity);
          if(nearest<bestDistance){bestDistance=nearest;best=owner;}
        }
      }
      if(best){const weight=alpha/255;e.covered+=weight;if(alpha>=240)e.opaqueCovered+=weight;e.weights.set(best,(e.weights.get(best)??0)+weight);}
    }
    let ambiguousMass=0,ambiguousEvidence=0;
    for(const {b,covered,opaque,opaqueCovered,weights} of evidence.values()){
      if(covered<b.weight*.85||opaqueCovered<opaque-.001||!weights.size){
        // Some positive matte evidence, but no proof of an entire bin.
        // Keep the unresolved residual visible and do not confirm a
        // physical form count based on its isolated histogram.
        if(opaqueCovered>=opaque-.001&&covered>0){ambiguousMass+=b.weight;ambiguousEvidence+=covered;}
        continue;
      }
      const target=[...weights.entries()].sort((a,b)=>b[1]-a[1])[0][0];
      target.weight+=b.weight;target.core+=b.core;target.sourceBins?.push(b);modeled.add(b.id);
    }
    if(ambiguousEvidence>=2&&ambiguousEvidence>=ambiguousMass*.35)uncertainTone=true;
  }
  const remaining=bins.filter(b=>!modeled.has(b.id));
  // A genuinely opaque one-pixel accent is still meaningful. Only ignore
  // extremely weak partially transparent quantization specks, and only if
  // their *total* contribution is negligible, as in the flat-color analyzer.
  const tiny=remaining.filter(b=>b.weight<1&&b.maxAlpha<255);
  const noise=weightOf(tiny),tinyIds=new Set(tiny.map(b=>b.id));
  return {clusters:out,remaining:remaining.filter(b=>!tinyIds.has(b.id)),uncertain:uncertainTone||noise>total*.002,lightHighlights,...(grayPlateauAnchors.length?{grayPlateauAnchors}:{})};
}
/** Discharge can use the cloth as the dark end of a textured ramp. A
 * frame-connected, substrate-like matte alone is NOT permission to omit black:
 * require established tonal evidence, a single ink direction, a substantial
 * continuous range and definite pale highlights. Preserve all separate flat
 * components; alternative physical film recipes still require a test strike. */
function dischargeRampPlan(bins:Bin[],total:number,original:ReturnType<typeof tonalPlan>,spots:TonalContextSpot[],fabric:RGB):ReturnType<typeof tonalPlan> {
  const matte=spots.find(s=>s.matte);
  if(!original||original.uncertain||!matte||screenDeltaE2000(screenRgbToLab(fabric),screenRgbToLab(matte.rgb))>9||Math.max(...fabric)-Math.min(...fabric)>16)return;
  if(spots.some(s=>!s.matte&&brightness(s.rgb)<40))return; // true disconnected dark pigment
  const chroma=(b:Bin)=>Math.hypot(...chromaVector(b.rgb));
  // The missing pale tail is exactly the role the old estimate cannot
  // represent. Permit it only if the residual is a nonflat, near-neutral
  // bright extension, not an unexplained independent ink.
  const unsupported=original.remaining.filter(b=>brightness(b.rgb)<190||chroma(b)>22||b.core>=2&&b.core>=b.weight*.65);
  if(weightOf(unsupported)>total*.002||bins.length<32)return;
  const mid=bins.filter(b=>brightness(b.rgb)>=70&&brightness(b.rgb)<190);
  const high=bins.filter(b=>brightness(b.rgb)>=205&&chroma(b)<=22);
  const dark=bins.filter(b=>brightness(b.rgb)<60);
  if(weightOf(mid)<total*.12||weightOf(dark)<total*.10||weightOf(high)<total*.006)return;
  const band=new Float64Array(16);for(const b of bins)band[Math.min(15,Math.floor(brightness(b.rgb)/16))]+=b.weight;
  if([...band].filter(m=>m>=total*.005).length<10)return;
  const neutral=weightOf(bins.filter(b=>chroma(b)<=7))>=total*.985;
  let anchors:Bin[]=[];
  const residual=new Set(unsupported.map(b=>b.id));
  const white=strongest(high.filter(b=>brightness(b.rgb)>=quantile(high,.80,b=>brightness(b.rgb))));
  if(neutral){
    // Support two ink-bearing gray ranges in addition to the pale highlight
    // if the artwork contains a wide textured neutral excursion. The gray
    // anchors are actual source shades, not preset Pantone codes.
    const low=mid.filter(b=>brightness(b.rgb)<128),light=bins.filter(b=>brightness(b.rgb)>=128&&brightness(b.rgb)<205);
    if(weightOf(low)<total*.12||weightOf(light)<total*.12)return;
    const q=quantile(low,.45,b=>brightness(b.rgb));
    const gray=strongest(low.filter(b=>Math.abs(brightness(b.rgb)-q)<=10)),silver=strongest(light);
    if(screenDeltaE2000(gray.lab,silver.lab)<15||screenDeltaE2000(silver.lab,white.lab)<5)return;
    anchors=[gray,silver,white];
  }else{
    const midMass=weightOf(mid),v=mid.reduce((a,b)=>{const u=chromaVector(b.rgb);return a.map((n,k)=>n+u[k]*b.weight) as unknown as RGB;},[0,0,0] as RGB);
    const len=Math.hypot(...v);if(!len||len/midMass<9||len/midMass>48)return;
    // A single low-chroma ink direction may be darkened by cloth or diluted
    // with the light pigment. Do not apply to independent saturated colors.
    const onAxis=(b:Bin)=>{const u=chromaVector(b.rgb),mag=Math.hypot(...u),projection=u.reduce((s,n,k)=>s+n*v[k],0)/len;
      return projection>=-3&&Math.sqrt(Math.max(0,mag*mag-projection*projection))<=Math.max(6,mag*.25);};
    if(weightOf(bins.filter(onAxis))<total*.99||quantile(bins,.98,chroma)>55)return;
    for(const b of bins)if(!onAxis(b))residual.add(b.id);
    const strongestMid=mid.filter(b=>chroma(b)>=quantile(mid,.65,chroma));
    anchors=[strongest(strongestMid),white];
  }
  // Independently stable source swatches are retained outside this plan;
  // reject when an unmatched one would falsely become a cloth/shading role.
  for(const s of spots.filter(s=>!s.matte)){
    const lab=screenRgbToLab(s.rgb);
    if(isArtworkWhite(s.rgb)){anchors[anchors.length-1]={rgb:s.rgb,lab,id:-1,weight:s.weight,core:s.weight,maxAlpha:255};continue;}
    const i=anchors.findIndex(a=>screenDeltaE2000(a.lab,lab)<=5);
    if(i<0)return;
    anchors[i]={rgb:s.rgb,lab,id:-1,weight:s.weight,core:s.weight,maxAlpha:255};
  }
  const partitions=anchors.map(()=>[] as Bin[]);
  for(const b of bins){
    if(residual.has(b.id))continue;
    const i=brightness(b.rgb)>=205&&chroma(b)<=22?anchors.length-1:neutral&&brightness(b.rgb)>=128?1:0;
    partitions[i].push(b);
  }
  if(partitions.some(p=>!p.length))return;
  return {clusters:anchors.map((a,i)=>makeTonal(a,partitions[i],neutral||i===anchors.length-1?'neutral':'main')),remaining:bins.filter(b=>residual.has(b.id)),uncertain:false,lightHighlights:true};
}
function nearestCluster(bin:Bin,clusters:readonly Cluster[]):{index:number;distance:number} {
  let index=-1,distance=Infinity;
  for(let i=0;i<clusters.length;i++){
    const c=clusters[i];
    // A very distant lightness excludes close candidates in the small merge radius.
    if(Math.abs(c.lab[0]-bin.lab[0])>18)continue;
    const d=screenDeltaE2000(c.lab,bin.lab);
    if(d<distance){index=i;distance=d;}
  }
  return {index,distance};
}
function selectClusters(bins:Bin[],total:number,d:Uint8Array|Uint8ClampedArray,w:number,h:number,exactMode:boolean):{clusters:Cluster[];complex:boolean;residual:number} {
  if(!bins.length)return {clusters:[],complex:false,residual:0};
  const clusters:Cluster[]=[];
  // Coherent flat bins first, then high-mass bins. Do not select K by the equipment limit.
  // A source-over raster uses integer premultiplied RGBA internally; when
  // unpremultiplying almost-transparent pixels, one unit can become tens of
  // sRGB levels. Prefer sufficiently opaque evidence before selecting seeds.
  const highestAlpha=bins.reduce((max,b)=>Math.max(max,b.maxAlpha),0);
  const strongAlpha=Math.min(96,Math.ceil(highestAlpha*.75));
  const sorted=bins.slice().sort((a,b)=>Number(b.maxAlpha>=strongAlpha)-Number(a.maxAlpha>=strongAlpha)||b.weight-a.weight||b.core-a.core||a.id-b.id);
  const residual:Bin[]=[];
  let complex=false;
  const merge=(bin:Bin,seed:boolean,allowTexture=false)=>{
    // Alpha round-trip artifacts are not extra print forms. Only merge a
    // weak-opacity bin into a more reliable anchor if all RGB channels could
    // differ by one premultiplied 8-bit unit (with small conversion jitter).
    // The absolute RGB cap prevents arbitrary/distant translucent inks from
    // disappearing except at nearly invisible, sub-8-bit-alpha fringes. Opaque distinct fills never
    // use this rule; it also works for the mixed-color coarse histogram.
    if(bin.maxAlpha<=64){
      let best:Cluster|undefined,bestDistance=Infinity;
      const tolerance=Math.min(bin.maxAlpha<=8?255:35,1.15*255/bin.maxAlpha+2);
      for(const c of clusters){
        if(c.maxAlpha<strongAlpha||c.maxAlpha<1.5*bin.maxAlpha)continue;
        // At tiny alpha there is effectively no source RGB precision. A
        // weak fringe may be absorbed, but a significant translucent area
        // or a predominantly translucent independent mark is not erased.
        if(bin.maxAlpha<=8&&(bin.weight>c.anchorWeight*.15||bin.core>bin.weight*.65))continue;
        if(!bin.rgb.every((v,i)=>Math.abs(v-c.rgb[i])<=tolerance))continue;
        const distance=dist2(bin.rgb,c.rgb);
        if(distance<bestDistance){best=c;bestDistance=distance;}
      }
      if(best){best.weight+=bin.weight;best.core+=bin.core;best.sourceBins?.push(bin);return true;}
    }
    // Texture/compression variation can produce several similar RGB values
    // in the same ink. Use the best-supported actual shade as its anchor,
    // not the mean of pixels or the closest Pantone. A subordinate noisy
    // color is merged at ΔE00 <= 8 (similarity ~73%+) only if it lacks
    // independent flat interior and its visible alpha-weighted area is at
    // most 15% of the *original* anchor area. Aggregated mass must never
    // enlarge the radius and swallow other colors through chaining.
    if(allowTexture&&bin.core<bin.weight*.28){
      let best:Cluster|undefined,bestDistance=Infinity;
      for(const c of clusters){
        if(bin.weight>c.anchorWeight*.15||Math.abs(c.lab[0]-bin.lab[0])>18)continue;
        const distance=screenDeltaE2000(c.lab,bin.lab);
        if(distance>8)continue;
        if(!best||c.anchorWeight>best.anchorWeight||c.anchorWeight===best.anchorWeight&&distance<bestDistance){best=c;bestDistance=distance;}
      }
      if(best){best.weight+=bin.weight;best.core+=bin.core;best.sourceBins?.push(bin);return true;}
    }
    const near=nearestCluster(bin,clusters);
    // Two well-supported, very flat colors can be deliberate close brand shades.
    const prior=near.index>=0?clusters[near.index]:undefined;
    const stable=seed&&bin.core>bin.weight*.65&&bin.weight>=total*.005;
    const threshold=stable&&prior&&prior.anchorCore>prior.anchorWeight*.65&&prior.anchorWeight>=total*.005?1.0:seed&&bin.core>bin.weight*.65?2.8:5.0;
    if(near.index>=0&&near.distance<=threshold){clusters[near.index].weight+=bin.weight;clusters[near.index].core+=bin.core;clusters[near.index].sourceBins?.push(bin);return true;}
    return false;
  };
  // Preserve tiny coherent fills irrespective of percentage of the overall design.
  // Significant unstructured color becomes a seed only if it cannot be explained later as edge blending.
  for(const bin of sorted){
    const coherent=bin.core>=Math.min(2,total*.01)&&bin.core>=bin.weight*.28;
    if(!clusters.length||coherent){
      if(merge(bin,true))continue;
      if(clusters.length>=MAX_DETECTED){complex=true;residual.push(bin);continue;}
      clusters.push({rgb:bin.rgb,lab:bin.lab,weight:bin.weight,core:bin.core,maxAlpha:bin.maxAlpha,anchorWeight:bin.weight,anchorCore:bin.core,sourceBins:[bin]});
    }else residual.push(bin);
  }
  if(complex&&clusters.length>=MAX_DETECTED)return {clusters,complex:true,residual:total-clusters.reduce((sum,c)=>sum+c.weight,0)};
  const unassigned:Bin[]=[];
  // Intermediate edge colors must be spatially near the two actual fills, not just
  // accidentally lie between their RGB colors. JPEG introduces narrow chroma/ringing
  // bands off the exact linear segment. Recognize such bands only with evidence of
  // multiple intermediate colors; a single intentional narrow third stripe is retained.
  const edges=new Map<number,{bin:Bin;a:number;b:number;near:number;context:number;corner:boolean}>();
  let edgeMass=0;
  for(const bin of residual){
    if(merge(bin,false))continue;
    let pair:[number,number]|undefined,best=Infinity,jpegPair:[number,number]|undefined,bestJpeg=Infinity;
    const rare=!exactMode&&bin.maxAlpha>=128&&bin.core===0&&bin.weight<=total*.0001;
    if(bin.core<bin.weight*.25)for(let i=0;i<clusters.length&&i<12;i++)for(let j=i+1;j<clusters.length&&j<12;j++){
      const distance=chordDistance(bin.rgb,clusters[i].rgb,clusters[j].rgb);
      if(distance<best){best=distance;pair=[i,j];}
      if(rare){const jDist=jpegMixDistance(bin.rgb,clusters[i].rgb,clusters[j].rgb);if(jDist<bestJpeg){bestJpeg=jDist;jpegPair=[i,j];}}
    }
    // JPEG ringing at a diagonal/corner can leave the RGB chord because
    // luma and chroma blend independently. Admit only tiny, non-core coarse
    // histogram candidates to the extra spatial checks; exact/flat fills
    // always retain the original criterion.
    const corner=!!pair&&rare&&(best<=64||bestJpeg<=18);
    if(corner&&best>64&&jpegPair)pair=jpegPair;
    if(pair&&(best<=42||corner)){edges.set(bin.id,{bin,a:pair[0],b:pair[1],near:0,context:0,corner});edgeMass+=bin.weight;}
    else unassigned.push(bin);
  }
  let blended=0;
  // Bound additional spatial pass to a small fraction of mostly-flat artwork.
  if(edges.size&&edges.size<=512&&edgeMass<=total*.045){
    const directions=[[1,0],[0,1],[1,1],[1,-1]] as const;
    function closeAt(x:number,y:number,rgb:RGB):boolean {
      if(x<0||y<0||x>=w||y>=h)return false;
      const k=(y*w+x)*4;
      return d[k+3]>64&&(d[k]-rgb[0])**2+(d[k+1]-rgb[1])**2+(d[k+2]-rgb[2])**2<=24**2;
    }
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const k=(y*w+x)*4,alpha=d[k+3]/255;
      if(!alpha)continue;
      const r=d[k],g=d[k+1],b=d[k+2];
      const edge=edges.get(exactMode?r*65536+g*256+b:(r>>3)*1024+(g>>3)*32+(b>>3));
      if(!edge)continue;
      const a=clusters[edge.a].rgb,bRgb=clusters[edge.b].rgb;
      let found=false;
      for(const [dx,dy] of directions){
        let ap=false,am=false,bp=false,bm=false;
        for(const n of [1,2,4,8]){
          ap ||= closeAt(x+dx*n,y+dy*n,a);am ||= closeAt(x-dx*n,y-dy*n,a);
          bp ||= closeAt(x+dx*n,y+dy*n,bRgb);bm ||= closeAt(x-dx*n,y-dy*n,bRgb);
          if((ap&&bm)||(bp&&am)){found=true;break;}
        }
        if(found)break;
      }
      let contextual=found;
      if(!found&&edge.corner&&d[k+3]>=128){
        // A genuine tiny accent situated in a flat color has no transition
        // neighbourhood. At a corner, unlike a straight edge, the two real
        // colors may not lie on opposite straight rays. Require both real
        // fills and multiple nearby intermediate edge colors, including a
        // directly adjacent blend. Limit this extra pass to rare noisy bins.
        let hitsA=0,hitsB=0,adjacentBlend=false;
        const tones=new Set<number>();
        for(let dy=-10;dy<=10;dy++)for(let dx=-10;dx<=10;dx++){
          if((dx===0&&dy===0)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
          if(closeAt(x+dx,y+dy,a)){hitsA++;continue;}
          if(closeAt(x+dx,y+dy,bRgb)){hitsB++;continue;}
          const q=((y+dy)*w+x+dx)*4;
          if(d[q+3]<=64)continue;
          const key=(d[q]>>3)*1024+(d[q+1]>>3)*32+(d[q+2]>>3);
          if(key===edge.bin.id)continue;
          const rgb:RGB=[d[q],d[q+1],d[q+2]];
          if(chordDistance(rgb,a,bRgb)<=42||jpegMixDistance(rgb,a,bRgb)<=18){tones.add(key);if(Math.abs(dx)<=1&&Math.abs(dy)<=1)adjacentBlend=true;}
        }
        contextual=hitsA>=2&&hitsB>=2&&tones.size>=2;
        found=contextual&&adjacentBlend;
      }
      if(contextual)edge.context+=alpha;
      if(found)edge.near+=alpha;
    }
    const shadeCounts=new Map<string,number>();
    for(const edge of edges.values())if(edge.near>=edge.bin.weight*.65){const key=`${edge.a}:${edge.b}`;shadeCounts.set(key,(shadeCounts.get(key)??0)+1);}
    for(const edge of edges.values()){
      if(edge.near>=edge.bin.weight*.65&&(shadeCounts.get(`${edge.a}:${edge.b}`)??0)>=2)blended+=edge.bin.weight;
      else {
        // A rare noisy color that is consistently situated around genuine
        // transitions, but lacks enough direct evidence to merge, is an
        // ambiguous edge shade, not a confidently distinct form. Preserve
        // its candidate in manual review rather than silently erase it.
        if(edge.corner&&edge.context>=edge.bin.weight*.65)complex=true;
        unassigned.push(edge.bin);
      }
    }
  }else for(const edge of edges.values())unassigned.push(edge.bin);
  let unknown=0;
  for(const bin of unassigned){
    if(merge(bin,false,true))continue;
    // One isolated low-alpha speck is more likely noise; many such specks make the estimate manual.
    if(bin.weight<Math.min(1,total*.01)){unknown+=bin.weight;continue;}
    if(clusters.length>=MAX_DETECTED){complex=true;unknown+=bin.weight;break;}
    clusters.push({rgb:bin.rgb,lab:bin.lab,weight:bin.weight,core:bin.core,maxAlpha:bin.maxAlpha,anchorWeight:bin.weight,anchorCore:bin.core,sourceBins:[bin]});
  }
  // A gradient crossing color families may have small bin counts but large overall residual weight.
  if(blended>total*.025||unknown>total*.002)complex=true;
  clusters.sort((a,b)=>b.weight-a.weight||rgbHex(a.rgb).localeCompare(rgbHex(b.rgb)));
  return {clusters,complex,residual:blended+unknown};
}

/** Local flat-color evidence can establish a graphic palette even when its
 * anti-aliased edges include many RGB values. Reuse the original pixels for
 * boundary evidence: erasing all already-assigned neighbors destroys exactly
 * the evidence needed to reject transition shades. */
function anchoredGraphic(spots:readonly TonalContextSpot[],masked:Uint8Array|Uint8ClampedArray,original:Uint8Array|Uint8ClampedArray,w:number,h:number,total:number):{clusters:Cluster[];complex:boolean;modeledMass:number;anchors:string[]}|undefined {
  const spotMass=spots.reduce((sum,s)=>sum+s.weight,0);
  if(spots.length<3||spotMass<total*(spots.some(s=>s.approximate)?.08:.65)||spots.length>24)return;
  const anchors:Cluster[]=spots.map(s=>({rgb:s.rgb,lab:screenRgbToLab(s.rgb),weight:s.weight,core:s.weight,maxAlpha:255,anchorWeight:s.weight,anchorCore:s.weight}));
  const sample=collect(masked,w,h);if(!sample.total)return {clusters:anchors,complex:false,modeledMass:spotMass,anchors:anchors.map(c=>rgbHex(c.rgb))};
  // Thin opaque graphic elements (a narrow outlined glyph or shaded metal
  // line) have too little 5-pixel interior for connected-component seeding.
  // Recover a repeated local mode from the same raw raster, using lots of
  // nearly constant 3-pixel neighborhoods rather than a global color count.
  const modeSupport=new Map<number,number>();
  const idAt=(i:number)=>sample.exact?masked[i]*65536+masked[i+1]*256+masked[i+2]:(masked[i]>>3)*1024+(masked[i+1]>>3)*32+(masked[i+2]>>3);
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=(y*w+x)*4;if(masked[i+3]<240)continue;
    let close=0;for(const j of [i-4,i+4,i-4*w,i+4*w])if(original[j+3]>=240&&Math.max(Math.abs(original[i]-original[j]),Math.abs(original[i+1]-original[j+1]),Math.abs(original[i+2]-original[j+2]))<=10)close++;
    if(close>=3){const id=idAt(i);modeSupport.set(id,(modeSupport.get(id)??0)+1);}
  }
  const saturation=(rgb:RGB)=>(Math.max(...rgb)-Math.min(...rgb))/Math.max(1,Math.max(...rgb));
  for(const bin of sample.bins.slice().sort((a,b)=>b.weight-a.weight)){
    if(bin.weight<Math.max(2,total*.0025)||anchors.length>=24)break;
    const nearestMode=Math.min(...anchors.map(c=>screenDeltaE2000(bin.lab,c.lab)));if(nearestMode<=7)continue;
    let mass=0,local=0;for(const b of sample.bins){if(Math.abs(b.lab[0]-bin.lab[0])>9||Math.abs(b.lab[1]-bin.lab[1])>9||Math.abs(b.lab[2]-bin.lab[2])>9||screenDeltaE2000(bin.lab,b.lab)>5)continue;mass+=b.weight;local+=modeSupport.get(b.id)??0;}
    const neutral=Math.hypot(bin.lab[1],bin.lab[2])<8,extreme=brightness(bin.rgb)<=24||Math.min(...bin.rgb)>=235;
    if(mass<total*.01||local<Math.max(12,mass*.22)&&!(extreme&&neutral&&bin.maxAlpha>=248&&bin.weight>=total*.025))continue;
    // Distinct muted hue (including silver-blue) is eligible even when
    // near the neutral axis. Do not generate intermediate gray/tonal
    // anchors simply from their brightness in a previously established ink.
    const sameFamily=anchors.some(c=>neutral?Math.hypot(c.lab[1],c.lab[2])<8:hueDistance(hue(c.rgb),hue(bin.rgb))<=20&&Math.abs(saturation(c.rgb)-saturation(bin.rgb))<=.19);
    if(!extreme&&sameFamily&&(neutral?local<mass*.65:local<mass*.45||nearestMode<9))continue;
    anchors.push({rgb:bin.rgb,lab:bin.lab,weight:0,core:0,maxAlpha:bin.maxAlpha,anchorWeight:mass,anchorCore:local});
  }
  const matched=new Map<number,number>();
  type Edge={bin:Bin;pairs:[number,number][];castPairs:[number,number][];covered:number;uncertainAlpha:boolean;targets:Float64Array};const pending=new Map<number,Edge>();
  const remaining:Bin[]=[];
  const anchorChroma=anchors.map(a=>Math.hypot(...chromaVector(a.rgb))),maxChroma=Math.max(...anchorChroma);
  for(const bin of sample.bins){
    const near=nearestCluster(bin,anchors),stable=bin.core>=2&&bin.core>=bin.weight*.65;
    if(near.index>=0&&(near.distance<=(stable?2.8:6)||!stable&&bin.weight<=anchors[near.index].anchorWeight*.15&&near.distance<=8)){
      anchors[near.index].weight+=bin.weight;anchors[near.index].core+=bin.core;matched.set(bin.id,near.index);continue;
    }
    const pairs:[number,number][]=[],castPairs:[number,number][]=[];
    const chroma=Math.hypot(...chromaVector(bin.rgb)),rare=bin.core===0&&bin.weight<=total*.0005&&bin.maxAlpha>=128;
    if(!stable)for(let a=0;a<anchors.length;a++)for(let b=a+1;b<anchors.length;b++){
      const distance=chordDistance(bin.rgb,anchors[a].rgb,anchors[b].rgb);
      const pairChroma=Math.max(anchorChroma[a],anchorChroma[b]);
      if(chroma<=pairChroma*1.15+8&&(distance<=26||jpegMixDistance(bin.rgb,anchors[a].rgb,anchors[b].rgb)<=12))pairs.push([a,b]);
      else if(rare&&chroma<=maxChroma*1.1+8&&distance<=80)castPairs.push([a,b]);
    }
    // Low-alpha quantization can differ markedly in straight RGB but be
    // negligible in premultiplied terms. Require a local anchor as well.
    if(!stable&&bin.maxAlpha<=64){
      const tolerance=Math.min(bin.maxAlpha<=8?255:35,1.15*255/bin.maxAlpha+2);
      const possible=anchors.map((a,i)=>({i,d:dist2(a.rgb,bin.rgb)})).filter(({i})=>bin.rgb.every((v,k)=>Math.abs(v-anchors[i].rgb[k])<=tolerance)&&(bin.maxAlpha>8||bin.weight<=anchors[i].anchorWeight*.15)).sort((a,b)=>a.d-b.d);
      if(possible.length){pending.set(bin.id,{bin,pairs:possible.map(({i})=>[i,i]),castPairs:[],covered:0,uncertainAlpha:true,targets:new Float64Array(anchors.length)});continue;}
    }
    if(pairs.length||castPairs.length)pending.set(bin.id,{bin,pairs,castPairs,covered:0,uncertainAlpha:false,targets:new Float64Array(anchors.length)});
    else remaining.push(bin);
  }
  if(pending.size){
    const idAt=(i:number)=>sample.exact?masked[i]*65536+masked[i+1]*256+masked[i+2]:(masked[i]>>3)*1024+(masked[i+1]>>3)*32+(masked[i+2]>>3);
    // Cache lookup for ordinary opaque neighbor RGBs, independent of the
    // masked residual bins. Nearby mixed pixels also provide weaker
    // evidence, not an unrestricted global RGB interpolation.
    const neighborCache=new Map<number,number>();
    const neighbor=(i:number)=>{
      if(original[i+3]<32)return -1;
      const rgb:RGB=[original[i],original[i+1],original[i+2]],key=rgb[0]*65536+rgb[1]*256+rgb[2];
      let owner=neighborCache.get(key);if(owner!==undefined)return owner;
      let best=20**2;owner=-1;for(let j=0;j<anchors.length;j++){const v=dist2(rgb,anchors[j].rgb);if(v<best){best=v;owner=j;}}
      if(neighborCache.size<65536)neighborCache.set(key,owner);return owner;
    };
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4;if(!masked[i+3])continue;
      const edge=pending.get(idAt(i));if(!edge)continue;
      let seen=0;const shadeSamples=new Set<number>();
      for(let dy=-4;dy<=4;dy++){
        for(let dx=-4;dx<=4;dx++){
          if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
          const j=((y+dy)*w+x+dx)*4,owner=neighbor(j);if(owner>=0)seen|=1<<owner;
          if(original[j+3]>64&&Math.abs(dx)<=2&&Math.abs(dy)<=2)shadeSamples.add((original[j]>>3)*1024+(original[j+1]>>3)*32+(original[j+2]>>3));
        }
      }
      let pair=edge.pairs.filter(([a,b])=>(seen&(1<<a))&&(seen&(1<<b))).sort(([a,b],[x,y])=>chordDistance(edge.bin.rgb,anchors[a].rgb,anchors[b].rgb)-chordDistance(edge.bin.rgb,anchors[x].rgb,anchors[y].rgb))[0];
      if(!pair&&!edge.uncertainAlpha&&shadeSamples.size>=4){
        // A shaded edge can be wide enough that the opposite pure end is
        // absent locally. Use a single compatible hue-to-neutral tone ramp
        // only with several distinct neighboring intermediate shades.
        for(const [a,b] of edge.pairs){
          const neutralA=Math.hypot(anchors[a].lab[1],anchors[a].lab[2])<=8,neutralB=Math.hypot(anchors[b].lab[1],anchors[b].lab[2])<=8;
          if(!neutralA&&!neutralB)continue;
          const col=neutralA?anchors[b]:anchors[a],binC=Math.hypot(edge.bin.lab[1],edge.bin.lab[2]);
          if(neutralA&&neutralB&&binC>12||!(neutralA&&neutralB)&&binC>12&&hueDistance(hue(col.rgb),hue(edge.bin.rgb))>24)continue;
          let supporting=0;for(const id of shadeSamples){const rgb:RGB=[(id>>10)*8+3,((id>>5)&31)*8+3,(id&31)*8+3];if(chordDistance(rgb,anchors[a].rgb,anchors[b].rgb)<=17)supporting++;}
          if(supporting>=4){pair=[a,b];break;}
        }
      }
      // The opposite-ray cast proof necessarily has both anchors in the
      // same already-computed 9x9 stencil. This exact necessary condition
      // avoids testing impossible candidate pairs and unnecessary tones.
      if(!pair&&edge.castPairs.length&&edge.castPairs.some(([a,b])=>(seen&(1<<a))&&(seen&(1<<b)))){
        // Colored ringing at a hard edge can lie outside the ordinary RGB
        // chord. Only accept this rare tail when its own raw pixels form a
        // varying, same-direction narrow fringe *between* actual anchors,
        // not an isolated colored mark or a deliberately flat third stripe.
        const axis=chromaVector(edge.bin.rgb),length=Math.hypot(...axis),tones=new Set<number>();let adjacent=false;
        if(length>=1)for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
          if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
          const j=((y+dy)*w+x+dx)*4;if(original[j+3]<128)continue;
          const rgb:RGB=[original[j],original[j+1],original[j+2]],v=chromaVector(rgb),mag=Math.hypot(...v),projection=(v[0]*axis[0]+v[1]*axis[1]+v[2]*axis[2])/length;
          if(projection<length*.25||Math.sqrt(Math.max(0,mag*mag-projection*projection))>Math.max(4,mag*.25)||dist2(rgb,edge.bin.rgb)<8**2)continue;
          tones.add((rgb[0]>>3)*1024+(rgb[1]>>3)*32+(rgb[2]>>3));adjacent ||= Math.abs(dx)<=1&&Math.abs(dy)<=1;
        }
        if(tones.size>=3&&adjacent){
          // Every cast pair uses the same opposing rays. Compute their
          // immutable membership masks once, then retain the first pair
          // in the original order that satisfies the exact witness.
          const rays:[number,number][]=[];
          for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
            let pos=0,neg=0;
            for(const step of [1,2,3,4]){
              const check=(sign:number)=>{const xx=x+sign*dx*step,yy=y+sign*dy*step;return xx>=0&&xx<w&&yy>=0&&yy<h?neighbor((yy*w+xx)*4):-1;};
              const a=check(1),b=check(-1);if(a>=0)pos|=1<<a;if(b>=0)neg|=1<<b;
            }
            rays.push([pos,neg]);
          }
          for(const [a,b] of edge.castPairs){if(!(seen&(1<<a))||!(seen&(1<<b)))continue;if(rays.some(([pos,neg])=>((pos&(1<<a))&&(neg&(1<<b)))||((pos&(1<<b))&&(neg&(1<<a))))){pair=[a,b];break;}}
        }
      }
      if(pair){const [a,b]=pair,target=dist2(anchors[a].rgb,edge.bin.rgb)<=dist2(anchors[b].rgb,edge.bin.rgb)?a:b;edge.covered+=masked[i+3]/255;edge.targets[target]+=masked[i+3]/255;}
    }
    const weakAlphaMass=[...pending.values()].filter(e=>e.uncertainAlpha&&e.bin.maxAlpha<=8&&e.covered>=e.bin.weight*.75).reduce((sum,e)=>sum+e.bin.weight,0);
    for(const edge of pending.values()){
      if(edge.covered>=edge.bin.weight*(edge.uncertainAlpha?.75:.85)&&!(edge.uncertainAlpha&&edge.bin.maxAlpha<=8&&weakAlphaMass>total*.002)){
        const winner=edge.targets.reduce((best,w,i)=>w>edge.targets[best]?i:best,0);const target=anchors[winner];target.weight+=edge.bin.weight;target.core+=edge.bin.core;
      }else remaining.push(edge.bin);
    }
  }
  // A bounded second model addresses real tonal shading, not just narrow
  // anti-aliased edges. The palette is already grounded in independently
  // supported source fills. Assign a residual shade to the nearest plausible
  // pigment axis only when its own raw neighborhood contains related varying
  // tones. A detached solid mark (even one pixel) lacks this evidence.
  const shadeOwner=new Map<number,{bin:Bin;owner:number;covered:number}>();
  const plausible=(rgb:RGB,lab:Lab,anchor:Cluster)=>{
    const c=Math.hypot(lab[1],lab[2]),ac=Math.hypot(anchor.lab[1],anchor.lab[2]);
    if(ac<=8)return c<=12&&brightness(anchor.rgb)<=24;
    if(c<=5||hueDistance(hue(rgb),hue(anchor.rgb))>24)return false;
    const v=chromaVector(rgb),a=chromaVector(anchor.rgb),length=Math.hypot(...a);if(!length)return false;
    const mag=Math.hypot(...v),projection=(v[0]*a[0]+v[1]*a[1]+v[2]*a[2])/length;
    return projection>=0&&projection<=length*1.15+8&&mag<=length*1.2+8&&Math.sqrt(Math.max(0,mag*mag-projection*projection))<=Math.max(8,mag*.36);
  };
  for(const bin of remaining){
    if(bin.core>=2&&bin.core>=bin.weight*.65)continue;
    let best=-1,distance=Infinity;for(let i=0;i<anchors.length;i++)if(plausible(bin.rgb,bin.lab,anchors[i])){const d=screenDeltaE2000(bin.lab,anchors[i].lab);if(d<distance){distance=d;best=i;}}
    if(best>=0)shadeOwner.set(bin.id,{bin,owner:best,covered:0});
  }
  if(shadeOwner.size){
    // Cache the plausibility mask for each original coarse RGB neighbor to
    // avoid repeated Lab conversion. This preserves the source context of
    // known anchors as well as neighboring modeled and unmodeled shades.
    const masks=new Map<number,number>();
    const maskAt=(i:number)=>{const key=(original[i]>>3)*1024+(original[i+1]>>3)*32+(original[i+2]>>3);let mask=masks.get(key);if(mask!==undefined)return mask;
      const rgb:RGB=[(key>>10)*8+3,((key>>5)&31)*8+3,(key&31)*8+3],lab=screenRgbToLab(rgb);mask=0;for(let j=0;j<anchors.length;j++)if(plausible(rgb,lab,anchors[j]))mask|=1<<j;
      masks.set(key,mask);return mask;
    };
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4;if(!masked[i+3])continue;const candidate=shadeOwner.get(idAt(i));if(!candidate)continue;
      let first=-1,second=-1,variation=false;let near=0;
      const key=(original[i]>>3)*1024+(original[i+1]>>3)*32+(original[i+2]>>3);
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
        const j=((y+dy)*w+x+dx)*4;if(original[j+3]<32||!(maskAt(j)&(1<<candidate.owner)))continue;
        const k=(original[j]>>3)*1024+(original[j+1]>>3)*32+(original[j+2]>>3);if(k===key)continue;
        near++;if(first<0)first=k;else if(k!==first)second=k;
        variation ||= Math.max(Math.abs(original[i]-original[j]),Math.abs(original[i+1]-original[j+1]),Math.abs(original[i+2]-original[j+2]))>=8;
      }
      if(second>=0&&near>=4&&variation)candidate.covered+=masked[i+3]/255;
    }
  }
  const ownerSupport=anchors.map(()=>({weight:0,covered:0}));for(const c of shadeOwner.values()){ownerSupport[c.owner].weight+=c.bin.weight;ownerSupport[c.owner].covered+=c.covered;}
  const unresolvedBins=remaining.filter(b=>{const c=shadeOwner.get(b.id);if(!c)return true;const support=ownerSupport[c.owner];
    // Broad, clearly supported tonal evidence can explain a diffuse shade
    // whose individual occurrences sometimes lie at transitions. A tiny
    // bin still needs its own positive local evidence; never a mere area cut.
    const needed=b.weight>=total*.001&&support.covered>=support.weight*.5?.30:.68;
    if(c.covered<b.weight*needed)return true;anchors[c.owner].weight+=b.weight;anchors[c.owner].core+=b.core;return false;
  });
  const modeledMass=anchors.reduce((sum,c)=>sum+c.weight,0);
  // Unexplained residual is still counted; its uncertainty warrants review
  // instead of throwing away proven anchors and returning raw histogram bins.
  // Preserve all unresolved accent colors; no equipment-based palette cap.
  const ids=new Set(unresolvedBins.map(b=>b.id)),rest=new Uint8ClampedArray(masked);
  for(let i=0;i<rest.length;i+=4){if(!ids.has(sample.exact?rest[i]*65536+rest[i+1]*256+rest[i+2]:(rest[i]>>3)*1024+(rest[i+1]>>3)*32+(rest[i+2]>>3)))rest[i+3]=0;}
  const unresolved=selectClusters(unresolvedBins,weightOf(unresolvedBins),rest,w,h,sample.exact);
  // If several residuals still look like mixed-edge colors but lack the
  // spatial evidence needed to merge, retain them as candidates and flag
  // the estimate for review, rather than confidently quote phantom inks.
  const ambiguousEdges=unresolved.clusters.filter(c=>{
    if(c.anchorCore>=c.anchorWeight*.25)return false;
    for(let a=0;a<anchors.length;a++)for(let b=a+1;b<anchors.length;b++)if(chordDistance(c.rgb,anchors[a].rgb,anchors[b].rgb)<=64||jpegMixDistance(c.rgb,anchors[a].rgb,anchors[b].rgb)<=18)return true;
    return false;
  });
  return {clusters:[...anchors.filter(c=>c.weight>0),...unresolved.clusters],complex:unresolved.complex||modeledMass<total*.95||ambiguousEdges.length>=2,modeledMass,anchors:anchors.filter(c=>c.weight>0).map(c=>rgbHex(c.rgb))};
}

/** Alpha-distressed art normally encodes the missing ink as COVERAGE, not
 * additional dark pigments. This guard only operates after independent spot
 * recovery and if compact source pigments dominate the actual raster and its
 * interior has substantial same-pigment alpha variation. It requires local
 * shade evidence for each residual bin; an isolated spot of the identical
 * RGB, including a one-pixel opaque accent, remains an independent candidate.
 * Never modify the artwork or select colors to match the equipment limit. */
function mergeDistressedShades(clusters:Cluster[],total:number,original:Uint8Array|Uint8ClampedArray,active:Uint8Array|Uint8ClampedArray,w:number,h:number,exactMode:boolean,independent:readonly string[]):number {
  if(clusters.length<2||clusters.length>20||w<12||h<12)return 0;
  const anchors=clusters.filter(c=>c.weight>=total*.04&&c.anchorWeight>=total*.001&&!['shadow','black'].includes(c.tonalRole??''));
  if(!anchors.length||anchors.length>12||anchors.reduce((n,c)=>n+c.weight,0)<total*.85)return 0;
  const candidates=clusters.filter(c=>!anchors.includes(c)&&c.sourceBins?.length&&c.core<c.weight*.25&&!independent.includes(rgbHex(c.rgb)));
  if(!candidates.length)return 0;
  // Avoid a second color pass for ordinary opaque artwork.
  let partial=0;for(let i=3;i<original.length;i+=4)if(original[i]<240)partial+=original[i]/255;
  if(partial<total*.15)return 0;
  const rgbAt=(i:number):RGB=>[original[i],original[i+1],original[i+2]];
  const keyAt=(i:number)=>exactMode?active[i]*65536+active[i+1]*256+active[i+2]:(active[i]>>3)*1024+(active[i+1]>>3)*32+(active[i+2]>>3);
  const nearestCache=new Map<number,{owner:number,distance:number}>();
  const closest=(i:number)=>{
    const k=(original[i]>>3)*1024+(original[i+1]>>3)*32+(original[i+2]>>3);
    const cached=nearestCache.get(k);if(cached)return cached;
    const lab=screenRgbToLab([(k>>10)*8+3,((k>>5)&31)*8+3,(k&31)*8+3]);let owner=0,distance=Infinity;
    for(let j=0;j<anchors.length;j++){const v=screenDeltaE2000(lab,anchors[j].lab);if(v<distance){owner=j;distance=v;}}
    const val={owner,distance};nearestCache.set(k,val);return val;
  };
  let compact=0,alphaTexture=0,highAlpha=0,highCompact=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=(y*w+x)*4,a=original[i+3]/255;if(a===0)continue;
    const near=closest(i);if(near.distance<=8)compact+=a;
    if(a>=.90){highAlpha+=a;if(near.distance<=8)highCompact+=a;}
    if(near.distance>6||a<.15||a>.94)continue;
    let related=0,vary=false;
    for(const j of [i-4,i+4,i-4*w,i+4*w])if(original[j+3]&&dist2(rgbAt(i),rgbAt(j))<=18**2){
      related++;vary ||= Math.abs(original[j+3]-original[i+3])>=20;
    }
    if(related>=3&&vary)alphaTexture+=a;
  }
  // More heavily alpha-corrupted art can fail the compact RGB model even
  // with reliable opaque pigments. A premultiplied-looking source color
  // C*t at coverage A satisfies A <= t <= 1 after alpha-aware resampling.
  // Verify a substantial population of such pixels against stronger local
  // pigment samples. Do not expand an ordinary mixed-hue photograph based
  // on a mathematical RGB ray alone.
  const black:RGB=[0,0,0];
  const projection=(c:RGB,color:RGB)=>{
    const norm=color[0]**2+color[1]**2+color[2]**2;
    return norm?(c[0]*color[0]+c[1]*color[1]+c[2]*color[2])/norm:NaN;
  };
  const rayCandidate=(c:RGB,a:number,k:number)=>{
    const anchor=anchors[k].rgb,t=projection(c,anchor);
    return Number.isFinite(t)&&t>=a/255-.10&&t<=.98&&chordDistance(c,black,anchor)<=Math.min(18,9+1.5*255/Math.max(a,1))?t:undefined;
  };
  let recoverRay=false;
  if(compact<total*.86||alphaTexture<total*.15){
    if(highAlpha<total*.12||highCompact<highAlpha*.94)return 0;
    let support=compact,correlated=0,structural=0;
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
      const i=(y*w+x)*4,a=original[i+3];if(!a||a>=230||closest(i).distance<=8)continue;
      const weight=a/255,c=rgbAt(i);
      let proven=false;
      for(let k=0;k<anchors.length&&!proven;k++){
        const t=rayCandidate(c,a,k);if(t===undefined)continue;
        let stronger=0,related=0;
        for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1],[-2,0],[2,0],[0,-2],[0,2]]){
          const j=((y+dy)*w+x+dx)*4,ja=original[j+3];if(!ja)continue;
          const rgb=rgbAt(j),proj=projection(rgb,anchors[k].rgb);if(chordDistance(rgb,black,anchors[k].rgb)>14)continue;
          if(ja>=a+20&&proj>=t+.05&&proj>=ja/255-.1)stronger++;
          // Multiple neighboring samples on the same ray with variation
          // of opacity explain texture, not an isolated semitransparent fill.
          if(Math.abs(ja-a)>=16&&(ja-a)*(proj-t)>0&&Math.abs(proj-t)>=.03)related++;
        }
        if(stronger>=1&&related>=2)proven=true;
      }
      if(proven){support+=weight;correlated+=weight;if(a>=32)structural+=weight;}
    }
    recoverRay=support>=total*.88&&correlated>=total*.08&&structural>=total*.05;
    if(!recoverRay)return 0;
  }
  type Proof={cluster:Cluster;total:number;proved:number;opaqueUnexplained:boolean;targets:Float64Array};
  const byBin=new Map<number,Proof>(),proofs:Proof[]=[];
  for(const cluster of candidates){
    const p:Proof={cluster,total:0,proved:0,opaqueUnexplained:false,targets:new Float64Array(anchors.length)};proofs.push(p);
    for(const b of cluster.sourceBins!)byBin.set(b.id,p);
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,a=active[i+3];if(!a)continue;const p=byBin.get(keyAt(i));if(!p)continue;
    const weight=a/255,c=rgbAt(i);p.total+=weight;
    const counts=new Uint8Array(anchors.length),rampCounts=new Uint8Array(anchors.length);
    const rayStronger=new Uint8Array(anchors.length),rayRelated=new Uint8Array(anchors.length);
    const shades=new Set<number>();let alphaRange=0,neighborAlpha=0,matching=0;
    const nearOwner=new Int8Array(9*9);nearOwner.fill(-1);
    for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
      if(!dx&&!dy||x+dx<0||y+dy<0||x+dx>=w||y+dy>=h)continue;
      const j=((y+dy)*w+x+dx)*4,ja=original[j+3];if(Math.abs(ja-a)>=30)alphaRange++;
      if(!ja)continue;
      const rgb=rgbAt(j);
      if(recoverRay&&a<230)for(let k=0;k<anchors.length;k++){
        const t=rayCandidate(c,a,k);if(t===undefined||chordDistance(rgb,black,anchors[k].rgb)>14)continue;
        const proj=projection(rgb,anchors[k].rgb);
        if(ja>=a+20&&proj>=t+.05&&proj>=ja/255-.1)rayStronger[k]++;
        if(Math.abs(ja-a)>=16&&(ja-a)*(proj-t)>0&&Math.abs(proj-t)>=.03)rayRelated[k]++;
      }
      if(ja>=Math.max(32,a-20)){
        const near=closest(j);if(near.distance<=6&&dist2(rgb,anchors[near.owner].rgb)<=20**2){counts[near.owner]++;nearOwner[(dy+4)*9+dx+4]=near.owner;}
        if(a<=14&&near.distance<=8)neighborAlpha++;
      }
      if(ja>=Math.max(16,a/3)){
        const near=closest(j);if(near.distance>2&&dist2(c,rgb)>4**2&&dist2(c,rgb)<48**2){
          shades.add((rgb[0]>>2)*4096+(rgb[1]>>2)*64+(rgb[2]>>2));
          for(let k=0;k<anchors.length;k++)if(chordDistance(rgb,black,anchors[k].rgb)<=12)rampCounts[k]++;
        }
      }
      if(ja>=128&&Math.abs(ja-a)<=16&&dist2(c,rgb)<=5**2)matching++;
    }
    let owner=-1,best=Infinity;
    // At vanishing alpha, byte quantization can turn a colored fringe into
    // black or an off-axis sRGB value. A real separate mark has no adjacent
    // supported ink and coverage transition. For other alpha levels require
    // a physically plausible shade or a mix with evidence of BOTH pigments.
    if(a<=14&&alphaRange>=6&&neighborAlpha>=2){
      for(let k=0;k<anchors.length;k++)if(counts[k]>0&&-counts[k]<best){owner=k;best=-counts[k];}
    }else if(shades.size>=2&&matching<15){
      const tolerance=Math.min(24,12+2*255/a);
      for(let k=0;k<anchors.length;k++){
        if(alphaRange<4||counts[k]<3||rampCounts[k]<2||brightness(c)>brightness(anchors[k].rgb)+10)continue;
        // An opaque black speck inside an ink region is still a potential
        // black ink unless it lies on a proven non-black ink transition.
        if(a>=240&&brightness(c)<=12&&brightness(anchors[k].rgb)>28)continue;
        const dist=chordDistance(c,black,anchors[k].rgb);
        if(dist<=tolerance&&dist<best){best=dist;owner=k;}
      }
      for(let k=0;k<anchors.length;k++)for(let l=k+1;l<anchors.length;l++){
        if(counts[k]<2||counts[l]<2)continue;
        const dist=chordDistance(c,anchors[k].rgb,anchors[l].rgb);
        if(dist>tolerance+6||dist>=best)continue;
        // A resampled narrow boundary often retains nearly constant alpha
        // locally. Require actual neighboring endpoint colors on opposed
        // rays before relaxing the per-pixel coverage-variation criterion.
        let opposed=false;
        for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
          let before=0,after=0;
          for(let n=1;n<=4;n++){
            const forward=nearOwner[(4+dy*n)*9+4+dx*n],backward=nearOwner[(4-dy*n)*9+4-dx*n];
            if(forward===k)after|=1;else if(forward===l)after|=2;
            if(backward===k)before|=1;else if(backward===l)before|=2;
          }
          if((before&1)&&(after&2)||(before&2)&&(after&1)){opposed=true;break;}
        }
        if(alphaRange<4&&!opposed)continue;
        best=dist;owner=counts[k]>=counts[l]?k:l;
      }
    }
    if(owner<0&&recoverRay&&a<230&&matching<15){
      let support=0;for(let k=0;k<anchors.length;k++)if(rayCandidate(c,a,k)!==undefined&&rayStronger[k]>=2&&rayRelated[k]>=4&&rayStronger[k]+rayRelated[k]>support){
        owner=k;support=rayStronger[k]+rayRelated[k];
      }
    }
    if(owner>=0){p.proved+=weight;p.targets[owner]+=weight;}
    else if(a>=240)p.opaqueUnexplained=true;
  }
  let merged=0;
  for(const p of proofs){
    const c=p.cluster;
    // Respect coverage of every sampled seed/residual bin (including
    // sub-1% accents); spare no independent opaque pixel without local
    // evidence even when a candidate's overall weight rounds to zero.
    if(p.total<c.weight*.95||p.proved<p.total*.88||p.opaqueUnexplained)continue;
    let target=0;for(let i=1;i<anchors.length;i++)if(p.targets[i]>p.targets[target])target=i;
    anchors[target].weight+=c.weight;anchors[target].core+=c.core;
    merged+=c.weight;clusters.splice(clusters.indexOf(c),1);
  }
  return merged;
}

function analyzeScreenRgbaImpl(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number,options:ScreenAnalysisOptions,adaptive=false):ScreenAnalysis {
  const manual=(reason:string,inks:ScreenInk[]=[]):ScreenAnalysis=>({status:'manual',inks,reason});
  const pixels=width*height;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||!Number.isSafeInteger(pixels)||pixels>MAX_SCREEN_ANALYSIS_PIXELS||!(rgba instanceof Uint8Array||rgba instanceof Uint8ClampedArray)||rgba.length!==pixels*4)
    return manual('Некорректный или слишком большой растр для анализа красок.');
  if(!options||typeof options.fabricHex!=='string'||!HEX.test(options.fabricHex)||!Number.isInteger(options.maxForms)||options.maxForms<1||options.maxForms>32||!['plastisol','water','discharge'].includes(options.technology))
    return manual('Проверьте параметры ткани, красок и лимита форм.');
  const {bins,total, exact:exactMode}=collect(rgba,width,height);
  if(!total)return {status:'empty',inks:[],reason:'Нет видимых пикселей.'};
  const fabric=options.fabricHex.toLowerCase(),white=fabric==='#ffffff';
  const rawRamp=white?whiteRamp(bins,total):undefined;
  const context=bins.length>=8?prepareTonalContext(rgba,width,height,adaptive,options.sourceOpaqueFrame):undefined;
  if(adaptive&&context&&!context.overflow){
    // Tolerant local modes of a single noisy ink can differ by a few RGB
    // units. Keep independently exact swatches separate; combine only
    // approximate noisy-mode estimates within a narrow perceptual radius.
    const combined:TonalContextSpot[]=[];
    for(const s of context.spots.slice().sort((a,b)=>Number(!!a.approximate)-Number(!!b.approximate)||b.weight-a.weight)){
      const prior=s.approximate&&!s.matte?combined.find(p=>!p.matte&&screenDeltaE2000(screenRgbToLab(p.rgb),screenRgbToLab(s.rgb))<=4.5):undefined;
      if(prior)prior.weight+=s.weight;else combined.push({...s});
    }
    context.spots=combined;

  }
  const graphic=adaptive&&context&&!context.overflow?anchoredGraphic(context.spots,context.rgba,rgba,width,height,total):undefined;
  const darkFabric=screenRgbToLab(rgbFromHex(fabric))[0]<50;
  let active:Uint8Array|Uint8ClampedArray=rgba,activeExact=exactMode;
  let retained:TonalContextSpot[]=[];
  let tonal:ReturnType<typeof tonalPlan>;
  let singleTintRamp=false,dischargeMatteWeight=0;
  if(context&&!context.overflow&&!graphic){
    const sample=collect(context.rgba,width,height);
    if(sample.total){
      tonal=tonalPlan(sample.bins,sample.total,context.rgba,width,height,sample.exact,darkFabric);
      if(tonal){
        active=context.rgba;activeExact=sample.exact;retained=context.spots;
        if(options.technology==='discharge'&&darkFabric){
          const estimate=dischargeRampPlan(sample.bins,sample.total,tonal,retained,rgbFromHex(fabric));
          if(estimate){tonal=estimate;dischargeMatteWeight=retained.filter(s=>s.matte).reduce((sum,s)=>sum+s.weight,0);retained=retained.filter(s=>!s.matte);}
        }
      }
    }
  }else if(!context&&(!rawRamp||rawRamp.remaining.length))tonal=tonalPlan(bins,total,rgba,width,height,exactMode,darkFabric);
  let clusters:Cluster[],complex:boolean;
  let evidence:ScreenAnalysis['evidence'];
  if(context?.overflow){
    clusters=context.spots.map(s=>({rgb:s.rgb,lab:screenRgbToLab(s.rgb),weight:s.weight,core:s.weight,maxAlpha:255,anchorWeight:s.weight,anchorCore:s.weight}));
    complex=true;evidence={modeledCoverage:0,independentSpots:context.spots.map(s=>rgbHex(s.rgb))};
  }else if(graphic){
    clusters=graphic.clusters;complex=graphic.complex;
    evidence={modeledCoverage:roundCoverage(graphic.modeledMass,total),independentSpots:graphic.anchors,...(context!.opaqueDarkMatte?{opaqueDarkMatte:true}:{})};retained=context!.spots;
  }else if(tonal){
    let rest:{clusters:Cluster[];complex:boolean}={clusters:[],complex:false};
    if(tonal.remaining.length){
      const ids=new Set(tonal.remaining.map(b=>b.id)),masked=new Uint8ClampedArray(active);
      for(let i=0;i<masked.length;i+=4){if(!ids.has(activeExact?masked[i]*65536+masked[i+1]*256+masked[i+2]:(masked[i]>>3)*1024+(masked[i+1]>>3)*32+(masked[i+2]>>3)))masked[i+3]=0;}
      rest=selectClusters(tonal.remaining,weightOf(tonal.remaining),masked,width,height,activeExact);
    }
    clusters=[...tonal.clusters,...rest.clusters];complex=tonal.uncertain||rest.complex;
    const independentlyRetained:string[]=[];
    const modeledMass=dischargeMatteWeight+tonal.clusters.reduce((sum,c)=>sum+c.weight,0)+retained.reduce((sum,s)=>sum+s.weight,0);
    for(const spot of retained){
      const rgb=spot.rgb,lab=screenRgbToLab(rgb);
      independentlyRetained.push(rgbHex(rgb));
      // A color identical to one already estimated can share the same ink.
      // Never merge distinct independent spots with each other merely to
      // satisfy the budget. A frame-connected matte is still counted as ink;
      // its original dark RGB can share the already planned black ink.
      // JPEG/resampling may leave unprotected near-black residuals a byte
      // or two from a positively identified frame matte. They are the same
      // preliminary black paint, not two extra forms; keep the matte ink and
      // total coverage. Never use this shortcut for distinct independent
      // non-matte components or generic nearby colors.
      const matteByteNeighbor=(c:Cluster)=>spot.matte&&!c.tonalRole&&Math.max(...c.rgb.map((v,k)=>Math.abs(v-rgb[k])))<=2&&
        !retained.some(s=>!s.matte&&rgbHex(s.rgb)===rgbHex(c.rgb));
      const reusable=clusters.find(c=>rgbHex(c.rgb)===rgbHex(rgb)||matteByteNeighbor(c)||c.tonalRole&&screenDeltaE2000(c.lab,lab)<=(spot.matte&&brightness(c.rgb)<=28?5:1.75));
      if(reusable){reusable.weight+=spot.weight;if(spot.matte){reusable.rgb=rgb;reusable.lab=lab;}}
      else clusters.push({rgb,lab,weight:spot.weight,core:spot.weight,maxAlpha:255,anchorWeight:spot.weight,anchorCore:spot.weight});
    }
    evidence={modeledCoverage:roundCoverage(modeledMass,total),independentSpots:independentlyRetained,...(retained.some(s=>s.matte)?{opaqueDarkMatte:true}:{})};
    if(evidence.modeledCoverage>100)evidence.modeledCoverage=100;
  }else if(rawRamp&&!context){
    // Even when a smooth ramp lacks the texture needed by tonalPlan, the
    // original continuous-axis evidence remains valid. Analyze only its
    // materially distinct residual colors, not dozens of on-axis shades.
    clusters=[rawRamp.cluster];complex=false;singleTintRamp=rawRamp.remaining.length===0;
    if(rawRamp.remaining.length){
      const ids=new Set(rawRamp.remaining.map(b=>b.id)),masked=new Uint8ClampedArray(rgba);
      for(let i=0;i<masked.length;i+=4){if(!ids.has(exactMode?masked[i]*65536+masked[i+1]*256+masked[i+2]:(masked[i]>>3)*1024+(masked[i+1]>>3)*32+(masked[i+2]>>3)))masked[i+3]=0;}
      const separate=selectClusters(rawRamp.remaining,weightOf(rawRamp.remaining),masked,width,height,exactMode);
      clusters.push(...separate.clusters);complex=separate.complex;
    }
  }
  else {
    ({clusters,complex}=selectClusters(bins,total,rgba,width,height,exactMode));
    if(context){
      // Preserve exact coherent swatch evidence across any fallback and
      // supplemental source sampling. A failed tonal hypothesis cannot
      // silently lose an independent spot through coarse RGB binning.
      const independentSpots=context.spots.map(s=>rgbHex(s.rgb));
      evidence={modeledCoverage:0,independentSpots};
      if(context.spots.some(s=>!clusters.some(c=>screenDeltaE2000(c.lab,screenRgbToLab(s.rgb))<=2)))complex=true;
    }
  }
  if(tonal||(!graphic&&!context?.overflow&&!rawRamp)){
    const merged=mergeDistressedShades(clusters,total,rgba,active,width,height,activeExact,evidence?.independentSpots??[]);
    if(merged&&evidence)evidence.modeledCoverage=Math.min(100,evidence.modeledCoverage+roundCoverage(merged,total));
  }
  const aboveCandidateBudget=clusters.length>MAX_DETECTED;
  if(aboveCandidateBudget){clusters=clusters.slice(0,MAX_DETECTED);complex=true;}
  // More independently coherent spots than the available physical forms
  // are not a sampling ambiguity and must never be rescued by a different
  // raster whose sampling accidentally loses them.
  const hasBase=!white&&options.technology==='plastisol';
  // Merge only the brightest independently detected neutral white. Do not
  // collapse multiple intentionally different near-white swatches.
  const sharedWhite=hasBase?clusters.filter(c=>!c.tonalRole&&isArtworkWhite(c.rgb))
    .sort((a,b)=>brightness(b.rgb)-brightness(a.rgb)||b.weight-a.weight)[0]:undefined;
  const sharedWhiteHex=sharedWhite?rgbHex(sharedWhite.rgb):undefined;
  const protectedWhite=sharedWhiteHex!==undefined&&evidence?.independentSpots.includes(sharedWhiteHex)?1:0;
  const independentOverLimit=!!context?.overflow||(evidence?.independentSpots.length??0)+(hasBase?1:0)-protectedWhite>options.maxForms;
  const issues:string[]=[];
  const reviewCodes:NonNullable<ScreenAnalysis['reviewCodes']>=[];
  const issue=(code:NonNullable<ScreenAnalysis['reviewCodes']>[number],text:string)=>{reviewCodes.push(code);issues.push(text);};
  const warnings:string[]=[];
  if(tonal)warnings.push('Растр: оттенки передаются полутонами. '+(tonal.lightHighlights?(white?'Светлые участки используют фон белой ткани. ':options.technology==='plastisol'?'Светлые участки могут использовать белую подложку. ':'Светлые участки зависят от краски и ткани. '):'')+'Число форм и краски уточнит технолог.');
  if(dischargeMatteWeight)warnings.push('Для вытравки связанный с краями фон предварительно принят за цвет ткани; светлые полутона выделены отдельной краской. Проверить на образце ткани.');
  if(evidence?.opaqueDarkMatte)warnings.push('Непрозрачный тёмный фон учтён как печатная краска. Возможность исключить фон уточнит технолог.');
  if(complex)issue('complex','Промежуточные оттенки требуют проверки цветоделения.');
  if(context?.overflow)issue('form-limit',`Выделено более ${MAX_DETECTED} самостоятельных плашечных оттенков; необходима ручная проверка.`);
  else if(independentOverLimit)issue('form-limit','Число самостоятельных плашечных оттенков превышает лимит форм.');
  if(clusters.length>1&&bins.length>8&&bins.every(b=>b.maxAlpha<=64))issue('alpha','Весь рисунок сильно полупрозрачный; число красок требует проверки цветоделения.');
  if(!clusters.length)return manual('Не удалось уверенно выделить видимую краску.');
  if(!screenTechnologyAllowed(options.technology,fabric))issue('technology',options.technology==='water'?'Водные краски доступны только на белых и светлых тканях; нужна проверка образца.':'Вытравка доступна только на тёмных тканях; нужна проверка образца.');
  else if(options.technology==='discharge')warnings.push('Результат вытравки зависит от красителя ткани; оттенки ориентировочные, нужен производственный образец.');
  const book=Array.isArray(options.book)&&options.book.length<=MAX_SCREEN_INK_BOOK?options.book:[];
  // Invalid, duplicated names are not accepted ambiguously. Missing book never invents Pantone codes.
  const names=new Set<string>();
  const samples:{name:string;hex:string;lab:Lab}[]=[];
  const nativeLab=book.some(sample=>validLabD50(sample?.labD50));
  let invalid=false;
  for(const sample of book){
    const name=typeof sample?.name==='string'?sample.name.trim():'';
    if(!name||name.length>120||sample.cmyk!==undefined||(sample.labD50!==undefined&&!validLabD50(sample.labD50))||typeof sample.hex!=='string'||!HEX.test(sample.hex)||names.has(name.toLowerCase())){invalid=true;continue;}
    names.add(name.toLowerCase());samples.push({name,hex:sample.hex.toLowerCase(),lab:sample.labD50??(nativeLab?screenRgbToLabD50(rgbFromHex(sample.hex)):screenRgbToLab(rgbFromHex(sample.hex)))});
  }
  if(!samples.length||invalid)issue('book',!samples.length?'Книга печатных красок не настроена.':'В книге красок есть недопустимые или повторяющиеся образцы.');
  const inks:ScreenInk[]=[];
  if(hasBase)inks.push({role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',
    name:sharedWhite?(tonal?.lightHighlights?'Белая подложка, белый цвет и светлые полутона':'Белая подложка и белый цвет'):tonal?.lightHighlights?'Белая подложка и светлые полутона':'Белая подложка',
    deltaE:null,matchPercent:null,coverage:100,...(sharedWhite?{whiteArtwork:{sourceHex:sharedWhiteHex!,coverage:roundCoverage(sharedWhite.weight,total)}}:{})});
  const used=new Set<string>();
  for(const c of clusters){
    if(c===sharedWhite)continue;
    const sourceHex=rgbHex(c.rgb), sourceLab=nativeLab?screenRgbToLabD50(c.rgb):c.lab;let nearest:typeof samples[number]|undefined,delta=Infinity;
    for(const sample of samples){
      const d=screenDeltaE2000(sourceLab,sample.lab);
      if(d<delta){delta=d;nearest=sample;}
    }
    if(nearest){
      if(delta>8&&!warnings.some(w=>w.startsWith('Для некоторых')))warnings.push('Для некоторых оттенков нет близкой краски в книге. Стоимость предварительная; подбор краски требует согласования.');
      if(used.has(nearest.name)&&!warnings.some(w=>w.startsWith('Разные исходные')))warnings.push('Разные исходные оттенки попали в один образец краски. Число форм рассчитано по исходным краскам; подбор требует согласования.');
      used.add(nearest.name);
    }
    const countedMatte=!!evidence?.opaqueDarkMatte&&retained.some(s=>s.matte&&rgbHex(s.rgb)===sourceHex);
    if(sourceHex===fabric&&!(white&&isArtworkWhite(c.rgb))&&!countedMatte&&!c.tonalRole&&!issues.includes('Часть рисунка совпадает с цветом ткани: нужно согласовать, печатать ли её.'))issue('fabric','Часть рисунка совпадает с цветом ткани: нужно согласовать, печатать ли её.');
    inks.push({role:'ink',sourceHex,hex:nearest?.hex??sourceHex,name:nearest?.name??'Подбор краски',deltaE:nearest?Math.round(delta*100)/100:null,matchPercent:nearest?screenMatchPercent(delta):null,coverage:roundCoverage(c.weight,total),...(c.tonalRole?{tonalRole:c.tonalRole}:{})});
  }
  // A recurrent gray plateau that survived the final neutral palette
  // is a positive source witness. When the *only* issue is the press limit
  // (not complex/continuous/photo/fabric/book), do not re-infer its count
  // at another scale just because a smaller machine was selected.
  const protectedGrayPlateau=tonal?.grayPlateauAnchors?.some(hex=>clusters.some(c=>c.tonalRole==='neutral'&&rgbHex(c.rgb)===hex))===true;
  if(inks.length>options.maxForms)issue('form-limit',`Предварительно выделено ${inks.length} ${complex?'или более ':''}кандидатов на формы, лимит оборудования — ${options.maxForms}. Число красок требует согласования.`);
  return issues.length?{...manual([...issues,...warnings].join(' '),inks),...(singleTintRamp?{singleTintRamp:true as const}:{}),...(tonal?{mode:'tonal' as const}:{}),...(evidence?{evidence}:{}),reviewCodes,resampleEligible:!independentOverLimit&&reviewCodes.length>0&&reviewCodes.every(c=>c==='complex'||c==='form-limit')&&!(protectedGrayPlateau&&!complex&&reviewCodes.every(c=>c==='form-limit'))}:{status:'ok',inks,...(singleTintRamp?{singleTintRamp:true as const}:{}),...(tonal?{mode:'tonal' as const}:{}),...(evidence?{evidence}:{}),...(warnings.length?{reason:warnings.join(' ')}:{})};
}

/** The established spot/tonal path remains the fast path for uncomplicated
 * artwork. A second graphic-aware inference is useful when that path has
 * many residual candidate shades, not because a chosen equipment limit was
 * reached. Keep exact independent source swatches and strong small accents
 * as explicit guards when accepting an alternative estimate. */
function inferScreenRgba(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number,options:ScreenAnalysisOptions):ScreenAnalysis {
  const base=analyzeScreenRgbaImpl(rgba,width,height,options);
  const inks=screenSourceInks(base.inks);
  const exact=base.evidence?.independentSpots??[];
  if(inks.length<(base.mode==='tonal'?4:5)||exact.length>=inks.length||!inks.some(i=>i.coverage>=8)||inks.length<8&&base.mode!=='tonal'&&inks.filter(i=>i.coverage<1).length<2)return base;
  const alternative=analyzeScreenRgbaImpl(rgba,width,height,options,true),next=screenSourceInks(alternative.inks);
  if(next.length===0||alternative.mode==='tonal'||(alternative.evidence?.modeledCoverage??0)<95)return base;
  const lab=(s:string)=>screenRgbToLab(rgbFromHex(s));
  const nextLabs=next.map(i=>lab(i.sourceHex));
  const oldLabs=inks.map(i=>lab(i.sourceHex));
  if(next.length>inks.length){
    const added=(alternative.evidence?.independentSpots??[]).filter(s=>!oldLabs.some(n=>screenDeltaE2000(n,lab(s))<=8)&&next.some(i=>i.coverage>=1&&screenDeltaE2000(lab(i.sourceHex),lab(s))<=3));
    if(!added.length||next.length-inks.length>added.length+1||next.length>(alternative.evidence?.independentSpots.length??0)+2||(alternative.evidence?.modeledCoverage??0)<98)return base;
  }
  if(exact.some(s=>!nextLabs.some(n=>screenDeltaE2000(n,lab(s))<=3)))return base;
  // New inference must never delete a strongly chromatic isolated source
  // color that is outside the pigment directions of the candidate palette.
  // Darker/whiter shades share a chroma axis; strongly more saturated tiny
  // accents are not generated from a weaker ink by tinting or darkening.
  for(const ink of inks){
    const rgb=rgbFromHex(ink.sourceHex),v=chromaVector(rgb),mag=Math.hypot(...v),color=lab(ink.sourceHex),chroma=Math.hypot(color[1],color[2]);
    if(chroma<24||nextLabs.some(n=>screenDeltaE2000(n,color)<=7))continue;
    const supported=next.some(candidate=>{
      const aRgb=rgbFromHex(candidate.sourceHex),axis=chromaVector(aRgb),length=Math.hypot(...axis);if(length<1)return false;
      const projection=(v[0]*axis[0]+v[1]*axis[1]+v[2]*axis[2])/length;
      return hueDistance(hue(rgb),hue(aRgb))<=22&&projection>=0&&mag<=length*1.2+8&&Math.sqrt(Math.max(0,mag*mag-projection*projection))<=Math.max(8,mag*.36);
    });
    if(!supported){
      const strongest=Math.max(...next.map(candidate=>Math.hypot(...chromaVector(rgbFromHex(candidate.sourceHex)))));
      let protectedPixel=false;
      for(let y=1;y<height-1&&!protectedPixel;y++)for(let x=1;x<width-1;x++){
        const i=(y*width+x)*4;if(rgba[i+3]<240||dist2([rgba[i],rgba[i+1],rgba[i+2]],rgb)>8**2)continue;
        if(mag>strongest*1.15+8){protectedPixel=true;break;}
        // A genuine unsupported tiny opaque patch has a flat center or is
        // detached inside homogeneous surroundings. A mixed shadow on the
        // boundary of two known colors has neither of these signatures.
        const neighbours=[i-4,i+4,i-4*width,i+4*width],first=neighbours[0];
        const allVisible=neighbours.every(j=>rgba[j+3]>=240);
        if(allVisible&&(neighbours.every(j=>dist2([rgba[j],rgba[j+1],rgba[j+2]],rgb)<=8**2)||neighbours.every(j=>dist2([rgba[j],rgba[j+1],rgba[j+2]],[rgba[first],rgba[first+1],rgba[first+2]])<=8**2))){protectedPixel=true;break;}
      }
      if(protectedPixel)return base;
    }
  }
  return alternative;
}

/** Verify inferred tonal/spot palettes against actual color variation. A
 * photographic warning is a suitability decision, never an inflated count. */
export function analyzeScreenRgba(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number,options:ScreenAnalysisOptions):ScreenAnalysis {
  const result=inferScreenRgba(rgba,width,height,options);
  if(result.status==='empty'||!result.inks.length||!screenPhotographicRisk(rgba,width,height,screenSourceInks(result.inks)))return result;
  return {...result,status:'manual',reviewCodes:[...new Set([...(result.reviewCodes??[]),'photo' as const])],
    reason:[SCREEN_PHOTOGRAPHIC_REASON,result.reason].filter(Boolean).join(' '),resampleEligible:false};
}
