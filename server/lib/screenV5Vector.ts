/** Offline-only literal SVG paint evidence on the actual configured composition.
 * Not a production route or a calibration/physical separation model. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
import type {DtfGroupPlan,Product,Project} from '../../shared/types';
import {renderScreenProxy,screenGroupCrop,screenGroupIsUnclippedForProof,uploadPath} from './export';
import {layerExtent} from '../../shared/prints';
import type {TypographyFontId} from '../../shared/textTypography';
import {literalTextLayerReason,literalTextFontRegistrar} from './screenV5TextGroup';
import {inspectV5DisjointRectInventory,inspectV5VectorDocument,type V5AuthoredPaint,type V5VectorDocument} from './screenV5VectorDocument';
import {normalizedScreenVectorCropEnvelope,normalizedScreenStaticVectorCropEnvelope,screenWrapperAlphaBounds} from './screenEmbeddedPng';
const FILE=/^[a-f0-9-]{36}\.svg$/,MAX_BYTES=2*1024*1024,MAX_PIXELS=2_097_152;
const digest=(v:Uint8Array)=>createHash('sha256').update(v).digest('hex');
interface Source {filePath:string;bytes:Buffer;hash:string}
function readSource(dir:string,file:string):Source {
 if(!FILE.test(file))throw Error('name');const filePath=uploadPath(dir,file);if(!filePath)throw Error('name');
 const real=path.join(fs.realpathSync(dir),file);if(path.resolve(fs.realpathSync(filePath))!==real||fs.lstatSync(filePath).isSymbolicLink())throw Error('path');
 const fd=fs.openSync(real,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const a=fs.fstatSync(fd);if(!a.isFile()||a.size<1||a.size>MAX_BYTES)throw Error('budget');const bytes=Buffer.alloc(a.size);let done=0;while(done<bytes.length){const got=fs.readSync(fd,bytes,done,bytes.length-done,done);if(!got)throw Error('short-read');done+=got;}const b=fs.fstatSync(fd),end=fs.lstatSync(real);if(a.size!==b.size||a.mtimeMs!==b.mtimeMs||a.ctimeMs!==b.ctimeMs||end.dev!==b.dev||end.ino!==b.ino||!end.isFile())throw Error('changed');return {filePath,bytes,hash:digest(bytes)};}finally{fs.closeSync(fd);}
}
interface Plane {rgba:Uint8ClampedArray;width:number;height:number}
interface ReplayError {maxAlphaError:number;maxPremultipliedError:number;meanPremultipliedError:number}
interface Visibility {positivePixels:number;purePairedPixels:number;contributionMass:number;maxContribution:number}
export interface V5VectorPaintWitness extends V5AuthoredPaint {native:Visibility;composed:Visibility;state:'visible'|'covered'|'unresolved'}
export interface V5VectorDiagnostic {
 diagnosticOnly:true;canPrice:false;physicalInkCountCertified:false;
 reason:'accepted'|'unresolved-paints'|'invalid-options'|'multi-layer'|'unsupported-layer'|'clip-or-crop'|'invalid-source'|'unsupported-vector'|'dimension-mismatch'|'diagnostic-work-budget'|'renderer-disagreement'|'reconstruction-mismatch'|'source-changed'|'render-error';
 sourceHash?:string;detail?:string;fractionalPaintOpacity?:true;opaqueTwoStopGradient?:true;gradientSyntaxPresent?:true;canonicalHighParity?:true;localLeafUse?:true;nativeDimensions?:[number,number];proxyDimensions?:[number,number];cropApplied?:boolean;completeVisibilityWitness:boolean;
 paints:V5VectorPaintWitness[];observedSourceColors:string[];unresolvedSourceColors:string[];provenCoveredSourceColors:string[];
 nativeReplay?:ReplayError;composedReplay?:ReplayError;
}
export interface V5VectorGroupOptions {maxSide?:number;maxDiagnosticColors?:number;maxRenderPixels?:number;fractionalPaintOpacity?:boolean;singleInkGradient?:boolean;opaqueTwoStopGradient?:boolean;localLeafUse?:boolean;exactStaticSourceColors?:readonly string[]}
function pixels(i:Image):Plane {const c=createCanvas(i.width,i.height),ctx=c.getContext('2d');ctx.drawImage(i,0,0);return {rgba:ctx.getImageData(0,0,i.width,i.height).data,width:i.width,height:i.height};}
function dimensions(a:Plane,b:Plane){return a.width===b.width&&a.height===b.height&&a.rgba.length===b.rgba.length;}
function exactPixels(a:Plane,b:Plane){return dimensions(a,b)&&Buffer.from(a.rgba.buffer,a.rgba.byteOffset,a.rgba.byteLength).equals(Buffer.from(b.rgba.buffer,b.rgba.byteOffset,b.rgba.byteLength));}
function diff(a:Plane,b:Plane):ReplayError {
 if(!dimensions(a,b))throw Error('dimensions');let ma=0,mp=0,sum=0,n=0;
 for(let t=0;t<a.rgba.length;t+=4){const x=a.rgba[t+3],y=b.rgba[t+3];ma=Math.max(ma,Math.abs(x-y));if(x||y){const err=Math.max(...[0,1,2].map(k=>Math.abs(a.rgba[t+k]*x/255-b.rgba[t+k]*y/255)));mp=Math.max(mp,err);sum+=err;n++;}}
 return {maxAlphaError:ma,maxPremultipliedError:mp,meanPremultipliedError:sum/Math.max(1,n)};
}
function sourceRgb(hex:string):[number,number,number]{return [parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];}
// All white contributions are computed by the same painter in isolation:
// the target paint is white while all other paints are black, not transparent.
// This preserves occlusion. Sum of premultiplied contributions must match
// the original alpha and color, rather than counting a blended edge anew.
class Replay {
 private sums:Float32Array;
 private maxLayerAlphaError=0;
 private maxNonGray=0;
 constructor(private original:Plane){this.sums=new Float32Array(original.rgba.length);}
 add(mask:Plane,hex:string):Visibility {
  if(!dimensions(mask,this.original))throw Error('dimensions');const rgb=sourceRgb(hex);let positivePixels=0,purePairedPixels=0,contributionMass=0,maxContribution=0;
  for(let i=0;i<mask.rgba.length;i+=4){const a=mask.rgba[i+3],b=this.original.rgba[i+3];this.maxLayerAlphaError=Math.max(this.maxLayerAlphaError,Math.abs(a-b));if(!a)continue;
   const r=mask.rgba[i],g=mask.rgba[i+1],z=mask.rgba[i+2];this.maxNonGray=Math.max(this.maxNonGray,Math.max(r,g,z)-Math.min(r,g,z));const contribution=(r+g+z)/3*a/255;
   if(contribution>=1.5)positivePixels++;contributionMass+=contribution/255;maxContribution=Math.max(maxContribution,contribution);
   if(a===255&&r===255&&g===255&&z===255&&b===255&&rgb.every((v,k)=>this.original.rgba[i+k]===v))purePairedPixels++;
   this.sums[i+3]+=contribution;for(let k=0;k<3;k++)this.sums[i+k]+=rgb[k]*contribution/255;
  }
  return {positivePixels,purePairedPixels,contributionMass,maxContribution};
 }
 finish():ReplayError {let ma=this.maxLayerAlphaError,mp=this.maxNonGray,sum=0,n=0;for(let i=0;i<this.sums.length;i+=4){const a=this.original.rgba[i+3];ma=Math.max(ma,Math.abs(a-this.sums[i+3]));if(a||this.sums[i+3]){const e=Math.max(...[0,1,2].map(k=>Math.abs(this.original.rgba[i+k]*a/255-this.sums[i+k])));mp=Math.max(mp,e);sum+=e;n++;}}return {maxAlphaError:ma,maxPremultipliedError:mp,meanPremultipliedError:sum/Math.max(1,n)};}
}
function alreadyClose(e:ReplayError){return e.maxAlphaError<=1&&e.maxPremultipliedError<=2&&e.meanPremultipliedError<=.5;}
/** The existing local-use decoder is only available to small, unchanged,
 * direct SVG documents here. No crop wrapper or gradient/opacity extension
 * is introduced in grouped proofs. The caller must enforce exact whole-group
 * parity at both actual proxy sizes, as well as native parity per source. */
