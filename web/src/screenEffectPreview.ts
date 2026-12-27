import * as THREE from 'three';
import type { Layer, Project } from '../../shared/types';
import { layerApplication } from '../../shared/printApplications';
import { getScreenEffectVisual, type ScreenEffectSetting, type ScreenEffectVisual } from '../../shared/screenSettings';
import { layerExtent } from '../../shared/prints';
import { enhanceFluorescentRaster, enhanceFluorescentPixel, fluorescentWeight } from '../../shared/fluorescentPreview';
import { createScreenColorClassifier, createScreenColorCoverage, resolveScreenColorTargets, isFluorescentSourceColor } from '../../shared/screenColorEffects';
import type { ScreenInk } from '../../shared/screenAnalysis';
import { puffHeightField, type PuffHeight } from './puffGeometry';

export type EffectCatalog = readonly Pick<ScreenEffectSetting,'id'|'visual'|'enabled'>[];
type EffectiveVisual=ScreenEffectVisual&{replaceTint?:boolean};
export type EffectRecipe = { surface: [number,number,number,number]; accent: [number,number,number,number]; tint?: {color:string; amount:number; fixed?:boolean; anchor?:string}; fluorescent?:number; fluorescentOnly?:boolean; reflectiveOnly?:boolean; regions?:{inks:readonly ScreenInk[]; recipes:Record<string,EffectRecipe>; fallback:EffectRecipe} };
const NOTHING: EffectRecipe = {surface:[0,0,0,0],accent:[0,0,0,0]};
const unit=(n:number)=>Math.min(1,Math.max(0,Number.isFinite(n)?n:0));
const q=(n:number)=>Math.round(unit(n)*255);

/** Phosphor emission is fixed turquoise, not the source RGB. Input is linear
 * RGB (CanvasTexture has SRGBColorSpace). Perceptual L* weights grayscale tones;
 * the chroma penalty makes saturated colors emit less than near-white areas. */
export const PHOSPHOR_HEX='#00c997';
export function phosphorEmissionWeight(rgb:readonly [number,number,number]):number {
  const color=rgb.map(unit),y=.2126*color[0]+.7152*color[1]+.0722*color[2];
  const light=unit(y>.008856?1.16*Math.cbrt(y)-.16:9.033*y);
  const high=Math.max(...color),chroma=high-Math.min(...color);
  return Math.pow(light,1.3)*(1-.42*unit(chroma/(high+.08)));
}

/** Approximate coverage of exposed retroreflective beads. The returned light
 * is white; dark and saturated source pigments suppress the return (linear RGB). */
export function reflectiveReturnWeight(rgb:readonly [number,number,number]):number {
  const color=rgb.map(unit),y=.2126*color[0]+.7152*color[1]+.0722*color[2];
  const light=unit(y>.008856?1.16*Math.cbrt(y)-.16:9.033*y);
  const peak=Math.max(...color),chroma=peak-Math.min(...color);
  return Math.pow(light,1.9)*(1-.55*unit(chroma/(peak+.08)));
}
const reflectiveLinearByte=Float32Array.from({length:256},(_,i)=>{const s=i/255;return s<=.04045?s/12.92:Math.pow((s+.055)/1.055,2.4);});
// 12-bit luminance LUT bounds CPU cost even for a large photographic mask.
const reflectiveLightWeight=Float32Array.from({length:4096},(_,i)=>{const y=i/4095;return Math.pow(unit(y>.008856?1.16*Math.cbrt(y)-.16:9.033*y),1.9);});
function reflectiveByteWeight(r:number,g:number,b:number){
  const lr=reflectiveLinearByte[r],lg=reflectiveLinearByte[g],lb=reflectiveLinearByte[b];
  const y=.2126*lr+.7152*lg+.0722*lb,peak=Math.max(lr,lg,lb),chroma=peak-Math.min(lr,lg,lb);
  return reflectiveLightWeight[Math.round(y*4095)]*(1-.55*unit(chroma/(peak+.08)));
}

/** Packed non-color data, intentionally independent of production colors or tariffs.
 * Surface = premultiplied roughness, metalness, print strength, foam; accent = relief,
 * emission, glitter, retroreflection. Zero everywhere outside the visible artwork. */
