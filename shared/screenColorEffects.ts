import {fluorescentWeight} from './fluorescentPreview';
import { screenDeltaE2000, screenRgbToLab,screenSourceInks, type ScreenAnalysis, type ScreenInk } from './screenAnalysis';

/** A selection is attached to the original ink, never to its nearest Pantone:
 * two independent source colors can legitimately have the same catalog match. */
export type ScreenEffectMode = 'modify' | 'replace' | 'overlay';
export type ScreenColorEffect = {
  effectId: string;
  mode: ScreenEffectMode;
  /** Missing = full visible artwork. An explicitly empty array selects nothing. */
  colors?: string[];
};
export type ScreenLayerPalette = { layerId: string; layerIndex: number; analysis: ScreenAnalysis };

const HEX = /^#[0-9a-f]{6}$/i;
const validKey = (value: unknown): value is string => typeof value === 'string' && HEX.test(value);
const modes = new Set<ScreenEffectMode>(['modify', 'replace', 'overlay']);
const keySort = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const rgbOf = (hex: string): [number, number, number] => [parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];
/** Default hue-preserving fluorescent recipe has no defined neon counterpart
 * for achromatic/near-black ink. An explicitly chosen neon variant is needed
 * to replace such a color; do not sell a no-op visualization. */
export function isFluorescentSourceColor(hex:string):boolean {
  return validKey(hex)&&fluorescentWeight(...rgbOf(hex))>0;
}

/** Canonicalize duplicates, case and scope order without manufacturing a
 * whole-print target from malformed/empty explicit color arrays. Each effect +
 * operation has one union of targets, and a full-print scope supersedes that
 * operation's smaller scopes. Different modes/variants remain distinct so
 * compatibility can validate any conflict. Validation of stored settings/limits
 * and effect IDs is the server's responsibility. */
export function normalizedColorEffects(choices: readonly ScreenColorEffect[] | undefined): ScreenColorEffect[] {
  const merged=new Map<string, ScreenColorEffect>();
  for (const raw of choices??[]) {
    if (!raw || typeof raw.effectId!=='string' || !raw.effectId || !modes.has(raw.mode)) continue;
    const k=JSON.stringify([raw.effectId,raw.mode]);
    const prior=merged.get(k);
    const colors=raw.colors===undefined?undefined:
      Array.isArray(raw.colors)?[...new Set(raw.colors.filter(validKey).map(c=>c.toLowerCase()))].sort(keySort):[];
    if (prior) {
      if (prior.colors===undefined || colors===undefined) delete prior.colors;
      else prior.colors=[...new Set([...prior.colors,...colors])].sort(keySort);
    } else merged.set(k,{effectId:raw.effectId,mode:raw.mode,...(colors!==undefined?{colors}:{})});
  }
  return [...merged.values()].sort((a,b)=>keySort(a.effectId,b.effectId)||keySort(a.mode,b.mode));
}

/** The underbase is a physical screen, not independently selectable visible
 * source artwork. A white top ink remains selectable. Coverage is rounded
 * elsewhere: a zero-rounded tiny opaque accent must not be discarded. */
function visibleInks(inks: readonly ScreenInk[]): ScreenInk[] {
  const seen=new Set<string>(),result:ScreenInk[]=[];
  for(const ink of screenSourceInks(inks)) {
    if(!validKey(ink.sourceHex))continue;
    const sourceHex=ink.sourceHex.toLowerCase();
    if(seen.has(sourceHex))continue;
    seen.add(sourceHex);
    result.push(sourceHex===ink.sourceHex?ink:{...ink,sourceHex});
  }
  return result;
}
export function screenInkColors(analysis: ScreenAnalysis | undefined): ScreenInk[] {
  return visibleInks(analysis?.inks??[]);
}

/** A resampled palette may move a representative by a tiny amount. Exact
 * source keys always win. Remap only a unique, near-identical, clearly closest
 * candidate; never collapse two saved targets onto one new ink. Missing targets
 * remain explicit so the UI/quote can ask for correction rather than silently
 * recolor unrelated regions. */
