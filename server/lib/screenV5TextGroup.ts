/** Offline-only literal color evidence for constructor-authored text layers.
 * Uses the identical real group painter for original and isolated authored
 * layers. No embedded rasters, no production routes or pricing authority. */
import {GlobalFonts} from '@napi-rs/canvas';
import type {DtfGroupPlan,Product,Project,Layer} from '../../shared/types';
import {BUILTIN_FONT_CATALOG,CUSTOM_FONT_ID,normalizeTypography,typographyFontFamily,type TypographyFontId} from '../../shared/textTypography';
import {renderScreenProxy,screenGroupCrop} from './export';
interface Plane {rgba:Uint8ClampedArray;width:number;height:number}
interface Visibility {positivePixels:number;purePairedPixels:number;contributionMass:number;maxContribution:number}
interface ReplayError {maxAlphaError:number;maxPremultipliedError:number;meanPremultipliedError:number}
export interface V5TextPaintWitness {sourceHex:string;layerIndices:number[];composed:Visibility;high?:Visibility;state:'visible'|'unresolved'}
export interface V5TextGroupOptions {maxSide?:number;maxDiagnosticColors?:number;maxRenderPixels?:number;retryHigher?:boolean}
export interface V5TextGroupDiagnostic {
 diagnosticOnly:true;canPrice:false;physicalInkCountCertified:false;
 reason:'accepted'|'unresolved-paints'|'invalid-options'|'invalid-plan'|'unsupported-layer'|'invalid-color'|'font-unavailable'|'diagnostic-work-budget'|'clip-or-crop'|'reconstruction-mismatch'|'render-error';
 completeVisibilityWitness:boolean;cropApplied?:boolean;proxyDimensions?:[number,number];highDimensions?:[number,number];
 paints:V5TextPaintWitness[];observedSourceColors:string[];unresolvedSourceColors:string[];composedReplay?:ReplayError;highReplay?:ReplayError;
}
const same=(a:Plane,b:Plane)=>a.width===b.width&&a.height===b.height&&a.rgba.length===b.rgba.length;
const toRgb=(hex:string)=>[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)] as const;
const validColor=(l:Layer)=>typeof l.color==='string'&&/^#[a-f0-9]{6}$/i.test(l.color);
const strong=(v:Visibility)=>v.purePairedPixels>0||v.maxContribution>127.5;
/** Shared literal-text validation; callers own group identity and cumulative
 * work bounds. Preserve the exact existing font registration requirement. */
export function literalTextLayerReason(l:Layer,custom:Map<TypographyFontId,string>,registerCustomFont?: (id:TypographyFontId)=>void): V5TextGroupDiagnostic['reason']|undefined {
 if(!l.visible||l.type!=='text'||typeof l.text!=='string'||!l.text.length||l.file)return 'unsupported-layer';
 if(!validColor(l))return 'invalid-color';
 if(![l.cx,l.cy,l.rotation,l.width,l.height].every(Number.isFinite)||l.width<=0||l.height<=0||Math.max(Math.abs(l.cx),Math.abs(l.cy),l.width,l.height)>1e6||Math.abs(l.rotation)>1e6)return 'invalid-plan';
 if(l.text.length>2000||l.text.split(/\r\n?|\n/).length>128)return 'diagnostic-work-budget';
 if(l.typography!==undefined){const t=normalizeTypography(l.typography);
  if(!t||t.font!==l.typography.font||t.weight!==l.typography.weight||t.italic!==l.typography.italic||t.align!==l.typography.align||t.lineHeight!==l.typography.lineHeight||t.letterSpacing!==l.typography.letterSpacing)return 'font-unavailable';
  if(CUSTOM_FONT_ID.test(t.font)){if(!registerCustomFont)return 'font-unavailable';custom.set(t.font,typographyFontFamily(t));}
  else if(!BUILTIN_FONT_CATALOG.some(c=>c.id===t.font&&c.faces.some(f=>f.weight===t.weight&&f.italic===t.italic)))return 'font-unavailable';
 }
}
export function literalTextFontRegistrar(custom:Map<TypographyFontId,string>,registerCustomFont?: (id:TypographyFontId)=>void){
 return (id:TypographyFontId)=>{try{registerCustomFont?.(id);if(!custom.has(id)||!GlobalFonts.has(custom.get(id)!))throw Error('font');}catch{throw Error('font-unavailable');}};
}
/** Native text rasterization can change alpha with fill colour (gamma/
 * subpixel filtering). Do not recolor the actual glyphs. Isolate each layer
 * WITH ITS ORIGINAL INK in the same group bounds, then replay ordered
 * source-over and attribute only surviving alpha to its declared paint. */