function groupedLiteralDocument(source:Source,layer:Project['layers'][number],options:V5VectorGroupOptions,side:number):V5VectorDocument {
 try{return inspectV5VectorDocument(source.bytes);}catch(e){
  if(!options.localLeafUse||side!==512||!source.bytes.includes(Buffer.from('<use'))||!layer.srcWidthPx||!layer.srcHeightPx)throw e;
  return inspectV5VectorDocument(source.bytes,{localLeafUse:true,staticSourceViewport:{width:layer.srcWidthPx,height:layer.srcHeightPx}});
 }
}

/** Single source, literal paints only. A source rectangle is never silently
 * treated as substrate; exact original source bytes are rendered first. */
export async function inspectScreenV5VectorGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V5VectorGroupOptions={}):Promise<V5VectorDiagnostic>{
 const out:V5VectorDiagnostic={diagnosticOnly:true,canPrice:false,physicalInkCountCertified:false,reason:'invalid-options',completeVisibilityWitness:false,paints:[],observedSourceColors:[],unresolvedSourceColors:[],provenCoveredSourceColors:[]};
 if(!options||typeof options!=='object')return out;
 const side=options.maxSide??512,maxColors=options.maxDiagnosticColors??16,maxWork=options.maxRenderPixels??24_000_000;
 if(!Number.isInteger(side)||side<64||side>1024||!Number.isInteger(maxColors)||maxColors<1||maxColors>32||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>64_000_000)return out;
 // The larger palette rescue is not an alternate SVG parser. It may only
 // corroborate ALL of an already detected static 9–12-color palette, with
 // the original worker's render bound and no optional paint features.
 const exact=options.exactStaticSourceColors,twoStops=options.opaqueTwoStopGradient===true;
 // The new route has the same 5MP render ceiling as existing authored
 // proofs. It is not a switch for expanding the opacity/local-use grammar.
 if(twoStops&&(side!==512||maxColors>8||maxWork>5_000_000||options.fractionalPaintOpacity||options.singleInkGradient||options.localLeafUse||exact!==undefined))return out;
 if(exact!==undefined&&(!Array.isArray(exact)||exact.length<9||exact.length>12||exact.length!==maxColors||
  exact.some(v=>typeof v!=='string'||!/^#[a-f0-9]{6}$/.test(v))||new Set(exact).size!==exact.length||
  side!==512||maxWork>5_000_000||options.fractionalPaintOpacity||options.singleInkGradient||options.localLeafUse))return out;
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 if(plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1){out.reason='multi-layer';return out;}
 const l=project.layers[plan.layerIndices[0]];
 if(!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file)||product.id!==project.productId||product.version!==project.productVersion){out.reason='unsupported-layer';return out;}
 if(twoStops&&(!Number.isSafeInteger(l.srcWidthPx)||!Number.isSafeInteger(l.srcHeightPx)||!l.srcWidthPx||!l.srcHeightPx||l.srcWidthPx<1||l.srcHeightPx<1||l.srcWidthPx*l.srcHeightPx>262144)){out.reason='dimension-mismatch';return out;}
 if(![l.cx,l.cy,l.rotation,l.width,l.height,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||l.width<=0||l.height<=0||plan.x0>=plan.x1||plan.y0>=plan.y1){out.reason='clip-or-crop';return out;}
 try{out.cropApplied=!!screenGroupCrop(product,project,plan);}catch{out.reason='clip-or-crop';return out;}
 const b=layerExtent(l),extentClipped=plan.x0>b.x0+1e-7||plan.y0>b.y0+1e-7||plan.x1<b.x1-1e-7||plan.y1<b.y1-1e-7;const clipped=out.cropApplied||extentClipped;
 let source:Source;const file=l.file;
 try{source=readSource(uploadsDir,file);}catch{out.reason='invalid-source';return out;}
 out.sourceHash=source.hash;
 if(source.bytes.length<=32768&&(source.bytes.includes(Buffer.from('<linearGradient'))||source.bytes.includes(Buffer.from('<radialGradient'))))out.gradientSyntaxPresent=true;
 let doc:ReturnType<typeof inspectV5VectorDocument>;
 let newStatic=false,env:ReturnType<typeof normalizedScreenStaticVectorCropEnvelope>;
 if(twoStops){
  // This is an exclusive parser attempt on the unchanged direct SVG, or
  // its already recognized own trimPrint envelope. No arbitrary nesting;
  // the latter still requires the exact original native crop proof below.
  if(!out.gradientSyntaxPresent){out.reason='unsupported-vector';return out;}
  try{doc=inspectV5VectorDocument(source.bytes,{opaqueTwoStopGradient:true});}
  catch(e){
   try{
    env=normalizedScreenStaticVectorCropEnvelope(source.bytes);
    if(!env||!/^<svg[ \t\r\n>]/.test(env.inner.subarray(0,6).toString('latin1'))||env.inner.includes(Buffer.from('<!--')))throw e;
    doc=inspectV5VectorDocument(env.inner,{opaqueTwoStopGradient:true});
    if(doc.width!==env.sourceWidth||doc.height!==env.sourceHeight)throw Error('gradient-envelope-dimensions');
    newStatic=true;
   }catch(f){out.reason='unsupported-vector';out.detail=f instanceof Error?f.message:'parse-failed';return out;}
  }
  if(!doc.opaqueTwoStopGradient){out.reason='unsupported-vector';return out;}
 }else try{doc=inspectV5VectorDocument(source.bytes,{fractionalPaintOpacity:options.fractionalPaintOpacity,singleInkGradient:options.singleInkGradient});}catch(e){
  try{
   if(source.bytes.length>32768||!Number.isSafeInteger(l.srcWidthPx)||!Number.isSafeInteger(l.srcHeightPx)||!l.srcWidthPx||!l.srcHeightPx)throw e;
   env=normalizedScreenStaticVectorCropEnvelope(source.bytes);
   if(env&&(!/^<svg[ \t\r\n>]/.test(env.inner.subarray(0,6).toString('latin1'))||env.inner.includes(Buffer.from('<!--'))))throw e;
   // Carry only the already supported leaf-alpha option through the exact
   // static crop/viewport gate; full native and composed replay still apply.
   // Gradient servers remain excluded from this route.
   const inner=env?.inner??source.bytes,viewport=env?{width:env.sourceWidth,height:env.sourceHeight}:{width:l.srcWidthPx,height:l.srcHeightPx};
   try{doc=inspectV5VectorDocument(inner,{fractionalPaintOpacity:options.fractionalPaintOpacity,staticSourceViewport:viewport});}
   catch(staticError){
    // New source evidence only, not a sanitizer or generic SVG renderer.
    // The local-leaf route requires byte-exact native AND 512/1024 actual
    // renderer parity in addition to the existing complete mask replay.
    if(!options.localLeafUse||side!==512||!inner.includes(Buffer.from('<use')))throw staticError;
    doc=inspectV5VectorDocument(inner,{localLeafUse:true,staticSourceViewport:viewport});
   }
   newStatic=true;
  }catch(f){out.reason='unsupported-vector';out.detail=f instanceof Error?f.message:'parse-failed';return out;}
 }
 // Distinguish this pre-render count limit from exhausted pixel work: a
 // caller may make one narrow static corroboration attempt only here.
 if(doc.paints.length>maxColors){out.reason='diagnostic-work-budget';out.detail='source-color-count-budget';return out;}
 if(exact&&(doc.fractionalPaintOpacity||doc.singleInkGradient||doc.localLeafUse||doc.paints.map(p=>p.sourceHex).sort().join(',')!==[...exact].sort().join(','))){out.reason='unsupported-vector';out.detail='static-source-colors-mismatch';return out;}
 if(doc.fractionalPaintOpacity)out.fractionalPaintOpacity=true;
 if(doc.localLeafUse)out.localLeafUse=true;
 if(doc.opaqueTwoStopGradient)out.opaqueTwoStopGradient=true;
 if((doc.fractionalPaintOpacity||newStatic||exact||twoStops)&&(extentClipped||!screenGroupIsUnclippedForProof(product,project,plan,side))){out.reason='clip-or-crop';return out;}
 // Recolor the *same* validated envelope, not a bare inner raster. The
 // only generated strings are the existing validated canonical AST/masks.
 const maskBytes=(svg:string)=>env?Buffer.concat([source.bytes.subarray(0,env.inner.byteOffset-source.bytes.byteOffset),Buffer.from(svg),source.bytes.subarray(-12)]):Buffer.from(svg);
 const isUnchanged=()=>{try{return readSource(uploadsDir,file).hash===source.hash;}catch{return false;}};
 const clear=()=>{out.completeVisibilityWitness=false;out.paints=[];out.observedSourceColors=[];out.unresolvedSourceColors=[];out.provenCoveredSourceColors=[];};
 const render=(img:Image,atSide=side):Promise<Plane>=>renderScreenProxy(product,project,plan,uploadsDir,undefined,atSide,{imageCache:new Map([[source.filePath,img]]),imageSmoothingEnabled:true});
 let work=0;
 const spend=(n:number)=>{work+=n;if(work>maxWork)throw Error('work-budget');};
 try{
  // Read security and parser validation precede the very first native render.
  const original=await loadImage(source.bytes),w=original.width,h=original.height;
  const expectedW=env?.crop.width??doc.width,expectedH=env?.crop.height??doc.height;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>2048||h>2048||w*h>MAX_PIXELS||
   (newStatic||twoStops?(w!==expectedW||h!==expectedH):(Math.abs(w-expectedW)>1||Math.abs(h-expectedH)>1))||
   (l.srcWidthPx!==undefined&&l.srcWidthPx!==w)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==h)){out.reason='dimension-mismatch';return out;}
  out.nativeDimensions=[w,h];spend(w*h);
  const native=pixels(original);
  if(env){
   // Verify the exact independently rendered *uncropped* original's alpha
   // bbox, including alpha=1. Compare every native cropped RGBA byte with
   // the actual normalized source; no guessed crop or visibility reduction.
   spend(env.sourceWidth*env.sourceHeight);
   const inner=await loadImage(env.inner);
   if(inner.width!==env.sourceWidth||inner.height!==env.sourceHeight){out.reason='dimension-mismatch';return out;}
   const p=pixels(inner);
   if(!screenWrapperAlphaBounds({bytes:env.inner,width:env.sourceWidth,height:env.sourceHeight,crop:env.crop},p.rgba,p.width,p.height)){
    out.reason='renderer-disagreement';return out;
   }
   for(let y=0;y<h;y++){
    const src=((env.crop.top+y)*p.width+env.crop.left)*4,dst=y*w*4;
    for(let i=0;i<w*4;i++)if(p.rgba[src+i]!==native.rgba[dst+i]){out.reason='renderer-disagreement';return out;}
   }
  }
  const composed=await render(original);spend(composed.width*composed.height);out.proxyDimensions=[composed.width,composed.height];
  const canonicalBytes=maskBytes(doc.canonical);spend(w*h+composed.width*composed.height);
  // Identical byte input to the same renderer needs no second native decode.
  if(twoStops||!(doc.singleInkGradient||newStatic)||!source.bytes.equals(canonicalBytes)){
   const normalized=await loadImage(canonicalBytes);
   const n=pixels(normalized),p=await render(normalized);
   if(doc.localLeafUse||twoStops){
    if(!exactPixels(native,n)||!exactPixels(composed,p)){out.reason='renderer-disagreement';return out;}
    // Native equality is insufficient for real scaled groups (the same
    // source may sample differently at production proxy sizes).
    const highBound=1024*1024;
    spend(highBound);const high=await render(original,1024);work-=highBound-high.width*high.height;
    spend(highBound);const highCanonical=await render(normalized,1024);work-=highBound-highCanonical.width*highCanonical.height;
    if(!exactPixels(high,highCanonical)){out.reason='renderer-disagreement';return out;}
    if(twoStops)out.canonicalHighParity=true;
   }else if(!dimensions(native,n)||!dimensions(composed,p)||!alreadyClose(diff(native,n))||!alreadyClose(diff(composed,p))){out.reason='renderer-disagreement';return out;}
  }
  const nr=new Replay(native),pr=new Replay(composed);
  const witnesses:V5VectorPaintWitness[]=[];
  for(const a of doc.paints){
   spend(w*h+composed.width*composed.height);
   const image=await loadImage(maskBytes(doc.recolor(c=>c===a.sourceHex?'#ffffff':'#000000')));
   const nv=nr.add(pixels(image),a.sourceHex),pv=pr.add(await render(image),a.sourceHex);
   // Source-over antialias fringe of identical opaque shapes can retain a
   // tiny digital contribution from a geometrically occluded lower paint.
   // A >50% source contribution cannot be explained by that coincident AA
   // fringe alone. Keep weaker authored hues unresolved, not discarded.
   const nativeStrong=nv.purePairedPixels>0||nv.maxContribution>127.5,composedStrong=pv.purePairedPixels>0||pv.maxContribution>127.5;
   const state=nv.positivePixels&&pv.positivePixels&&nativeStrong&&(!(clipped||doc.fractionalPaintOpacity||newStatic||exact||twoStops)||composedStrong)?'visible':!twoStops&&!exact&&!newStatic&&!doc.fractionalPaintOpacity&&a.allCommandsCovered&&!nv.positivePixels&&!pv.positivePixels?'covered':'unresolved';
   witnesses.push({...a,native:nv,composed:pv,state});
  }
  out.nativeReplay=nr.finish();out.composedReplay=pr.finish();
  // Quantization accumulates with paint contributions; this bound is not a
  // palette fitting threshold and is independent of press capacity. Refuse
  // source hypotheses if either replay does not account for the original.
  const replayOk=(e:ReplayError)=>e.maxAlphaError<=3+doc.paints.length&&e.maxPremultipliedError<=5+doc.paints.length&&e.meanPremultipliedError<=1.5;
  if(!isUnchanged()){out.reason='source-changed';return out;}
  if(!replayOk(out.nativeReplay)||!replayOk(out.composedReplay)){out.reason='reconstruction-mismatch';return out;}
  out.paints=witnesses;out.observedSourceColors=witnesses.filter(v=>v.state==='visible').map(v=>v.sourceHex);out.unresolvedSourceColors=witnesses.filter(v=>v.state==='unresolved').map(v=>v.sourceHex);out.provenCoveredSourceColors=witnesses.filter(v=>v.state==='covered').map(v=>v.sourceHex);
  out.completeVisibilityWitness=out.observedSourceColors.length>0&&out.unresolvedSourceColors.length===0;out.reason=out.completeVisibilityWitness?'accepted':'unresolved-paints';return out;
 }catch(e){clear();out.reason=!isUnchanged()?'source-changed':e instanceof Error&&e.message==='work-budget'?'diagnostic-work-budget':'render-error';return out;}
}