export function resolveScreenColorTargets(choice: ScreenColorEffect, inks: readonly ScreenInk[]): {colors: string[]; missing: string[]} {
  const keys=visibleInks(inks).map(i=>i.sourceHex);
  if(choice.colors===undefined)return {colors:keys,missing:[]};
  const requested=[...new Set(choice.colors.map(key=>validKey(key)?key.toLowerCase():key))].sort(keySort);
  const known=new Set(keys),claimed=new Set(requested.filter(k=>known.has(k)));
  const byCandidate=new Map<string,string[]>(),missing:string[]=[];
  const labs=keys.map(key=>({key,lab:screenRgbToLab(rgbOf(key))}));
  for(const original of requested) {
    if(known.has(original))continue;
    if(!validKey(original)){missing.push(original);continue;}
    const lab=screenRgbToLab(rgbOf(original));
    const ordered=labs.map(({key,lab:other})=>({key,d:screenDeltaE2000(lab,other)})).sort((a,b)=>a.d-b.d||keySort(a.key,b.key));
    const best=ordered[0],next=ordered[1];
    // Two close independent brand shades are possible; require separation
    // from the competing anchor rather than choosing an arbitrary tie.
    if(!best||best.d>2.5||(next&&next.d-best.d<.8)||claimed.has(best.key)) {
      missing.push(original);continue;
    }
    const group=byCandidate.get(best.key)??[];
    group.push(original);
    byCandidate.set(best.key,group);
  }
  for(const [key,originals] of byCandidate) {
    if(originals.length===1)claimed.add(key);
    else missing.push(...originals);
  }
  return {colors:[...claimed].sort(keySort),missing:missing.sort(keySort)};
}

type Rgb=readonly [number,number,number];
type Anchor={key:string;rgb:Rgb;lab:ReturnType<typeof screenRgbToLab>;role:ScreenInk['tonalRole'];hue:number;chroma:number;bright:number};
const brightness=(rgb:Rgb)=>Math.max(...rgb);
const hue=(rgb:Rgb):number=>{
  const [r,g,b]=rgb,max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
  if(!d)return 0;
  return ((max===r?(g-b)/d:max===g?(b-r)/d+2:(r-g)/d+4)*60+360)%360;
};
const hueDistance=(a:number,b:number)=>Math.min(Math.abs(a-b),360-Math.abs(a-b));
const packed=(r:number,g:number,b:number)=>(r<<16)|(g<<8)|b;
/** Symmetric, chroma-normalized Lab distance (CIE94-style). The exact
 * DeltaE00 metric is used for persisted-target remapping; masking is an
 * interactive region classifier and needs bounded, cheap per-pixel work.
 * Normalizing hue/chroma differences avoids the blue/purple failures of
 * raw RGB Euclidean nearest while requiring no trigonometric DeltaE00 loop. */
function perceptualDistance(lab:ReturnType<typeof screenRgbToLab>,chroma:number,anchor:Anchor):number {
  const dl=lab[0]-anchor.lab[0],da=lab[1]-anchor.lab[1],db=lab[2]-anchor.lab[2],dc=chroma-anchor.chroma;
  const mean=(chroma+anchor.chroma)*.5,sc=1+.045*mean,sh=1+.015*mean;
  return dl*dl+dc*dc/(sc*sc)+Math.max(0,da*da+db*db-dc*dc)/(sh*sh);
}
const byte=(n:number)=>Math.max(0,Math.min(255,Math.round(Number.isFinite(n)?n:0)));

type Classifier=(r:number,g:number,b:number)=>string|undefined;
type ColorResult={index:number;uncertain:boolean};
const MAX_EXACT_CACHE=8192;
// A few recently used palettes share immutable classifier/cache instances across
// preview mask, material/texture generation and repeated transforms. Memory is
// bounded; eviction affects performance, never classifications.
const classifiers=new Map<string,Classifier>();
const MAX_CLASSIFIERS=6;

/** The analyzer's tone plan returns actual source-color anchors and optional
 * tone roles, not production-ready halftone separations. Assign each raster
 * pixel to a detected color region. Use the same perceptual D65 Lab
 * space as the analyzer with a bounded chroma-normalized nearest metric,
 * preserving exact source anchors and using its tonal family
 * cut when a known main/shadow pair is present. Original alpha remains outside
 * the classifier so no pixels are invented or removed. This is a conservative
 * preview/assignment mask, not a RIP or physical halftone film. */