class Replay {
 private sums:Float32Array;
 private transmission:Float32Array;
 private coverage:Map<string,Float32Array>;
 private maxLiteralError=0;
 constructor(private original:Plane,colors:Iterable<string>){
  this.sums=new Float32Array(original.rgba.length);this.transmission=new Float32Array(original.width*original.height).fill(1);
  this.coverage=new Map([...colors].map(c=>[c,new Float32Array(this.transmission.length)]));
 }
 add(isolated:Plane,hex:string){
  if(!same(isolated,this.original))throw Error('dimensions');const rgb=toRgb(hex),weights=this.coverage.get(hex)!;
  for(let j=0,i=0;i<isolated.rgba.length;j++,i+=4){const a=isolated.rgba[i+3];if(!a)continue;
   // Literal colour must reproduce actual isolated glyph RGB, including
   // partial antialiased edge alpha; color emoji/fallback cannot pass.
   const literal=Math.max(Math.abs(isolated.rgba[i]-rgb[0]),Math.abs(isolated.rgba[i+1]-rgb[1]),Math.abs(isolated.rgba[i+2]-rgb[2]))*a/255;
   this.maxLiteralError=Math.max(this.maxLiteralError,literal);
   const contribution=a*this.transmission[j];this.transmission[j]*=1-a/255;weights[j]+=contribution;
   this.sums[i+3]+=contribution;this.sums[i]+=rgb[0]*contribution/255;this.sums[i+1]+=rgb[1]*contribution/255;this.sums[i+2]+=rgb[2]*contribution/255;
  }
 }
 finish():{error:ReplayError;witnesses:Map<string,Visibility>}{
  let ma=0,mp=this.maxLiteralError,sum=0,n=0;for(let i=0;i<this.sums.length;i+=4){const a=this.original.rgba[i+3];ma=Math.max(ma,Math.abs(a-this.sums[i+3]));if(a||this.sums[i+3]){const e=Math.max(Math.abs(this.original.rgba[i]*a/255-this.sums[i]),Math.abs(this.original.rgba[i+1]*a/255-this.sums[i+1]),Math.abs(this.original.rgba[i+2]*a/255-this.sums[i+2]));mp=Math.max(mp,e);sum+=e;n++;}}
  const witnesses=new Map<string,Visibility>();for(const [hex,coverage] of this.coverage){const rgb=toRgb(hex);let positivePixels=0,purePairedPixels=0,contributionMass=0,maxContribution=0;
   for(let j=0,i=0;j<coverage.length;j++,i+=4){const c=coverage[j];if(c>=1.5)positivePixels++;contributionMass+=c/255;maxContribution=Math.max(maxContribution,c);
    if(c>=254.5&&this.original.rgba[i+3]===255&&this.original.rgba[i]===rgb[0]&&this.original.rgba[i+1]===rgb[1]&&this.original.rgba[i+2]===rgb[2])purePairedPixels++;
   }
   witnesses.set(hex,{positivePixels,purePairedPixels,contributionMass,maxContribution});
  }
  return {error:{maxAlphaError:ma,maxPremultipliedError:mp,meanPremultipliedError:sum/Math.max(1,n)},witnesses};
 }
}
/** An unresolved authored paint is never silently removed; an ordinary upper
 * identical text layer may leave lower RGB visible only via AA fringe. */