/** Independently authored SVG layers keep their palette even when grouped into
 * one physical print. Every file passes the same strict literal SVG parser,
 * native reconstruction, and actual composed source-over reconstruction.
 * Raster, text, gradients, unresolved/occluded paints and budget failures
 * remain on the existing estimator. */
export async function inspectScreenV5VectorComposition(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V5VectorGroupOptions&{confirmedSourceKeys?:readonly string[]}={}):Promise<{sourceHashes:string[];paints:{sourceHex:string;state:'visible';composed:Visibility}[]}|undefined>{
 const side=options.maxSide??512,maxColors=options.maxDiagnosticColors??8,maxWork=options.maxRenderPixels??5_000_000;
 if(!Number.isInteger(side)||side<64||side>512||!Number.isInteger(maxColors)||maxColors<1||maxColors>8||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>8_000_000||
  product.id!==project.productId||product.version!==project.productVersion||plan.size!==project.size||plan.layerIndices.length<2||plan.layerIndices.length>4||
  plan.layerIndices.length!==plan.layerIds.length||!plan.layerIndices.every((i,j)=>Number.isInteger(i)&&i>=0&&(j===0||i>plan.layerIndices[j-1]))||
  project.layers.filter(l=>l.visible).length!==plan.layerIndices.length||
  ![plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||plan.x0>=plan.x1||plan.y0>=plan.y1)return;
 let work=0;
 const spend=(n:number)=>{work+=n;if(work>maxWork)throw Error('work-budget');};
 try{
  if(!screenGroupIsUnclippedForProof(product,project,plan,side))return;
  type Prepared={source:Source;doc:V5VectorDocument;native?:Plane;replay?:Replay};
  const byPath=new Map<string,Prepared>();
  const entries:{layer:Project['layers'][number];entry:Prepared}[]=[];
  let inputBytes=0,pathParameters=0;
  const palette=new Set<string>();
  for(let j=0;j<plan.layerIndices.length;j++){
   const l=project.layers[plan.layerIndices[j]];
   if(!l?.visible||l.id!==plan.layerIds[j]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.file||!FILE.test(l.file)||
    !Number.isSafeInteger(l.srcWidthPx)||!Number.isSafeInteger(l.srcHeightPx)||!l.srcWidthPx||!l.srcHeightPx||l.srcWidthPx*l.srcHeightPx>262144||
    ![l.cx,l.cy,l.rotation,l.width,l.height].every(Number.isFinite)||l.width<=0||l.height<=0)return;
   const b=layerExtent(l);if(plan.x0>b.x0+1e-7||plan.y0>b.y0+1e-7||plan.x1<b.x1-1e-7||plan.y1<b.y1-1e-7)return;
   const source=readSource(uploadsDir,l.file);let entry=byPath.get(source.filePath);
   if(entry&&entry.source.hash!==source.hash)return;
   if(!entry){const doc=groupedLiteralDocument(source,l,options,side);inputBytes+=source.bytes.length;pathParameters+=doc.pathParameters;
    if(inputBytes>MAX_BYTES||pathParameters>100_000||Math.ceil(doc.width)*Math.ceil(doc.height)>262144||
     Math.abs(l.srcWidthPx!-doc.width)>1||Math.abs(l.srcHeightPx!-doc.height)>1)return;
    entry={source,doc};byPath.set(source.filePath,entry);}
   for(const p of entry.doc.paints)palette.add(p.sourceHex);
   if(palette.size>maxColors)return;
   entries.push({layer:l,entry});
  }
  if(!palette.size||pathParameters*(2+palette.size)>500_000)return;
  const local=[...byPath.values()].some(e=>e.doc.localLeafUse);
  // A complete established palette already matching all declared paints
  // needs no proof; preserve its stable source keys and avoid extra render.
  const key=(arr:Iterable<string>)=>[...arr].sort().join(',');
  if(options.confirmedSourceKeys&&key(options.confirmedSourceKeys)===key(palette))return;
  const originalImages=new Map<string,Image>(),canonicalImages=new Map<string,Image>();
  for(const entry of byPath.values()){
   const original=await loadImage(entry.source.bytes),w=original.width,h=original.height;
   if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>262144||Math.abs(w-entry.doc.width)>1||Math.abs(h-entry.doc.height)>1||
    entries.some(({layer,entry:e})=>e===entry&&(layer.srcWidthPx!==w||layer.srcHeightPx!==h)))return;
   spend(2*w*h);
   const canonical=await loadImage(Buffer.from(entry.doc.canonical)),native=pixels(original);
   if(canonical.width!==w||canonical.height!==h)return;
   const np=pixels(canonical);if(local?!exactPixels(native,np):!alreadyClose(diff(native,np)))return;
   Object.assign(entry,{native,replay:new Replay(native)});
   originalImages.set(entry.source.filePath,original);canonicalImages.set(entry.source.filePath,canonical);
  }
  const render=(imageCache:Map<string,Image>,atSide=side)=>renderScreenProxy(product,project,plan,uploadsDir,undefined,atSide,{imageCache,imageSmoothingEnabled:true});
  // Bound the composed work before drawing repeated masks.
  const composed=await render(originalImages),area=composed.width*composed.height;spend(area*(2+palette.size));
  const canonicalComposed=await render(canonicalImages);
  if(local){
   if(!exactPixels(composed,canonicalComposed))return;
   const highBound=1024*1024;
   spend(highBound);const high=await render(originalImages,1024);work-=highBound-high.width*high.height;
   spend(highBound);const highCanonical=await render(canonicalImages,1024);work-=highBound-highCanonical.width*highCanonical.height;
   if(!exactPixels(high,highCanonical))return;
  }else if(!alreadyClose(diff(composed,canonicalComposed)))return;
  const result=new Replay(composed),paintWitnesses:{sourceHex:string;state:'visible';composed:Visibility}[]=[];
  const nativeStrong=new Set<string>();
  for(const color of palette){
   const images=new Map<string,Image>();
   for(const entry of byPath.values()){
    const n=entry.native!,doc=entry.doc,p=doc.paints.find(p=>p.sourceHex===color);spend(n.width*n.height);
    const image=await loadImage(Buffer.from(doc.recolor(c=>c===color?'#ffffff':'#000000')));
    if(image.width!==n.width||image.height!==n.height)return;
    const nv=entry.replay!.add(pixels(image),color);
    if(p){if(nv.positivePixels&&(nv.purePairedPixels>0||nv.maxContribution>127.5))nativeStrong.add(color);
     else if(local||!p.allCommandsCovered||nv.positivePixels)return;}
    else if(nv.positivePixels)return;
    images.set(entry.source.filePath,image);
   }
   const pv=result.add(await render(images),color);
   if(!nativeStrong.has(color)||!pv.positivePixels||!(pv.purePairedPixels>0||pv.maxContribution>127.5))return;
   paintWitnesses.push({sourceHex:color,state:'visible',composed:pv});
  }
  const replayOk=(e:ReplayError,n:number)=>e.maxAlphaError<=3+n&&e.maxPremultipliedError<=5+n&&e.meanPremultipliedError<=1.5;
  for(const entry of byPath.values())if(!replayOk(entry.replay!.finish(),palette.size)||readSource(uploadsDir,path.basename(entry.source.filePath)).hash!==entry.source.hash)return;
  if(!replayOk(result.finish(),palette.size))return;
  return {sourceHashes:entries.map(e=>e.entry.source.hash),paints:paintWitnesses};
 }catch{return;}
}