export function combinePrintEffects(visuals: readonly EffectiveVisual[]): EffectRecipe {
  const active=visuals.filter(v=>unit(v.intensity)>0);
  if(!active.length)return NOTHING;
  const strength=Math.max(...active.map(v=>unit(v.intensity)));
  const rough=Math.min(...active.map(v=>unit(v.roughness)));
  const max=(f:(v:ScreenEffectVisual)=>number)=>Math.max(0,...active.map(v=>unit(f(v))*unit(v.intensity)));
  const tint=active.filter(v=>v.kind!=='glow'&&v.kind!=='fluorescent'&&v.color&&/^#[a-f\d]{6}$/i.test(v.color)).sort((a,b)=>b.intensity-a.intensity)[0];
  return {
    surface:[q(rough*strength),q(max(v=>v.kind==='foil'?1:v.kind==='metallic'?.83:v.kind==='glitter'?.48:0)),q(strength),q(max(v=>v.kind==='puff'?v.relief:0))],
    accent:[q(max(v=>v.relief)),q(max(v=>v.kind==='glow'?1:0)),q(max(v=>v.kind==='glitter'?1:0)),q(max(v=>v.kind==='reflective'?1:0))],
    ...(tint?{tint:{color:tint.color!,amount:tint.replaceTint?1:unit(tint.intensity),...(tint.replaceTint?{fixed:true}:{})}}:{}),
    ...(active.every(v=>v.kind==='reflective')?{reflectiveOnly:true}:{}),
    ...(active.every(v=>v.kind==='fluorescent')?{fluorescentOnly:true}:{}),
    ...(max(v=>v.kind==='fluorescent'?1:0)>0?{fluorescent:max(v=>v.kind==='fluorescent'?1:0)}:{})
  };
}
/** Global summary establishes resource budgets; regional recipes determine actual pixels.
 * Only source-color classes (never Pantone display RGB) select a region. */
export function effectRecipeForLayer(layer:Layer,legacy:Pick<Project,'technique'|'screenPrinting'>,catalog:EffectCatalog,inks:readonly ScreenInk[]=[]):EffectRecipe {
  const application=layerApplication(legacy,layer);
  if(application.technique!=='screen')return NOTHING;
  const visual=(id:string)=>getScreenEffectVisual(catalog.find(e=>e.id===id)??{id});
  const base=new Map<string,EffectiveVisual>(application.effects.map(id=>[id,visual(id)]));
  const selected=new Map<string,Map<string,EffectiveVisual>>();
  const choices=application.colorEffects??[];
  // Validate persisted anchors together, otherwise distinct stale selectors
  // could each independently resolve to the same new color and silently
  // merge incompatible previews. Keep whole/legacy scopes while correcting.
  const explicit=[...new Set(choices.flatMap(choice=>choice.colors??[]))];
  const validTargets=!explicit.length||(!resolveScreenColorTargets({effectId:'scope',mode:'overlay',colors:explicit},inks).missing.length);
  for(const choice of choices){
    const effect=catalog.find(e=>e.id===choice.effectId);
    // Unavailable/unknown scoped effects or absent color analysis never bleed
    // onto an entire design. Old whole-print choices retain their behavior.
    if(!effect?.enabled)continue;
    const v:EffectiveVisual=visual(choice.effectId);
    if(choice.mode!=='replace')delete v.color; // modifiers and clear overlays preserve base pigment
    else if(v.color)v.replaceTint=true; // a material replacement does not blend the former pigment hue
    // Whole scoped preview is possible before analysis, but after a palette
    // arrives use the same actual ink regions and densities as the reference
    // mask (never turn exposed underbase/white substrate into a new coating).
    // Fluorescent materials additionally require an eligible chromatic key.
    const fluorescent=v.kind==='fluorescent';
    if(choice.colors===undefined&&!inks.length){base.set(choice.effectId,v);continue;}
    if(!inks.length||choice.colors!==undefined&&!validTargets)continue;
    const targets=resolveScreenColorTargets(choice,inks);
    const colors=fluorescent?targets.colors.filter(isFluorescentSourceColor):targets.colors;
    if(fluorescent&&choice.colors!==undefined&&colors.length!==targets.colors.length)continue;
    for(const key of colors){
      let region=selected.get(key);
      if(!region){region=new Map();selected.set(key,region);}
      region.set(choice.effectId,v);
    }
  }
  const fallback=combinePrintEffects([...base.values()]);
  if(!selected.size)return fallback;
  const recipes:Record<string,EffectRecipe>=Object.create(null);
  const summary=[...base.values()];
  for(const [color,visuals] of selected){
    const recipe=recipes[color]=combinePrintEffects([...new Map([...base,...visuals]).values()]);
    if(recipe.tint?.fixed&&inks.some(ink=>ink.sourceHex.toLowerCase()===color&&ink.tonalRole))recipe.tint.anchor=color;
    summary.push(...visuals.values());
  }
  return {...combinePrintEffects(summary),regions:{inks,recipes,fallback}};
}
/** Display only a cyan selection wash; preserve alpha and use original source
 * class before changing any preview RGB. Used in 2D and 3D without production edits. */
export function applyPreviewRaster(rgba:Uint8Array|Uint8ClampedArray,recipe:EffectRecipe=NOTHING,highlight?:{color:string;inks:readonly ScreenInk[]}):void {
  const inks=recipe.regions?.inks??highlight?.inks;
  const classify=inks?.length?createScreenColorClassifier(inks):undefined;
  const coverage=inks?.length?createScreenColorCoverage(inks):undefined;
  const target=highlight&&resolveScreenColorTargets({effectId:'highlight',mode:'overlay',colors:[highlight.color]},highlight.inks).colors[0];
  const separateHighlight=highlight&&inks!==highlight.inks?createScreenColorClassifier(highlight.inks):undefined;
  const highlightCoverage=highlight&&inks!==highlight.inks?createScreenColorCoverage(highlight.inks):coverage;
  const tints=new Map<string,[number,number,number]>();
  const rgbFor=(color:string)=>{let rgb=tints.get(color);if(!rgb){rgb=[1,3,5].map(n=>parseInt(color.slice(n,n+2),16)) as [number,number,number];tints.set(color,rgb);}return rgb;};
  function transform(i:number,p:EffectRecipe,r:number,g:number,b:number){
    if(p.fluorescent)enhanceFluorescentPixel(rgba,i,p.fluorescent);
    if(p.tint){
      const rgb=rgbFor(p.tint.color);
      // Fixed-color replacements remove the previous hue even when metalness
      // or specular strength are below one. Within a tonal family, retain a
      // bounded lightness modulation instead of flattening its texture.
      let shade=1;
      if(p.tint.anchor){
        const anchor=rgbFor(p.tint.anchor),l=.2126*r+.7152*g+.0722*b,ref=.2126*anchor[0]+.7152*anchor[1]+.0722*anchor[2];
        shade=Math.max(.35,Math.min(1.2,(l+18)/(ref+18)));
      }
      for(let j=0;j<3;j++)rgba[i+j]=Math.round(rgba[i+j]*(1-p.tint.amount)+rgb[j]*shade*p.tint.amount);
    }
  }
  for(let i=0;i+3<rgba.length;i+=4){
    if(!rgba[i+3])continue;
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
    const color=classify?.(r,g,b);
    const region=recipe.regions?.recipes[color??''];
    const amount=region?(coverage?.(r,g,b,color)??1):0;
    const fallback=recipe.regions?.fallback??recipe;
    if(region&&amount>0){
      transform(i,region,r,g,b);
      if(amount<1){
        const rr=rgba[i],gg=rgba[i+1],bb=rgba[i+2];
        rgba[i]=r;rgba[i+1]=g;rgba[i+2]=b;transform(i,fallback,r,g,b);
        rgba[i]=Math.round(rr*amount+rgba[i]*(1-amount));rgba[i+1]=Math.round(gg*amount+rgba[i+1]*(1-amount));rgba[i+2]=Math.round(bb*amount+rgba[i+2]*(1-amount));
      }
    }else transform(i,fallback,r,g,b);
    const highlightedColor=separateHighlight?separateHighlight(r,g,b):color;
    if(target&&target===highlightedColor){
      // Selection density follows the exact same regional mask as the
      // production estimate. It is not a reduction in source alpha.
      const h=.68*(highlightCoverage?.(r,g,b,highlightedColor)??1);
      rgba[i]=Math.round(rgba[i]*(1-h)+8*h);rgba[i+1]=Math.round(rgba[i+1]*(1-h)+205*h);rgba[i+2]=Math.round(rgba[i+2]*(1-h)+255*h);
    }
  }
}
export const hasPrintEffect=(recipe:EffectRecipe)=>recipe.surface[2]>0;

/** Source-over same alpha and layer order as the color painter. Ordinary prints erase
 * effect channels below them, while transparent holes preserve underlying effects. */
export function blendEffectMask(surface:Uint8Array,accent:Uint8Array,stride:number,mask:Uint8ClampedArray,w:number,h:number,x:number,y:number,layerRecipe:EffectRecipe,fluorescent?:Uint8Array) {
  const classify=layerRecipe.regions?createScreenColorClassifier(layerRecipe.regions.inks):undefined;
  const coverage=layerRecipe.regions?createScreenColorCoverage(layerRecipe.regions.inks):undefined;
  const fallback=layerRecipe.regions?.fallback??layerRecipe;
  for(let row=0; row<h; row++)for(let col=0; col<w; col++){
    const source=(row*w+col)*4,a=mask[source+3];if(!a)continue;
    const r=mask[source],g=mask[source+1],b=mask[source+2],color=classify?.(r,g,b);
    const region=layerRecipe.regions?.recipes[color??''];
    const amount=region?(coverage?.(r,g,b,color)??1):0;
    const recipe=region&&amount>0?region:fallback;
    const values=recipe.surface, extras=recipe.accent;
    const i=((row+y)*stride+col+x)*4;
    if(region&&amount>0&&amount<1){
      // Halftone density scales only the selected coating, NOT source alpha:
      // unprinted/ordinary opaque source still properly occludes lower layers.
      const pigment=extras[3]||fallback.accent[3]?reflectiveByteWeight(r,g,b):0;
      const fluor=recipe.fluorescent||fallback.fluorescent?fluorescentWeight(r,g,b):0;
      const sf=extras[3]?(recipe.reflectiveOnly?pigment:1):(recipe.fluorescentOnly?fluor:1);
      const bf=fallback.accent[3]?(fallback.reflectiveOnly?pigment:1):(fallback.fluorescentOnly?fluor:1);
      for(let j=0;j<4;j++){
        const af=extras[3]?(j===3?pigment:1):(recipe.fluorescentOnly?fluor:1);
        const baf=fallback.accent[3]?(j===3?pigment:1):(fallback.fluorescentOnly?fluor:1);
        const s=values[j]*sf*amount+fallback.surface[j]*bf*(1-amount);
        const e=extras[j]*af*amount+fallback.accent[j]*baf*(1-amount);
        surface[i+j]=Math.round((s*a+surface[i+j]*(255-a))/255);
        accent[i+j]=Math.round((e*a+accent[i+j]*(255-a))/255);
      }
      if(fluorescent){const value=q(fluor*((recipe.fluorescent??0)*amount+(fallback.fluorescent??0)*(1-amount))),n=i/4;
        fluorescent[n]=a===255?value:Math.round((value*a+fluorescent[n]*(255-a))/255);}
      continue;
    }
    const fluorPigment=recipe.fluorescent?fluorescentWeight(mask[source],mask[source+1],mask[source+2]):0;
    if(fluorescent){
      const value=q(fluorPigment*(recipe.fluorescent??0));
      const n=i/4;fluorescent[n]=a===255?value:Math.round((value*a+fluorescent[n]*(255-a))/255);
    }
    // Source mask is rendered from the untouched artwork, not the tinted or
    // fluorescent display raster. Reflectivity therefore follows original ink
    // brightness and alpha even when combining specialty finishes.
    if(extras[3]){
      const pigment=reflectiveByteWeight(mask[source],mask[source+1],mask[source+2]);
      const coating=recipe.reflectiveOnly?pigment:1;
      if(a===255){
        if(coating===1)surface.set(values,i);else for(let j=0;j<4;j++)surface[i+j]=Math.round(values[j]*coating);
        accent.set(extras,i);accent[i+3]=Math.round(extras[3]*pigment);
      }else for(let j=0;j<4;j++){
        surface[i+j]=Math.round((values[j]*coating*a+surface[i+j]*(255-a))/255);
        accent[i+j]=Math.round((extras[j]*(j===3?pigment:1)*a+accent[i+j]*(255-a))/255);
      }
    }else if(recipe.fluorescentOnly){
      // A standalone neon ink changes only chromatic marks. White, gray and
      // black retain their ordinary material, including normal/roughness.
      const coating=fluorPigment;
      if(a===255){
        if(coating===1){surface.set(values,i);accent.set(extras,i);}
        else for(let j=0;j<4;j++){surface[i+j]=Math.round(values[j]*coating);accent[i+j]=Math.round(extras[j]*coating);}
      }else for(let j=0;j<4;j++){
        surface[i+j]=Math.round((values[j]*coating*a+surface[i+j]*(255-a))/255);
        accent[i+j]=Math.round((extras[j]*coating*a+accent[i+j]*(255-a))/255);
      }
    }else if(a===255){surface.set(values,i);accent.set(extras,i);}
    else for(let j=0;j<4;j++){
      surface[i+j]=Math.round((values[j]*a+surface[i+j]*(255-a))/255);
      accent[i+j]=Math.round((extras[j]*a+accent[i+j]*(255-a))/255);
    }
  }
}

type PieceSize={width:number;height:number};
type Draw=(ctx:CanvasRenderingContext2D,layer:Layer)=>void;
function rasterBox(layer:Layer,piece:PieceSize,w:number,h:number) {
  // Legacy fonts can extend beyond the nominal box. Preserve their original draw path.
  if(layer.type==='text')return {x:0,y:0,w,h};
  const e=layerExtent(layer),sx=w/piece.width,sy=h/piece.height;
  const x=Math.max(0,Math.floor(e.x0*sx)-2), y=Math.max(0,Math.floor(e.y0*sy)-2);
  return {x,y,w:Math.max(0,Math.min(w,Math.ceil(e.x1*sx)+2)-x),h:Math.max(0,Math.min(h,Math.ceil(e.y1*sy)+2)-y)};
}

/** One reusable local canvas per Preview3D, never allocates one image per layer. */
export class EffectPainter {
  private scratch?:HTMLCanvasElement;
  private raster(layer:Layer,piece:PieceSize,w:number,h:number,draw:Draw,clip?:Path2D) {
    const box=rasterBox(layer,piece,w,h);
    if(!box.w||!box.h)return;
    const canvas=this.scratch??=document.createElement('canvas');
    if(canvas.width!==box.w)canvas.width=box.w;
    if(canvas.height!==box.h)canvas.height=box.h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,box.w,box.h);
    ctx.save();ctx.translate(-box.x,-box.y);ctx.scale(w/piece.width,h/piece.height);
    try{if(clip)ctx.clip(clip,'evenodd');draw(ctx,layer);}finally{ctx.restore();}
    return {box,canvas,ctx};
  }
  tint(ctx:CanvasRenderingContext2D,layer:Layer,piece:PieceSize,w:number,h:number,draw:Draw,tint:NonNullable<EffectRecipe['tint']>) {
    const item=this.raster(layer,piece,w,h,draw);
    if(!item)return;
    const {box,canvas,ctx:local}=item;
    local.save();local.globalCompositeOperation='source-atop';local.globalAlpha=tint.amount;
    local.fillStyle=tint.color;local.fillRect(0,0,box.w,box.h);local.restore();
    // Same exact alpha, not original+another translucent copy (which would inflate alpha).
    ctx.drawImage(canvas,box.x*piece.width/w,box.y*piece.height/h,box.w*piece.width/w,box.h*piece.height/h);
  }
  fluorescent(ctx:CanvasRenderingContext2D,layer:Layer,piece:PieceSize,w:number,h:number,draw:Draw,amount:number,tint?:EffectRecipe['tint']) {
    const item=this.raster(layer,piece,w,h,draw);
    if(!item)return;
    const {box,canvas,ctx:local}=item;
    const pixels=local.getImageData(0,0,box.w,box.h);
    enhanceFluorescentRaster(pixels.data,amount);
    local.putImageData(pixels,0,0);
    if(tint){local.save();local.globalCompositeOperation='source-atop';local.globalAlpha=tint.amount;
      local.fillStyle=tint.color;local.fillRect(0,0,box.w,box.h);local.restore();}
    ctx.drawImage(canvas,box.x*piece.width/w,box.y*piece.height/h,box.w*piece.width/w,box.h*piece.height/h);
  }
  visual(ctx:CanvasRenderingContext2D,layer:Layer,piece:PieceSize,w:number,h:number,draw:Draw,recipe:EffectRecipe=NOTHING,highlight?:{color:string;inks:readonly ScreenInk[]}) {
    const item=this.raster(layer,piece,w,h,draw);
    if(!item)return;
    const {box,canvas,ctx:local}=item;
    const pixels=local.getImageData(0,0,box.w,box.h);
    applyPreviewRaster(pixels.data,recipe,highlight);
    local.putImageData(pixels,0,0);
    ctx.drawImage(canvas,box.x*piece.width/w,box.y*piece.height/h,box.w*piece.width/w,box.h*piece.height/h);
  }
  mask(layer:Layer,piece:PieceSize,target:EffectMaps,draw:Draw,recipe:EffectRecipe,clip?:Path2D) {
    const item=this.raster(layer,piece,target.width,target.height,draw,clip);
    if(!item)return;
    const {box,ctx}=item;
    blendEffectMask(target.surface.image.data as Uint8Array,target.accent.image.data as Uint8Array,target.width,ctx.getImageData(0,0,box.w,box.h).data,box.w,box.h,box.x,box.y,recipe,target.fluorescent?.image.data as Uint8Array|undefined);
  }
  clear(){if(this.scratch)this.scratch.width=this.scratch.height=1;this.scratch=undefined;}
}