export async function inspectScreenV5TextGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V5TextGroupOptions={},registerCustomFont?:(id:TypographyFontId)=>void):Promise<V5TextGroupDiagnostic>{
 const out:V5TextGroupDiagnostic={diagnosticOnly:true,canPrice:false,physicalInkCountCertified:false,reason:'invalid-options',completeVisibilityWitness:false,paints:[],observedSourceColors:[],unresolvedSourceColors:[]};
 if(!options||typeof options!=='object')return out;
 const side=options.maxSide??512,maxColors=options.maxDiagnosticColors??16,maxWork=options.maxRenderPixels??24_000_000,retry=options.retryHigher??true;
 if(!Number.isInteger(side)||side<64||side>1024||!Number.isInteger(maxColors)||maxColors<1||maxColors>32||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>64_000_000||typeof retry!=='boolean')return out;
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 if(product.id!==project.productId||product.version!==project.productVersion||plan.size!==project.size||!Array.isArray(plan.layerIndices)||!Array.isArray(plan.layerIds)||!plan.layerIndices.length||plan.layerIndices.length!==plan.layerIds.length||!plan.layerIndices.every((i,j)=>Number.isInteger(i)&&i>=0&&(j===0||i>plan.layerIndices[j-1]))){out.reason='invalid-plan';return out;}
 if(plan.layerIndices.length>32){out.reason='diagnostic-work-budget';return out;}
 const palette=new Map<string,number[]>(),custom=new Map<TypographyFontId,string>();let chars=0;
 for(let j=0;j<plan.layerIndices.length;j++){
  const i=plan.layerIndices[j],l=project.layers[i];
  if(!l||l.id!==plan.layerIds[j]||l.pieceId!==plan.pieceId){out.reason='unsupported-layer';return out;}
  const reason=literalTextLayerReason(l,custom,registerCustomFont);if(reason){out.reason=reason;return out;}
  if((chars+=l.text!.length)>8000){out.reason='diagnostic-work-budget';return out;}
  const c=l.color!.toLowerCase();palette.set(c,[...(palette.get(c)??[]),i]);
 }
 if(palette.size>maxColors){out.reason='diagnostic-work-budget';return out;}
 try{out.cropApplied=!!screenGroupCrop(product,project,plan);}catch{out.reason='clip-or-crop';return out;}
 // Check requested custom family after the exact production callback. The
 // catalog owns file SHA/face validation; a callback that fails registration
 // cannot authorize accidental fallback in this route.
 const register=literalTextFontRegistrar(custom,registerCustomFont);
 const render=(p:Project,s:number,g:DtfGroupPlan=plan)=>renderScreenProxy(product,p,g,uploadsDir,custom.size?register:undefined,s,{imageSmoothingEnabled:true});
 let work=0;
 const pass=async(s:number)=>{
  const original=await render(project,s),area=original.width*original.height;work+=area*(1+plan.layerIndices.length);if(work>maxWork)throw Error('work-budget');
  const replay=new Replay(original,palette.keys());
  // Render in reverse layer order so transmittance measures every later
  // shape's occlusion. Preserve original physical group bounds throughout.
  for(let j=plan.layerIndices.length-1;j>=0;j--){const i=plan.layerIndices[j],layer=project.layers[i],single={...plan,layerIndices:[i],layerIds:[layer.id]};
   replay.add(await render(project,s,single),layer.color!.toLowerCase());
  }
  return {dimensions:[original.width,original.height] as [number,number],...replay.finish()};
 };
 const replayOk=(e:ReplayError)=>e.maxAlphaError<=3+palette.size&&e.maxPremultipliedError<=5+palette.size&&e.meanPremultipliedError<=1.5;
 try{
  const low=await pass(side);out.proxyDimensions=low.dimensions;out.composedReplay=low.error;
  if(!replayOk(low.error)){out.reason='reconstruction-mismatch';return out;}
  let high:Awaited<ReturnType<typeof pass>>|undefined;
  // Re-render all isolated layers at the higher true vector/text resolution if some
  // actual authored paint lacks a strong witness. A missing proxy color
  // cannot be promoted merely via interpolation of the small raster.
  if(retry&&side<1024&&[...low.witnesses.values()].some(v=>!strong(v))){
   high=await pass(1024);out.highDimensions=high.dimensions;out.highReplay=high.error;
   if(!replayOk(high.error)){out.reason='reconstruction-mismatch';return out;}
  }
  for(const [hex,layerIndices] of palette){const v=low.witnesses.get(hex)!,h=high?.witnesses.get(hex);const visible=strong(v)||!!(h&&strong(h)&&v.positivePixels>0);
   out.paints.push({sourceHex:hex,layerIndices:[...layerIndices],composed:v,...(h?{high:h}:{}),state:visible?'visible':'unresolved'});
  }
  out.observedSourceColors=out.paints.filter(p=>p.state==='visible').map(p=>p.sourceHex);out.unresolvedSourceColors=out.paints.filter(p=>p.state==='unresolved').map(p=>p.sourceHex);
  out.completeVisibilityWitness=out.observedSourceColors.length>0&&out.unresolvedSourceColors.length===0;out.reason=out.completeVisibilityWitness?'accepted':'unresolved-paints';return out;
 }catch(e){out.reason=e instanceof Error&&e.message==='work-budget'?'diagnostic-work-budget':e instanceof Error&&e.message==='font-unavailable'?'font-unavailable':'render-error';return out;}
}