/** Mixed original glyph and literal SVG composition: each source-over layer
 * consumes alpha only once. An SVG's isolated per-paint contribution planes
 * share the same later-layer transmittance; glyph alpha is never recolored. */
class MixedReplay {
 private sums:Float32Array;
 private transmission:Float32Array;
 private coverage:Map<string,Float32Array>;
 private maxLiteralError=0;
 constructor(private original:Plane,colors:Iterable<string>){
  this.sums=new Float32Array(original.rgba.length);
  this.transmission=new Float32Array(original.width*original.height).fill(1);
  this.coverage=new Map([...colors].map(c=>[c,new Float32Array(this.transmission.length)]));
 }
 private add(plane:Plane,hex:string,svgMask:boolean){
  if(!dimensions(plane,this.original))throw Error('dimensions');const rgb=sourceRgb(hex),weights=this.coverage.get(hex)!;let strongest=0;
  for(let j=0,i=0;i<plane.rgba.length;j++,i+=4){const a=plane.rgba[i+3];if(!a)continue;
   const r=plane.rgba[i],g=plane.rgba[i+1],b=plane.rgba[i+2];
   if(!svgMask)this.maxLiteralError=Math.max(this.maxLiteralError,Math.max(Math.abs(r-rgb[0]),Math.abs(g-rgb[1]),Math.abs(b-rgb[2]))*a/255);
   const premul=svgMask?(r+g+b)/3*a/255:a;
   const contribution=premul*this.transmission[j];strongest=Math.max(strongest,contribution);weights[j]+=contribution;
   this.sums[i+3]+=contribution;for(let k=0;k<3;k++)this.sums[i+k]+=rgb[k]*contribution/255;
  }
  return strongest>127.5;
 }
 attenuate(plane:Plane){if(!dimensions(plane,this.original))throw Error('dimensions');for(let j=0,i=3;i<plane.rgba.length;j++,i+=4)this.transmission[j]*=1-plane.rgba[i]/255;}
 addText(plane:Plane,hex:string){const strong=this.add(plane,hex,false);this.attenuate(plane);return strong;}
 addSvgPaint(plane:Plane,hex:string){return this.add(plane,hex,true);}
 finish(){
  let ma=0,mp=this.maxLiteralError,sum=0,n=0;
  for(let i=0;i<this.sums.length;i+=4){const a=this.original.rgba[i+3];ma=Math.max(ma,Math.abs(a-this.sums[i+3]));if(a||this.sums[i+3]){const e=Math.max(...[0,1,2].map(k=>Math.abs(this.original.rgba[i+k]*a/255-this.sums[i+k])));mp=Math.max(mp,e);sum+=e;n++;}}
  const witnesses:{sourceHex:string;state:'visible';composed:Visibility}[]=[];
  for(const [hex,coverage] of this.coverage){const rgb=sourceRgb(hex);let positivePixels=0,purePairedPixels=0,contributionMass=0,maxContribution=0;
   for(let j=0,i=0;j<coverage.length;j++,i+=4){const c=coverage[j];if(c>=1.5)positivePixels++;contributionMass+=c/255;maxContribution=Math.max(maxContribution,c);
    if(c>=254.5&&this.original.rgba[i+3]===255&&rgb.every((v,k)=>this.original.rgba[i+k]===v))purePairedPixels++;}
   if(!positivePixels||maxContribution<=127.5)return;
   witnesses.push({sourceHex:hex,state:'visible',composed:{positivePixels,purePairedPixels,contributionMass,maxContribution}});
  }
  return {error:{maxAlphaError:ma,maxPremultipliedError:mp,meanPremultipliedError:sum/Math.max(1,n)},witnesses};
 }
}