/** Bounded two-pass chamfer distance. Rounds a raised deposit inward (not an
 * expanding glow/filter). Fine details keep their original silhouettes and a
 * lower bump; broad areas get a softly rounded bevel. No source pixels change. */
export function roundReliefHeight(surface:Uint8Array,accent:Uint8Array,width:number,height:number,pixelsPerMm:number,dist:Uint16Array=new Uint16Array(width*height)) {
  const n=width*height,INF=0x3fff;
  for(let i=0;i<n;i++)dist[i]=accent[i*4]>1?INF:0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;let d=dist[i];if(!d)continue;
    if(x===0||y===0||x===width-1||y===height-1)d=Math.min(d,3);
    if(x)d=Math.min(d,dist[i-1]+3);
    if(y){d=Math.min(d,dist[i-width]+3);if(x)d=Math.min(d,dist[i-width-1]+4);if(x+1<width)d=Math.min(d,dist[i-width+1]+4);}
    dist[i]=d;
  }
  for(let y=height-1;y>=0;y--)for(let x=width-1;x>=0;x--){
    const i=y*width+x;let d=dist[i];if(!d)continue;
    if(x+1<width)d=Math.min(d,dist[i+1]+3);
    if(y+1<height){d=Math.min(d,dist[i+width]+3);if(x)d=Math.min(d,dist[i+width-1]+4);if(x+1<width)d=Math.min(d,dist[i+width+1]+4);}
    dist[i]=d;
    const a=i*4,foam=surface[a+3]/255;
    const radius=Math.max(1.0,pixelsPerMm*(foam>.03?4.5:3.0));
    const t=unit((d/3-.55)/radius);
    accent[a]=Math.round(accent[a]*t*t*(3-2*t));
  }
}

