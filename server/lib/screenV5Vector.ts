/** Offline-only literal SVG paint evidence on the actual configured composition.
 * Not a production route or a calibration/physical separation model. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
import type {DtfGroupPlan,Product,Project} from '../../shared/types';
import {renderScreenProxy,screenGroupCrop,uploadPath} from './export';
import {layerExtent} from '../../shared/prints';
import {inspectV5VectorDocument,type V5AuthoredPaint} from './screenV5VectorDocument';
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
 sourceHash?:string;detail?:string;nativeDimensions?:[number,number];proxyDimensions?:[number,number];cropApplied?:boolean;completeVisibilityWitness:boolean;
 paints:V5VectorPaintWitness[];observedSourceColors:string[];unresolvedSourceColors:string[];provenCoveredSourceColors:string[];
 nativeReplay?:ReplayError;composedReplay?:ReplayError;
}
export interface V5VectorGroupOptions {maxSide?:number;maxDiagnosticColors?:number;maxRenderPixels?:number}
function pixels(i:Image):Plane {const c=createCanvas(i.width,i.height),ctx=c.getContext('2d');ctx.drawImage(i,0,0);return {rgba:ctx.getImageData(0,0,i.width,i.height).data,width:i.width,height:i.height};}
function dimensions(a:Plane,b:Plane){return a.width===b.width&&a.height===b.height&&a.rgba.length===b.rgba.length;}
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
/** Single source, literal paints only. A source rectangle is never silently
 * treated as substrate; exact original source bytes are rendered first. */
export async function inspectScreenV5VectorGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V5VectorGroupOptions={}):Promise<V5VectorDiagnostic>{
 const out:V5VectorDiagnostic={diagnosticOnly:true,canPrice:false,physicalInkCountCertified:false,reason:'invalid-options',completeVisibilityWitness:false,paints:[],observedSourceColors:[],unresolvedSourceColors:[],provenCoveredSourceColors:[]};
 if(!options||typeof options!=='object')return out;
 const side=options.maxSide??512,maxColors=options.maxDiagnosticColors??16,maxWork=options.maxRenderPixels??24_000_000;
 if(!Number.isInteger(side)||side<64||side>1024||!Number.isInteger(maxColors)||maxColors<1||maxColors>32||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>64_000_000)return out;
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 if(plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1){out.reason='multi-layer';return out;}
 const l=project.layers[plan.layerIndices[0]];
 if(!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file)||product.id!==project.productId||product.version!==project.productVersion){out.reason='unsupported-layer';return out;}
 if(![l.cx,l.cy,l.rotation,l.width,l.height,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||l.width<=0||l.height<=0||plan.x0>=plan.x1||plan.y0>=plan.y1){out.reason='clip-or-crop';return out;}
 try{out.cropApplied=!!screenGroupCrop(product,project,plan);}catch{out.reason='clip-or-crop';return out;}
 const b=layerExtent(l);const clipped=out.cropApplied||plan.x0>b.x0+1e-7||plan.y0>b.y0+1e-7||plan.x1<b.x1-1e-7||plan.y1<b.y1-1e-7;
 let source:Source;const file=l.file;
 try{source=readSource(uploadsDir,file);}catch{out.reason='invalid-source';return out;}
 out.sourceHash=source.hash;
 let doc:ReturnType<typeof inspectV5VectorDocument>;
 try{doc=inspectV5VectorDocument(source.bytes);}catch(e){out.reason='unsupported-vector';out.detail=e instanceof Error?e.message:'parse-failed';return out;}
 if(doc.paints.length>maxColors){out.reason='diagnostic-work-budget';return out;}
 const isUnchanged=()=>{try{return readSource(uploadsDir,file).hash===source.hash;}catch{return false;}};
 const clear=()=>{out.completeVisibilityWitness=false;out.paints=[];out.observedSourceColors=[];out.unresolvedSourceColors=[];out.provenCoveredSourceColors=[];};
 const render=(img:Image):Promise<Plane>=>renderScreenProxy(product,project,plan,uploadsDir,undefined,side,{imageCache:new Map([[source.filePath,img]]),imageSmoothingEnabled:true});
 let work=0;
 const spend=(n:number)=>{work+=n;if(work>maxWork)throw Error('work-budget');};
 try{
  // Read security and parser validation precede the very first native render.
  const original=await loadImage(source.bytes),w=original.width,h=original.height;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>2048||h>2048||w*h>MAX_PIXELS||Math.abs(w-doc.width)>1||Math.abs(h-doc.height)>1||
   (l.srcWidthPx!==undefined&&l.srcWidthPx!==w)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==h)){out.reason='dimension-mismatch';return out;}
  out.nativeDimensions=[w,h];spend(w*h);
  const native=pixels(original),composed=await render(original);spend(composed.width*composed.height);out.proxyDimensions=[composed.width,composed.height];
  const normalized=await loadImage(Buffer.from(doc.canonical));spend(w*h+composed.width*composed.height);
  // Inline-style normalization and XML parser interpretation must agree
  // with the unmodified original at the native and actual group level.
  const n=pixels(normalized),p=await render(normalized);
  if(!dimensions(native,n)||!dimensions(composed,p)||!alreadyClose(diff(native,n))||!alreadyClose(diff(composed,p))){out.reason='renderer-disagreement';return out;}
  const nr=new Replay(native),pr=new Replay(composed);
  const witnesses:V5VectorPaintWitness[]=[];
  for(const a of doc.paints){
   spend(w*h+composed.width*composed.height);
   const image=await loadImage(Buffer.from(doc.recolor(c=>c===a.sourceHex?'#ffffff':'#000000')));
   const nv=nr.add(pixels(image),a.sourceHex),pv=pr.add(await render(image),a.sourceHex);
   // Source-over antialias fringe of identical opaque shapes can retain a
   // tiny digital contribution from a geometrically occluded lower paint.
   // A >50% source contribution cannot be explained by that coincident AA
   // fringe alone. Keep weaker authored hues unresolved, not discarded.
   const state=nv.positivePixels&&pv.positivePixels&&(nv.purePairedPixels>0||nv.maxContribution>127.5)&&(!clipped||pv.purePairedPixels>0||pv.maxContribution>127.5)?'visible':a.allCommandsCovered&&!nv.positivePixels&&!pv.positivePixels?'covered':'unresolved';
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