/** Limited authored mixture: exactly one SVG with literal opaque commands,
 * plus one to three real text layers. No inferred raster palette, no
 * unsupported, weak/occluded, or clipped source paint can promote a price. */
export async function inspectScreenV5MixedAuthoredGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V5VectorGroupOptions&{confirmedSourceKeys?:readonly string[]}={},registerCustomFont?:(id:TypographyFontId)=>void):Promise<{sourceHash:string;sourceLayerIndex:number;paints:{sourceHex:string;state:'visible';composed:Visibility}[]}|undefined>{
 const side=options.maxSide??512,maxColors=options.maxDiagnosticColors??8,maxWork=options.maxRenderPixels??5_000_000;
 if(!Number.isInteger(side)||side<64||side>512||!Number.isInteger(maxColors)||maxColors<1||maxColors>8||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>8_000_000||
  product.id!==project.productId||product.version!==project.productVersion||plan.size!==project.size||plan.layerIndices.length<2||plan.layerIndices.length>4||
  plan.layerIndices.length!==plan.layerIds.length||!plan.layerIndices.every((i,j)=>Number.isInteger(i)&&i>=0&&(j===0||i>plan.layerIndices[j-1]))||
  project.layers.filter(l=>l.visible).length!==plan.layerIndices.length||
  ![plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||plan.x0>=plan.x1||plan.y0>=plan.y1)return;
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 let work=0;const spend=(n:number)=>{work+=n;if(work>maxWork)throw Error('work-budget');};
 try{
  if(!screenGroupIsUnclippedForProof(product,project,plan,side))return;
  let sourceLayerIndex:number|undefined,chars=0;
  const custom=new Map<TypographyFontId,string>(),palette=new Set<string>();
  for(let j=0;j<plan.layerIndices.length;j++){
   const i=plan.layerIndices[j],l=project.layers[i];
   if(!l?.visible||l.id!==plan.layerIds[j]||l.pieceId!==plan.pieceId||![l.cx,l.cy,l.rotation,l.width,l.height].every(Number.isFinite)||l.width<=0||l.height<=0)return;
   const b=layerExtent(l);if(plan.x0>b.x0+1e-7||plan.y0>b.y0+1e-7||plan.x1<b.x1-1e-7||plan.y1<b.y1-1e-7)return;
   if(l.type==='text'){
    if(literalTextLayerReason(l,custom,registerCustomFont)||(chars+=l.text!.length)>6000)return;
    palette.add(l.color!.toLowerCase());
   }else if(l.type==='image'&&l.file&&FILE.test(l.file)){
    if(sourceLayerIndex!==undefined||!Number.isSafeInteger(l.srcWidthPx)||!Number.isSafeInteger(l.srcHeightPx)||!l.srcWidthPx||!l.srcHeightPx||l.srcWidthPx*l.srcHeightPx>262144)return;
    sourceLayerIndex=i;
   }else return;
  }
  if(sourceLayerIndex===undefined||!palette.size)return;
  const l=project.layers[sourceLayerIndex],source=readSource(uploadsDir,l.file!),doc=groupedLiteralDocument(source,l,options,side);
  if(Math.ceil(doc.width)*Math.ceil(doc.height)>262144||Math.abs(l.srcWidthPx!-doc.width)>1||Math.abs(l.srcHeightPx!-doc.height)>1||
   doc.pathParameters*(2+doc.paints.length)>500_000)return;
  for(const p of doc.paints)palette.add(p.sourceHex);
  if(!doc.paints.length||palette.size>maxColors)return;
  const key=(arr:Iterable<string>)=>[...arr].sort().join(',');
  if(options.confirmedSourceKeys&&key(options.confirmedSourceKeys)===key(palette))return;
  const original=await loadImage(source.bytes),w=original.width,h=original.height;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>262144||l.srcWidthPx!==w||l.srcHeightPx!==h)return;
  spend(w*h*(2+doc.paints.length));
  const canonical=await loadImage(Buffer.from(doc.canonical)),native=pixels(original);
  if(canonical.width!==w||canonical.height!==h)return;
  const np=pixels(canonical);if(doc.localLeafUse?!exactPixels(native,np):!alreadyClose(diff(native,np)))return;
  const register=custom.size?literalTextFontRegistrar(custom,registerCustomFont):undefined;
  const single=(i:number):DtfGroupPlan=>({...plan,layerIndices:[i],layerIds:[project.layers[i].id]});
  const render=(g:DtfGroupPlan,img:Image=original,atSide=side)=>renderScreenProxy(product,project,g,uploadsDir,register,atSide,{imageCache:new Map([[source.filePath,img]]),imageSmoothingEnabled:true});
  const composed=await render(plan),area=composed.width*composed.height;spend(area*(2+plan.layerIndices.length+doc.paints.length));
  const canonicalComposed=await render(plan,canonical);
  if(doc.localLeafUse){
   if(!exactPixels(composed,canonicalComposed))return;
   const highBound=1024*1024;
   spend(highBound);const high=await render(plan,original,1024);work-=highBound-high.width*high.height;
   spend(highBound);const highCanonical=await render(plan,canonical,1024);work-=highBound-highCanonical.width*highCanonical.height;
   if(!exactPixels(high,highCanonical))return;
  }else if(!alreadyClose(diff(composed,canonicalComposed)))return;
  const mixed=new MixedReplay(composed,palette),svgPlan=single(sourceLayerIndex),replayOk=(e:ReplayError,n:number)=>e.maxAlphaError<=3+n&&e.maxPremultipliedError<=5+n&&e.meanPremultipliedError<=1.5;
  for(let j=plan.layerIndices.length-1;j>=0;j--){
   const i=plan.layerIndices[j],layer=project.layers[i];
   if(i!==sourceLayerIndex){
    // Isolate actual glyph RGB and alpha with the original requested fill.
    if(!mixed.addText(await render(single(i)),layer.color!.toLowerCase()))return;
    continue;
   }
   const isolated=await render(svgPlan),nr=new Replay(native),pr=new Replay(isolated);
   for(const p of doc.paints){
    const mask=await loadImage(Buffer.from(doc.recolor(c=>c===p.sourceHex?'#ffffff':'#000000')));
    if(mask.width!==w||mask.height!==h)return;
    const nv=nr.add(pixels(mask),p.sourceHex),plane=await render(svgPlan,mask),pv=pr.add(plane,p.sourceHex);
    // In this conservative mixed route even a provably wholly covered
    // declaration is unresolved; do not lower or fill the palette by guess.
    if(!nv.positivePixels||nv.maxContribution<=127.5||!pv.positivePixels||pv.maxContribution<=127.5||!mixed.addSvgPaint(plane,p.sourceHex))return;
   }
   if(!replayOk(nr.finish(),doc.paints.length)||!replayOk(pr.finish(),doc.paints.length))return;
   mixed.attenuate(isolated);
  }
  const done=mixed.finish();
  if(!done||!replayOk(done.error,palette.size)||readSource(uploadsDir,l.file!).hash!==source.hash)return;
  return {sourceHash:source.hash,sourceLayerIndex,paints:done.witnesses};
 }catch{return;}
}