export class EffectMaps {
  readonly surface:THREE.DataTexture;
  readonly accent:THREE.DataTexture;
  /** Optional, one byte/pixel, only for zones with fluorescent ink. */
  fluorescent?:THREE.DataTexture;
  readonly width:number;
  readonly height:number;
  hasRelief=false;
  hasRetro=false;
  puffHeight?:PuffHeight;
  private reliefDistance?:Uint16Array;
  constructor(piece:PieceSize,limit:number,private readonly mip:boolean){
    const k=limit/Math.max(piece.width,piece.height);
    this.width=Math.max(16,Math.round(piece.width*k));this.height=Math.max(16,Math.round(piece.height*k));
    const make=()=>{
      const t=new THREE.DataTexture(new Uint8Array(this.width*this.height*4),this.width,this.height,THREE.RGBAFormat,THREE.UnsignedByteType);
      t.flipY=false;t.colorSpace=THREE.NoColorSpace;
      t.minFilter=mip?THREE.LinearMipmapLinearFilter:THREE.LinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=mip;
      t.needsUpdate=true;return t;
    };
    this.surface=make();this.accent=make();
  }
  draw(painter:EffectPainter,piece:PieceSize,layers:readonly {layer:Layer;recipe:EffectRecipe}[],draw:Draw,clip?:Path2D){
    (this.surface.image.data as Uint8Array).fill(0);(this.accent.image.data as Uint8Array).fill(0);
    const needsFluorescent=layers.some(x=>x.recipe.fluorescent!==undefined&&x.recipe.fluorescent>0);
    if(needsFluorescent){
      if(!this.fluorescent){
        const t=new THREE.DataTexture(new Uint8Array(this.width*this.height),this.width,this.height,THREE.RedFormat,THREE.UnsignedByteType);
        t.flipY=false;t.colorSpace=THREE.NoColorSpace;t.unpackAlignment=1;
        t.minFilter=this.mip?THREE.LinearMipmapLinearFilter:THREE.LinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=this.mip;
        this.fluorescent=t;
      }
      (this.fluorescent.image.data as Uint8Array).fill(0);
    }else if(this.fluorescent){this.fluorescent.dispose();this.fluorescent=undefined;}
    const first=layers.findIndex(x=>hasPrintEffect(x.recipe));
    this.hasRelief=layers.some(x=>x.recipe.accent[0]>0);this.hasRetro=layers.some(x=>x.recipe.accent[3]>0);
    if(first>=0)for(let i=first;i<layers.length;i++)painter.mask(layers[i].layer,piece,this,draw,layers[i].recipe,clip);
    // Completely dark/hidden/covered reflective art must not allocate an optical
    // bloom pass. Inspect the final source-weighted channel, not the recipe alone.
    if(this.hasRetro){const data=this.accent.image.data as Uint8Array;this.hasRetro=false;for(let i=3;i<data.length;i+=4)if(data[i]>0){this.hasRetro=true;break;}}
    this.puffHeight=this.mip&&layers.some(x=>x.recipe.surface[3]>0)?puffHeightField(this.surface.image.data as Uint8Array,this.width,this.height,Math.min(this.width/piece.width,this.height/piece.height)):undefined;
    if(this.hasRelief){
      this.reliefDistance??=new Uint16Array(this.width*this.height);
      roundReliefHeight(this.surface.image.data as Uint8Array,this.accent.image.data as Uint8Array,this.width,this.height,Math.min(this.width/piece.width,this.height/piece.height),this.reliefDistance);
    }
    this.surface.needsUpdate=this.accent.needsUpdate=true;if(this.fluorescent)this.fluorescent.needsUpdate=true;
  }
  dispose(){this.surface.dispose();this.accent.dispose();this.fluorescent?.dispose();this.fluorescent=undefined;}
}

