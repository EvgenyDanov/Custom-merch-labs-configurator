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
};
export type ScreenAnalysis = {status:'ok'|'manual'|'empty';inks:ScreenInk[];reason?:string};
export interface ScreenAnalysisOptions {
  fabricHex:string;maxForms:number;book:readonly ScreenInkSample[];technology:'plastisol'|'water'|'discharge';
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
type Cluster={rgb:RGB;lab:Lab;weight:number;core:number;maxAlpha:number;anchorWeight:number;anchorCore:number};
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
function whiteRamp(bins:Bin[],total:number):Cluster|undefined {
  if(bins.length<8)return;
  const white:RGB=[255,255,255];
  const substantial=bins.filter(b=>b.weight>=Math.min(2,total*.0003));
  if(substantial.length<8)return;
  const anchor=substantial.reduce((a,b)=>dist2(b.rgb,white)>dist2(a.rgb,white)?b:a);
  if(dist2(anchor.rgb,white)<55**2)return;
  let far=0,core=0,dominant=0;
  for(const bin of bins){
    if(chordDistance(bin.rgb,white,anchor.rgb)>6)far+=bin.weight;
    core+=bin.core;
    if(bin.weight>total*.1&&bin.core>bin.weight*.6)dominant++;
  }
  // Repeated flat swatches, independently chosen accents and multihue blends are not ramps.
  if(far>total*.0009||core>total*.48||dominant>=2)return;
  return {rgb:anchor.rgb,lab:anchor.lab,weight:total,core,maxAlpha:anchor.maxAlpha,anchorWeight:anchor.weight,anchorCore:anchor.core};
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
      if(best){best.weight+=bin.weight;best.core+=bin.core;return true;}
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
      if(best){best.weight+=bin.weight;best.core+=bin.core;return true;}
    }
    const near=nearestCluster(bin,clusters);
    // Two well-supported, very flat colors can be deliberate close brand shades.
    const prior=near.index>=0?clusters[near.index]:undefined;
    const stable=seed&&bin.core>bin.weight*.65&&bin.weight>=total*.005;
    const threshold=stable&&prior&&prior.anchorCore>prior.anchorWeight*.65&&prior.anchorWeight>=total*.005?1.0:seed&&bin.core>bin.weight*.65?2.8:5.0;
    if(near.index>=0&&near.distance<=threshold){clusters[near.index].weight+=bin.weight;clusters[near.index].core+=bin.core;return true;}
    return false;
  };
  // Preserve tiny coherent fills irrespective of percentage of the overall design.
  // Significant unstructured color becomes a seed only if it cannot be explained later as edge blending.
  for(const bin of sorted){
    const coherent=bin.core>=Math.min(2,total*.01)&&bin.core>=bin.weight*.28;
    if(!clusters.length||coherent){
      if(merge(bin,true))continue;
      if(clusters.length>=MAX_DETECTED){complex=true;residual.push(bin);continue;}
      clusters.push({rgb:bin.rgb,lab:bin.lab,weight:bin.weight,core:bin.core,maxAlpha:bin.maxAlpha,anchorWeight:bin.weight,anchorCore:bin.core});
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
    clusters.push({rgb:bin.rgb,lab:bin.lab,weight:bin.weight,core:bin.core,maxAlpha:bin.maxAlpha,anchorWeight:bin.weight,anchorCore:bin.core});
  }
  // A gradient crossing color families may have small bin counts but large overall residual weight.
  if(blended>total*.025||unknown>total*.002)complex=true;
  clusters.sort((a,b)=>b.weight-a.weight||rgbHex(a.rgb).localeCompare(rgbHex(b.rgb)));
  return {clusters,complex,residual:blended+unknown};
}

export function analyzeScreenRgba(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number,options:ScreenAnalysisOptions):ScreenAnalysis {
  const manual=(reason:string,inks:ScreenInk[]=[]):ScreenAnalysis=>({status:'manual',inks,reason});
  const pixels=width*height;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||!Number.isSafeInteger(pixels)||pixels>MAX_SCREEN_ANALYSIS_PIXELS||!(rgba instanceof Uint8Array||rgba instanceof Uint8ClampedArray)||rgba.length!==pixels*4)
    return manual('Некорректный или слишком большой растр для анализа красок.');
  if(!options||typeof options.fabricHex!=='string'||!HEX.test(options.fabricHex)||!Number.isInteger(options.maxForms)||options.maxForms<1||options.maxForms>32||!['plastisol','water','discharge'].includes(options.technology))
    return manual('Проверьте параметры ткани, красок и лимита форм.');
  const {bins,total, exact:exactMode}=collect(rgba,width,height);
  if(!total)return {status:'empty',inks:[],reason:'Нет видимых пикселей.'};
  const fabric=options.fabricHex.toLowerCase(),white=fabric==='#ffffff';
  const ramp=white?whiteRamp(bins,total):undefined;
  const {clusters,complex}=ramp?{clusters:[ramp],complex:false}:selectClusters(bins,total,rgba,width,height,exactMode);
  const issues:string[]=[];
  const warnings:string[]=[];
  if(complex)issues.push('Промежуточные оттенки требуют проверки цветоделения.');
  if(clusters.length>1&&bins.length>8&&bins.every(b=>b.maxAlpha<=64))issues.push('Весь рисунок сильно полупрозрачный; число красок требует проверки цветоделения.');
  if(!clusters.length)return manual('Не удалось уверенно выделить видимую краску.');
  if(options.technology!=='plastisol'&&!white)issues.push('Водные или вытравные краски на цветной ткани требуют проверки образца.');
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
  if(!samples.length||invalid)issues.push(!samples.length?'Книга печатных красок не настроена.':'В книге красок есть недопустимые или повторяющиеся образцы.');
  const inks:ScreenInk[]=[];
  if(!white&&options.technology==='plastisol')inks.push({role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',name:'Белая подложка',deltaE:null,matchPercent:null,coverage:100});
  const used=new Set<string>();
  for(const c of clusters){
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
    if(sourceHex===fabric&&!issues.includes('Часть рисунка совпадает с цветом ткани: нужно согласовать, печатать ли её.'))issues.push('Часть рисунка совпадает с цветом ткани: нужно согласовать, печатать ли её.');
    inks.push({role:'ink',sourceHex,hex:nearest?.hex??sourceHex,name:nearest?.name??'Подбор краски',deltaE:nearest?Math.round(delta*100)/100:null,matchPercent:nearest?screenMatchPercent(delta):null,coverage:roundCoverage(c.weight,total)});
  }
  if(inks.length>options.maxForms)issues.push(`Предварительно выделено ${inks.length} ${complex?'или более ':''}кандидатов на формы, лимит оборудования — ${options.maxForms}. Число красок требует согласования.`);
  return issues.length?manual([...issues,...warnings].join(' '),inks):{status:'ok',inks,...(warnings.length?{reason:warnings.join(' ')}:{})};
}