/** The one exact trimPrint envelope is not a new SVG syntax. Prove the
 * unchanged inner document through the existing strict rectangle theorem;
 * the only admissible crop is its complete native opaque union bbox.
 * Project original canonical integer coordinates into the cropped viewport,
 * preserving the original divisor, rectangle dimensions, gaps and colors. */
export function inspectV5NormalizedDisjointRectInventory(raw:Buffer,maxSide=512):{
 proof:NonNullable<ReturnType<typeof inspectV5DisjointRectInventory>>;
 documentSource:Buffer;originalWidth:number;originalHeight:number;
}|undefined {
 const env=normalizedScreenVectorCropEnvelope(raw);if(!env)return;
 // trimPrint starts at the original SVG root and removes all XML comments.
 // A declaration, leading text or comment-bearing hand-built envelope is
 // not an output of that narrow normalizer and gets no rect proof.
 if(!/^<svg[ \t\r\n>]/.test(env.inner.subarray(0,6).toString('latin1'))||env.inner.includes(Buffer.from('<!--')))return;
 let original:ReturnType<typeof inspectV5DisjointRectInventory>;
 try{original=inspectV5DisjointRectInventory(env.inner,maxSide);}catch{return;}
 if(!original||original.width!==env.sourceWidth||original.height!==env.sourceHeight)return;
 const divisor=original.width/original.canonicalWidth;
 if(!Number.isSafeInteger(divisor)||divisor<1||original.height!==divisor*original.canonicalHeight)return;
 const {left,top,width,height}=env.crop;
 const x0=Math.min(...original.rects.map(r=>r.x))*divisor,y0=Math.min(...original.rects.map(r=>r.y))*divisor;
 const x1=Math.max(...original.rects.map(r=>r.x+r.w))*divisor,y1=Math.max(...original.rects.map(r=>r.y+r.h))*divisor;
 if(x0!==left||y0!==top||x1-x0!==width||y1-y0!==height)return;
 const cx=left/divisor,cy=top/divisor,cw=width/divisor,ch=height/divisor;
 if(![cx,cy,cw,ch].every(Number.isSafeInteger)||cw<64||ch<64||cw>maxSide||ch>maxSide)return;
 const rects=original.rects.map(r=>({...r,x:r.x-cx,y:r.y-cy}));
 if(rects.some(r=>r.x<0||r.y<0||r.x+r.w>cw||r.y+r.h>ch))return;
 return {proof:{...original,width,height,canonicalWidth:cw,canonicalHeight:ch,rects},documentSource:env.inner,originalWidth:original.width,originalHeight:original.height};
}