/** Extend the already allocated physical material; no overlay mesh or renderer.
 * Textures sample the same vMapUv as the artwork. Cloth retains the original material
 * arithmetic wherever effect strength is zero. No effect means unmodified shader. */
const shaderPars=`
uniform sampler2D cmlEffectSurface;
uniform sampler2D cmlEffectAccent;
uniform sampler2D cmlEffectFluorescent;
uniform bool cmlEffectFluorescentActive;
uniform vec2 cmlEffectTexel;
uniform vec2 cmlEffectSize;
uniform bool cmlEffectActive;
uniform bool cmlEffectRelief;
uniform bool cmlEffectDark;
uniform float cmlEffectTorchInverseGain;
uniform bool cmlEffectBloomMask;
vec3 cmlNormalize(vec3 v,vec3 fallback){float len2=dot(v,v);return len2>1.e-12?v*inversesqrt(len2):fallback;}
float cmlRandom(vec2 p) { return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float cmlHeight(vec2 p) {
  vec2 d=cmlEffectTexel*2.65;
  return texture2D(cmlEffectAccent,p).r*.4 + .15*(texture2D(cmlEffectAccent,p+vec2(d.x,0.)).r + texture2D(cmlEffectAccent,p-vec2(d.x,0.)).r + texture2D(cmlEffectAccent,p+vec2(0.,d.y)).r + texture2D(cmlEffectAccent,p-vec2(0.,d.y)).r);
}
vec3 cmlReliefNormal(vec3 pos,vec3 n,float h,float faceDir) {
  vec3 dx=dFdx(pos),dy=dFdy(pos);
  vec3 r1=cross(dy,n),r2=cross(n,dx);
  float det=dot(dx,r1)*faceDir;
  vec2 slope=vec2(dFdx(h),dFdy(h));
  if(abs(det)<1e-8)return n;
  return cmlNormalize(abs(det)*n-sign(det)*(slope.x*r1+slope.y*r2),n);
}
`;
const sampleEffects=`
vec3 cmlSourceColor=diffuseColor.rgb;
vec4 cmlSurface=vec4(0.);
vec4 cmlAccent=vec4(0.);
vec3 cmlRetroRadiance=vec3(0.);
float cmlStrength=0.;
vec2 cmlCell=vec2(0.);
float cmlGlint=0.;
if(cmlEffectActive){
cmlSurface=texture2D(cmlEffectSurface,vMapUv);
cmlAccent=texture2D(cmlEffectAccent,vMapUv);
cmlStrength=cmlSurface.b;
// Accent.a already includes original-source pigmentation and alpha. The
// ordinary daylight deposit is slightly matte/silver-gray without tinting
// the artwork, and dark-only standalone pixels retain normal cloth sheen.
if(!cmlEffectDark&&cmlAccent.a>0.)diffuseColor.rgb*=1.-.17*cmlAccent.a;
cmlCell=floor(vMapUv*cmlEffectSize*1.35);
cmlGlint=cmlAccent.b*smoothstep(.72,.93,cmlRandom(cmlCell));
if(cmlStrength>0.){
roughnessFactor=clamp(roughnessFactor*(1.-cmlStrength)+cmlSurface.r,0.045,1.);
roughnessFactor=mix(roughnessFactor,.065,cmlGlint);
metalnessFactor=clamp(metalnessFactor*(1.-cmlStrength)+cmlSurface.g,0.,1.);
metalnessFactor=max(metalnessFactor,cmlGlint*.96);
}
}
`;
const normalEffects=`
// Coating smooths textile weave, while leaving large model folds intact.
if(cmlEffectActive){
if(cmlStrength>0.)normal=cmlNormalize(mix(normal,nonPerturbedNormal,cmlStrength*(.78+.22*cmlSurface.a)),normal);
if(cmlEffectRelief){
  vec2 mm=vMapUv*cmlEffectSize;
  // Band-limit fine, irregular pores at normal viewing distance. The actual
  // raised geometry supplies the thickness; micrograin should not look like
  // jagged pixels or a repeated woven textile pattern.
  float grainFade=1.-smoothstep(.45,1.4,max(fwidth(mm.x),fwidth(mm.y)));
  vec2 grain=vec2(mm.x*.83-mm.y*.55,mm.x*.55+mm.y*.83);
  float foam=grainFade*(.64*sin(grain.x*5.2+2.*sin(grain.y*3.7))*sin(grain.y*4.9+1.6*sin(grain.x*2.1))+.36*sin(grain.x*8.3+grain.y*6.1+sin(grain.y*4.1)));
  float softHeight=cmlHeight(vMapUv);
  float height=(cmlAccent.r*.86+softHeight*.14)*(.68+.42*cmlSurface.a)+cmlSurface.a*foam*.018;
  // Inner contact shadow reads as a curved edge even at overview resolution.
  float foamEdge=cmlSurface.a*(1.-saturate(cmlAccent.r/max(cmlSurface.a,.001)));
  if(cmlStrength>0.)diffuseColor.rgb*=1.-.35*foamEdge-(.14+.05*cmlSurface.a)*saturate((cmlAccent.r-softHeight)*4.)+cmlSurface.a*foam*.045;
  vec3 raised=cmlReliefNormal(-vViewPosition,normal,height,faceDirection);
  if(cmlStrength>0.)normal=cmlNormalize(mix(normal,raised,smoothstep(0.,.20,cmlStrength)),normal);
}
}
`;
const lightEffects=`
if(cmlEffectActive && cmlStrength>0.){
#ifdef USE_SPECULAR
float cmlPolish=cmlStrength*(.38+.62*(1.-roughnessFactor));
material.specularColor=mix(material.specularColor,vec3(.055),cmlPolish);
material.specularF90=mix(material.specularF90,1.,cmlPolish);
material.specularColorBlended=mix(material.specularColor,diffuseColor.rgb,metalnessFactor);
#endif
// Microspheres return incident light toward its source. No additive light
// without an actual studio/torch lamp, and no global material shader toggle.
// This models a white return (3M 8010 data sheet; pigment attenuates it).
if(cmlAccent.a>0.){
  vec3 cmlView=cmlNormalize(vViewPosition,normal);
  vec3 cmlReturn=vec3(0.);
  #if NUM_DIR_LIGHTS > 0
  for(int cmlLamp=0;cmlLamp<NUM_DIR_LIGHTS;cmlLamp++){
    vec3 dir=directionalLights[cmlLamp].direction;
    float aligned=pow(saturate(dot(cmlView,dir)),8.);
    float incident=saturate(dot(normal,dir));
    cmlReturn=max(cmlReturn,directionalLights[cmlLamp].color*aligned*(.12+.88*incident));
  }
  #endif
  #if NUM_SPOT_LIGHTS > 0
  for(int cmlSpot=0;cmlSpot<NUM_SPOT_LIGHTS;cmlSpot++){
    IncidentLight beam;
    getSpotLightInfo(spotLights[cmlSpot],-vViewPosition,beam);
    if(beam.visible){
      float aligned=pow(saturate(dot(cmlView,beam.direction)),18.);
      float incident=saturate(dot(normal,beam.direction));
      cmlReturn=max(cmlReturn,beam.color*cmlEffectTorchInverseGain*aligned*(.1+.9*incident));
    }
  }
  #endif
  // High-return light pixels are a hot core; retain dark/colored details.
  // In ordinary lighting the ink is still a visible silver-gray reflector.
  float hotCore=1.;
  #if NUM_SPOT_LIGHTS > 0
  hotCore+=.18*smoothstep(.55,.95,cmlAccent.a);
  #endif
  cmlRetroRadiance=cmlReturn*cmlAccent.a*(2.15*hotCore);
  totalEmissiveRadiance+=cmlRetroRadiance;
}
// Source color encodes phosphor coverage, not the emission hue. A white
// mark emits most, gray less, saturated colors are weighted by lightness and
// chroma, and black does not emit. The model uses the same fixed turquoise
// emission as the sample photo; in daylight original ink hue is preserved.
if(cmlAccent.g>0.){
  vec3 src=clamp(cmlSourceColor,0.,1.);
  float y=dot(src,vec3(.2126,.7152,.0722));
  float light=clamp(y>.008856?1.16*pow(y,1./3.)-.16:9.033*y,0.,1.);
  float peak=max(src.r,max(src.g,src.b));
  float chroma=peak-min(src.r,min(src.g,src.b));
  float weight=pow(light,1.3)*(1.-.42*clamp(chroma/(peak+.08),0.,1.));
  // #00c997 converted to linear RGB. Intensity remains the admin's recipe value.
  totalEmissiveRadiance+=vec3(0.,.584,.309)*weight*cmlAccent.g*(cmlEffectDark?1.85:.025);
}
// Daylight fluorescence is excited by incident studio light; it is not
// phosphorescence or a permanently self-luminous surface. The single-channel
// map limits it to chromatic source pixels in the relevant print.
if(cmlEffectFluorescentActive && !cmlEffectDark){
  float fluorescenceMask=texture2D(cmlEffectFluorescent,vMapUv).r;
  if(fluorescenceMask>0.){
    vec3 fluorIncident=ambientLightColor;
    #if NUM_DIR_LIGHTS > 0
    for(int fluorLamp=0;fluorLamp<NUM_DIR_LIGHTS;fluorLamp++){
      fluorIncident+=directionalLights[fluorLamp].color*saturate(dot(normal,directionalLights[fluorLamp].direction));
    }
    #endif
    #if NUM_HEMI_LIGHTS > 0
    for(int fluorHemi=0;fluorHemi<NUM_HEMI_LIGHTS;fluorHemi++){
      fluorIncident+=getHemisphereLightIrradiance(hemisphereLights[fluorHemi],normal);
    }
    #endif
    float excitation=clamp(dot(fluorIncident,vec3(.2126,.7152,.0722))*.48,0.,1.0);
    totalEmissiveRadiance+=cmlSourceColor*fluorescenceMask*excitation*.95;
  }
}
// Tiny stationary glitter flecks catch the light; no animated noise or extra frame loop.
float cmlAngle=saturate(dot(normal,cmlNormalize(vViewPosition,normal)));
float cmlSparkle=pow(saturate(1.-abs(cmlAngle-cmlRandom(cmlCell+vec2(7.,13.)))*5.),5.);
if(!cmlEffectDark)totalEmissiveRadiance+=vec3(.42)*cmlGlint*cmlSparkle;
}
// Optical mask: ONLY the actual returned reflective energy. No cloth color,
// ordinary white art, glow/fluorescence, or ambient/world pixels. A threshold
// rejects tiny ambient returns; hot whites seed a stronger optical spill.
// Return before the costly ordinary lighting BRDF for this low-resolution pass.
if(cmlEffectBloomMask){
  float energy=max(cmlRetroRadiance.r,max(cmlRetroRadiance.g,cmlRetroRadiance.b));
  float seed=smoothstep(.23,1.1,energy)*clamp(energy*.63,0.,1.);
  gl_FragColor=vec4(vec3(seed),1.);
  return;
}
`;