export function createScreenColorClassifier(inks: readonly ScreenInk[]): Classifier {
  const valid=visibleInks(inks).sort((a,b)=>keySort(a.sourceHex,b.sourceHex));
  if(!valid.length)return ()=>undefined;
  const signature=JSON.stringify(valid.map(ink=>[ink.sourceHex,ink.tonalRole??'']));
  const cached=classifiers.get(signature);
  if(cached){classifiers.delete(signature);classifiers.set(signature,cached);return cached;}
  const anchors:Anchor[]=valid.map(ink=>{
    const rgb=rgbOf(ink.sourceHex),lab=screenRgbToLab(rgb);
    return {key:ink.sourceHex,rgb,lab,role:ink.tonalRole,hue:hue(rgb),chroma:Math.hypot(lab[1],lab[2]),bright:brightness(rgb)};
  });
  const exact=new Map<number,number>();
  anchors.forEach(({rgb},index)=>exact.set(packed(...rgb),index));
  const ordinary=anchors.flatMap((a,i)=>!a.role?[i]:[]);
  const neutral=anchors.flatMap((a,i)=>a.role==='neutral'||a.role==='black'?[i]:[]);
  const main=anchors.flatMap((a,i)=>a.role==='main'?[i]:[]);
  const shadow=anchors.flatMap((a,i)=>a.role==='shadow'?[i]:[]);
  const families=main.map(i=>{
    const a=anchors[i];
    const linked=shadow.filter(j=>hueDistance(a.hue,anchors[j].hue)<=24&&anchors[j].bright<a.bright)
      .sort((j,k)=>hueDistance(a.hue,anchors[j].hue)-hueDistance(a.hue,anchors[k].hue)||anchors[k].bright-anchors[j].bright)[0];
    return {main:i,shadow:linked,cut:a.bright-Math.max(25,a.bright*.18)};
  });
  const black=neutral.find(i=>anchors[i].role==='black');
  const gray=neutral.filter(i=>i!==black);
  const closePairs=anchors.map(a=>anchors.map(b=>perceptualDistance(a.lab,a.chroma,b)<=10*10));
  // An opaque white source pixel is not necessarily a white ink: it can
  // be the zero-density end of a halftone ramp on white cloth/underbase.
  // Never suppress a real close-to-white detected top ink.
  const uncountedWhite=!anchors.some(a=>a.bright>=240&&a.chroma<8&&Math.min(...a.rgb)>=225);
  const isTonal=neutral.length>0||families.length>0;
  function classify(rgb:Rgb):ColorResult {
    const lab=screenRgbToLab(rgb),chroma=Math.hypot(lab[1],lab[2]);
    const distances=anchors.map(a=>perceptualDistance(lab,chroma,a));
    let index=0,d=distances[0],runner=Infinity,secondIndex=-1;
    for(let i=1;i<anchors.length;i++) {
      const current=distances[i];
      if(current<d){runner=d;secondIndex=index;d=current;index=i;}
      else if(current<runner){runner=current;secondIndex=i;}
    }
    // A close perceptual decision is refined at full RGB precision instead
    // of sharing a quantized-bin answer across neighboring brand shades.
    // Near a real ink anchor, losing a few RGB levels would swallow a
    // deliberately close swatch. Far mixtures can safely use the bounded
    // 5-bit source region classification: no representative ink actually
    // matches those transitional colors exactly, and refining noisy photos
    // pixel-by-pixel would block interaction.
    const uncertain=Math.sqrt(runner)-Math.sqrt(d)<3.5&&d<16*16&&
      (anchors.length<=8||secondIndex>=0&&closePairs[index][secondIndex]);
    if(!isTonal)return {index,uncertain};
    const br=brightness(rgb);
    // Tonal rules below compare familiar perceptual-distance magnitudes.
    for(let i=0;i<distances.length;i++)distances[i]=Math.sqrt(distances[i]);
    d=Math.sqrt(d);
    const plain=ordinary.reduce((best,i)=>best<0||distances[i]<distances[best]?i:best,-1);
    // Flat intentional swatches returned by the analyzer take precedence over
    // a tonal family, even if they happen to have that family's hue.
    if(plain>=0&&distances[plain]<=3&&distances[plain]<=d+1)
      return {index:plain,uncertain:true};
    if(chroma<8&&neutral.length){
      if(black!==undefined&&gray.length){
        index=br<=24?black:gray.reduce((best,i)=>distances[i]<distances[best]?i:best,gray[0]);
        return {index,uncertain:Math.abs(br-24)<9||chroma>3||plain>=0&&distances[plain]<9||gray.length>1&&uncertain};
      }
      index=neutral.reduce((best,i)=>distances[i]<distances[best]?i:best,neutral[0]);
      return {index,uncertain:uncertain||chroma>3||plain>=0&&distances[plain]<9};
    }
    if(chroma>=8&&families.length){
      const h=hue(rgb);
      const competing=families.map(f=>({...f,hd:hueDistance(h,anchors[f.main].hue)}))
        .filter(f=>f.hd<=18)
        .sort((a,b)=>a.hd-b.hd||distances[a.main]-distances[b.main]||a.main-b.main);
      const f=competing[0];
      if(f&&!(plain>=0&&distances[plain]<=6&&distances[plain]+2<distances[f.main])){
        index=f.shadow!==undefined&&br<=f.cut?f.shadow:f.main;
        return {index,uncertain:chroma<14||f.hd>11||f.shadow!==undefined&&Math.abs(br-f.cut)<9||
          competing.length>1&&competing[1].hd-f.hd<10||plain>=0&&distances[plain]<10};
      }
    }
    return {index,uncertain:uncertain||chroma<14&&isTonal};
  }
  // 15-bit bins store either a stable result or a marker to resolve an
  // ambiguous bin exactly. Full-RGB cache is bounded and deterministic;
  // palette anchors bypass the bin cache entirely (important for tiny marks).
  const bins=new Int16Array(32768);bins.fill(-2);
  const precise=new Map<number,number>();
  const classifyPixel:Classifier=(red,green,blue)=>{
    const r=byte(red),g=byte(green),b=byte(blue),id=packed(r,g,b);
    const e=exact.get(id);if(e!==undefined)return anchors[e].key;
    if(uncountedWhite&&r===255&&g===255&&b===255)return undefined;
    if(anchors.length===1)return anchors[0].key;
    const slot=(r>>3)*1024+(g>>3)*32+(b>>3);
    let winner=bins[slot];
    if(winner===-2){
      const result=classify([(r&248)+4,(g&248)+4,(b&248)+4]);
      winner=bins[slot]=result.uncertain?-1:result.index;
    }
    if(winner===-1){
      const old=precise.get(id);
      if(old!==undefined)winner=old;
      else {
        winner=classify([r,g,b]).index;
        if(precise.size<MAX_EXACT_CACHE)precise.set(id,winner);
      }
    }
    return anchors[winner]?.key;
  };
  if(classifiers.size>=MAX_CLASSIFIERS)classifiers.delete(classifiers.keys().next().value!);
  classifiers.set(signature,classifyPixel);
  return classifyPixel;
}