/** Experimental bounded geometry-backed exact label-mask replay. Actual
 * group proxy is provided by caller; every expected pixel is derived from
 * independently proven source geometry. No additional image decoding,
 * native-size masks, candidate image renders, or tolerance. */
export async function inspectScreenV5DisjointRectGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,actual:Plane,decoded:ReadonlyMap<string,{width:number;height:number}>,expectedHash:string,confirmedSourceKeys?:readonly string[],side=512):Promise<{sourceHash:string;paints:{sourceHex:string;state:'visible';composed:Visibility}[];replay:ReplayError}|undefined>{
 try{
  if(plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1||plan.size!==project.size||
   !Number.isInteger(side)||side<64||side>1024||!Number.isSafeInteger(actual.width)||!Number.isSafeInteger(actual.height)||
   actual.width<1||actual.height<1||actual.width>side||actual.height>side||
   !(actual.rgba instanceof Uint8ClampedArray)||actual.rgba.length!==4*actual.width*actual.height)return;
  const l=project.layers[plan.layerIndices[0]];
  if(!l?.visible||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.file||!FILE.test(l.file)||
   product.id!==project.productId||product.version!==project.productVersion||!l.srcWidthPx||!l.srcHeightPx||
   l.srcWidthPx*l.srcHeightPx<=262144)return;
  if(![l.cx,l.cy,l.rotation,l.width,l.height,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||l.width<=0||l.height<=0||
   l.rotation!==0||!screenGroupIsUnclippedForProof(product,project,plan,side))return;
  const b=layerExtent(l);
  if(plan.x0!==b.x0||plan.y0!==b.y0||plan.x1!==b.x1||plan.y1!==b.y1||actual.width*l.height!==actual.height*l.width)return;
  const source=readSource(uploadsDir,l.file);
  if(source.hash!==expectedHash||source.bytes.length>32768)return;
  const cropProof=inspectV5NormalizedDisjointRectInventory(source.bytes,Math.min(side,512));
  const proof=cropProof?.proof??inspectV5DisjointRectInventory(source.bytes,Math.min(side,512));
  if(!proof)return;
  // Existing vector parser still validates the original strict inner grammar.
  // No extra rendering: real cropped viewport dimensions and ALL actual
  // composition pixels are independently attested below.
  const doc=inspectV5VectorDocument(cropProof?.documentSource??source.bytes);
  if(cropProof&&(doc.width!==cropProof.originalWidth||doc.height!==cropProof.originalHeight))return;
  const meta=decoded.get(source.filePath);
  if(!meta||meta.width!==l.srcWidthPx||meta.height!==l.srcHeightPx||proof.width!==meta.width||proof.height!==meta.height||
   doc.paints.length!==proof.paints.length||doc.paints.some(p=>!proof.paints.includes(p.sourceHex)))return;
  if(confirmedSourceKeys&&confirmedSourceKeys.length===proof.paints.length&&proof.paints.every(p=>confirmedSourceKeys.includes(p)))return;
  // Every canonical rectangle is mapped to exact integer proxy bounds.
  // This is a complete label-mask replay, not palette clustering: expected
  // alpha and RGB of EVERY pixel are fixed by the independent source geometry.
  // Only fully opaque expected interiors, and fully transparent exterior,
  // may pass. No antialias/filter/color discrepancy tolerated.
  const labels=new Uint8Array(actual.width*actual.height),counts=new Uint32Array(proof.paints.length);
  for(const rect of proof.rects){
   const [x,y,w,h]:[number,number,number,number]=[rect.x*actual.width/proof.canonicalWidth,rect.y*actual.height/proof.canonicalHeight,rect.w*actual.width/proof.canonicalWidth,rect.h*actual.height/proof.canonicalHeight];
   if(![x,y,w,h].every(Number.isSafeInteger)||x<0||y<0||x+w>actual.width||y+h>actual.height||w<4||h<4)return;
   const label=proof.paints.indexOf(rect.hex)+1;
   if(label<1)return;
   for(let j:number=y;j<y+h;j++)for(let i:number=x;i<x+w;i++){
    const off=j*actual.width+i;if(labels[off]!==0)return;labels[off]=label;
   }
  }
  const rgbs=proof.paints.map(sourceRgb);
  for(let i=0;i<labels.length;i++){
   const label=labels[i],o=i*4,a=actual.rgba[o+3];
   if(label===0){if(a!==0)return;continue;}
   const rgb=rgbs[label-1];
   if(a!==255||actual.rgba[o]!==rgb[0]||actual.rgba[o+1]!==rgb[1]||actual.rgba[o+2]!==rgb[2])return;
   counts[label-1]++;
  }
  if(counts.some(n=>n<16)||readSource(uploadsDir,l.file).hash!==source.hash)return;
  const paints=proof.paints.map((sourceHex,i)=>({sourceHex,state:'visible' as const,composed:{positivePixels:counts[i],purePairedPixels:counts[i],contributionMass:counts[i],maxContribution:255}}));
  const replay={maxAlphaError:0,maxPremultipliedError:0,meanPremultipliedError:0};
  return {sourceHash:source.hash,paints,replay};
 }catch{return;}
}