/** One controller per physical print-zone material for the lifetime of that
 * material. Three r187 caches programs per Material and keeps the last uniforms
 * dictionary when returning to an older variant. Removing/reinstalling a hook
 * (or toggling the native retroreflectivity define) can therefore leave a cached
 * shader pointing to stale/null samplers. All variants must share the same live
 * uniform objects. Disable via a uniform instead, dropping the maps immediately. */
export class EffectMaterial {
  private installed=false;
  private hasRetro=false;
  private readonly previousCompile:THREE.Material['onBeforeCompile'];
  private readonly previousKey:THREE.Material['customProgramCacheKey'];
  private readonly uniforms={cmlEffectSurface:{value:null as THREE.Texture|null},cmlEffectAccent:{value:null as THREE.Texture|null},cmlEffectFluorescent:{value:null as THREE.Texture|null},cmlEffectFluorescentActive:{value:false},cmlEffectTexel:{value:new THREE.Vector2()},cmlEffectSize:{value:new THREE.Vector2()},cmlEffectActive:{value:false},cmlEffectRelief:{value:false},cmlEffectDark:{value:false},cmlEffectTorchInverseGain:{value:1},cmlEffectBloomMask:{value:false}};
  constructor(private readonly mat:THREE.MeshPhysicalMaterial){
    this.previousCompile=mat.onBeforeCompile;this.previousKey=mat.customProgramCacheKey;
  }
  apply(maps:EffectMaps,piece:PieceSize){
    const u=this.uniforms;u.cmlEffectSurface.value=maps.surface;u.cmlEffectAccent.value=maps.accent;u.cmlEffectFluorescent.value=maps.fluorescent??null;u.cmlEffectFluorescentActive.value=!!maps.fluorescent;
    u.cmlEffectTexel.value.set(1/maps.width,1/maps.height);u.cmlEffectSize.value.set(piece.width,piece.height);u.cmlEffectRelief.value=maps.hasRelief;u.cmlEffectActive.value=true;this.hasRetro=maps.hasRetro;
    if(!this.installed){
      this.installed=true;
      const old=this.previousCompile,key=this.previousKey.call(this.mat);
      // Invalidate pre-effect program variants exactly once. Disposing a Three
      // material releases renderer cache entries, not the mesh or its textures.
      this.mat.dispose();
      this.mat.onBeforeCompile=(shader,renderer)=>{
        old.call(this.mat,shader,renderer);Object.assign(shader.uniforms,u);
        shader.fragmentShader=shader.fragmentShader
          .replace('#include <map_pars_fragment>','#include <map_pars_fragment>\n'+shaderPars)
          .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\n'+sampleEffects)
          .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+normalEffects)
          .replace('#include <lights_physical_fragment>','#include <lights_physical_fragment>\n'+lightEffects)
          .replace('#include <lights_fragment_begin>',THREE.ShaderChunk.lights_fragment_begin.replace(
            'getSpotLightInfo( spotLight, geometryPosition, directLight );',
            'getSpotLightInfo( spotLight, geometryPosition, directLight );\nif(cmlEffectActive && cmlEffectDark) directLight.color*=mix(1.,cmlEffectTorchInverseGain,smoothstep(.005,.09,cmlAccent.a));'
          ));
      };
      this.mat.customProgramCacheKey=()=>key+'|cml-effects-v6';this.mat.needsUpdate=true;
    }
  }
  setDark(dark:boolean,torchGain=1){this.uniforms.cmlEffectDark.value=dark;this.uniforms.cmlEffectTorchInverseGain.value=1/Math.max(1,torchGain);}
  get reflectiveBloomSource(){return this.hasRetro&&this.uniforms.cmlEffectActive.value;}
  setBloomMask(active:boolean){this.uniforms.cmlEffectBloomMask.value=active;}
  deactivate(){
    this.hasRetro=false;this.uniforms.cmlEffectBloomMask.value=false;
    this.uniforms.cmlEffectActive.value=false;this.uniforms.cmlEffectRelief.value=false;
    this.uniforms.cmlEffectSurface.value=this.uniforms.cmlEffectAccent.value=this.uniforms.cmlEffectFluorescent.value=null;this.uniforms.cmlEffectFluorescentActive.value=false;
  }
  dispose(){
    this.deactivate();
    if(!this.installed)return;
    this.installed=false;
    this.mat.onBeforeCompile=this.previousCompile;this.mat.customProgramCacheKey=this.previousKey;
    this.mat.dispose();this.mat.needsUpdate=true;
  }
}