/** Approximate retained ink density for a recognized tint/halftone towards
 * uncounted white (white substrate or exposed underbase). Use source sRGB channel
 * geometry to estimate the contribution along the white→source-ink axis,
 * only when that model explains the observed pixel. Exact source swatches
 * and unrelated shades are kept at full local density. This avoids turning
 * white highlights of an identified one-color halftone into solid foil/puff.
 * Alpha/occlusion are separate: only a scoped effect's returned strength
 * should be multiplied, never the source artwork alpha itself. */
export function createScreenColorCoverage(inks:readonly ScreenInk[]):(r:number,g:number,b:number,key:string|undefined)=>number {
  const valid=visibleInks(inks);
  const hasWhite=valid.some(ink=>{
    const rgb=rgbOf(ink.sourceHex),lab=screenRgbToLab(rgb);
    return Math.max(...rgb)>=240&&Math.min(...rgb)>=225&&Math.hypot(lab[1],lab[2])<8;
  });
  const vectors=new Map(valid.map(ink=>{
    const rgb=rgbOf(ink.sourceHex),axis=rgb.map(n=>255-n) as [number,number,number],len=axis[0]**2+axis[1]**2+axis[2]**2;
    return [ink.sourceHex,{axis,len}] as const;
  }));
  return (r,g,b,key)=>{
    if(!key)return 0;
    if(hasWhite)return 1;
    const v=vectors.get(key);if(!v||v.len<55*55)return 1;
    const dr=255-r,dg=255-g,db=255-b;
    const proj=dr*v.axis[0]+dg*v.axis[1]+db*v.axis[2],t=proj/v.len;
    if(t>=1)return 1;
    if(t<=0)return 0;
    // The directional test protects real shaded or independent colors which
    // are not simply the selected anchor diluted by white. Intermediate
    // blends with other inks remain a coarse preview, not production films.
    const er=dr-t*v.axis[0],eg=dg-t*v.axis[1],eb=db-t*v.axis[2];
    if(er*er+eg*eg+eb*eb>Math.max(8*8,v.len*.0064))return 1;
    return t;
  };
}

/** One byte per pixel, in original raster coordinates. Whole-print scope
 * copies the source alpha exactly; color scope keeps the source alpha only
 * in matching regions (weighted by recognized white-tint density) and leaves
 * transparent pixels empty. No image mutation. */
export function screenColorMask(rgba: Uint8Array | Uint8ClampedArray, inks: readonly ScreenInk[], colors?: readonly string[]): Uint8Array {
  if(rgba.length%4!==0)throw new RangeError('Invalid RGBA buffer');
  const mask=new Uint8Array(rgba.length/4);
  if(colors===undefined){
    for(let i=0;i<mask.length;i++)mask[i]=rgba[4*i+3];
    return mask;
  }
  const selected=new Set(colors.filter(validKey).map(c=>c.toLowerCase()));
  if(!selected.size)return mask;
  const classifier=createScreenColorClassifier(inks),coverage=createScreenColorCoverage(inks);
  for(let i=0,j=0;i<mask.length;i++,j+=4){
    if(!rgba[j+3])continue;
    const r=rgba[j],g=rgba[j+1],b=rgba[j+2],key=classifier(r,g,b);
    if(key&&selected.has(key))mask[i]=Math.round(rgba[j+3]*coverage(r,g,b,key));
  }
  return mask;
}
