/** Offline-only diagnostics for a single source PNG placed in the actual
 * server composition. No pricing, worker/route integration or physical masks.
 * Native inference is never used if any source ink loses its pure visible support. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
import type {DtfGroupPlan,Layer,Product,Project,Pt} from '../../shared/types';
import type {V2Rgb} from '../../shared/screenV2Regions';
import {layerExtent} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {proposeV4AlphaFamily,type V4AlphaFamilyProposal} from '../../shared/screenV4AlphaFamily';
import {proposeV4AlphaComposite,type V4AlphaCompositeProposal} from '../../shared/screenV4AlphaComposite';
import {validateV4Spatial} from '../../shared/screenV4SpatialValidation';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {decodeScreenNativeDensityWebp} from './screenNativeDensityWebp';
import {embeddedScreenPng,screenPngWrapper,screenWrapperIntrinsicMatches,screenWrapperAlphaBounds,type ScreenPngWrapperDescriptor,MAX_EMBEDDED_PNG_WRAPPER} from './screenEmbeddedPng';
import {renderScreenProxy,screenGroupCrop,screenGroupIsUnclippedForProof,uploadPath} from './export';

const FILE=/^[a-f0-9-]{36}\.(?:png|webp|svg)$/,MAX_BYTES=20*1024*1024,MAX_PIXELS=1_048_576;
const digest=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');
interface SourceRead {path:string;bytes:Buffer;hash:string}
function readBoundedSource(dir:string,file:string):SourceRead{
 if(!FILE.test(file))throw Error('name');
 const key=uploadPath(dir,file);if(!key)throw Error('name');
 const realDir=fs.realpathSync(dir),expected=path.join(realDir,file);
 // Never follow final-name symlinks even when the target is inside root.
 if(path.resolve(fs.realpathSync(key))!==expected||fs.lstatSync(key).isSymbolicLink())throw Error('path');
 const fd=fs.openSync(expected,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const a=fs.fstatSync(fd);
  if(!a.isFile()||a.size<1||a.size>(file.endsWith('.svg')?MAX_EMBEDDED_PNG_WRAPPER:MAX_BYTES))throw Error('limit');
  const bytes=Buffer.alloc(a.size);let done=0;
  while(done<bytes.length){const got=fs.readSync(fd,bytes,done,bytes.length-done,done);if(!got)throw Error('short');done+=got;}
  const b=fs.fstatSync(fd),end=fs.lstatSync(expected);
  if(a.size!==b.size||a.mtimeMs!==b.mtimeMs||a.ctimeMs!==b.ctimeMs||end.dev!==b.dev||end.ino!==b.ino||!end.isFile())throw Error('changed');
  return {path:key,bytes,hash:digest(bytes)};
 } finally {fs.closeSync(fd);}
}
/** Reject touching/crossing an external contour even for legacy snapshots
 * where the rendering path has no explicit safe-margin clip. */
function rectInsideContour(l:Layer,contour:Pt[]):boolean{
 if(contour.length<3||contour.some(p=>p.length!==2||!p.every(Number.isFinite)))return false;
 const a=l.rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a),hw=l.width/2,hh=l.height/2;
 const world=(x:number,y:number):Pt=>[l.cx+c*x-s*y,l.cy+s*x+c*y];
 if(![[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].every(([x,y])=>pointInPolygon(...world(x,y),contour)))return false;
 const local=([x,y]:Pt):Pt=>[(x-l.cx)*c+(y-l.cy)*s,-(x-l.cx)*s+(y-l.cy)*c];
 const touches=(u:Pt,v:Pt)=>{
  // Liang-Barsky segment vs closed rectangle, including tangent contacts.
  let t0=0,t1=1;const dx=v[0]-u[0],dy=v[1]-u[1];
  for(const [p,q] of [[-dx,u[0]+hw],[dx,hw-u[0]],[-dy,u[1]+hh],[dy,hh-u[1]]]){
   if(Math.abs(p)<1e-12){if(q<0)return false;continue;}
   const t=q/p;if(p<0)t0=Math.max(t0,t);else t1=Math.min(t1,t);if(t0>t1)return false;
  }
  return true;
 };
 return !contour.some((p,i)=>touches(local(p),local(contour[(i+1)%contour.length])));
}

export interface V4NativeGroupOptions {maxSide?:number;maxNativeWork?:number;/** Render-work budget, not press capacity. */ maxDiagnosticColors?:number;/** Only the bounded positive raw alpha-family witness, skipping research-only composite and proxy hypotheses. */ alphaFamilyOnly?:boolean;maxPixels?:number}
type Proxy=Awaited<ReturnType<typeof renderScreenProxy>>;
type Method='alpha-family'|'alpha-composite';
export interface V4NativeGroupInkWitness {
 rgb:V2Rgb;nativeContributionPixels:number;/** Exact native pure anchors inside actual clip/plan. */ nativePurePixels:number;
 proxyContributionPixels:number;proxyPurePixels:number;proxyContributionMass:number;proxyPureMass:number;
}
export interface V4NativeGroupHypothesis {
 method:Method;palette:V2Rgb[];inkWitnesses:V4NativeGroupInkWitness[];
 maxAlphaError:number;maxPremultipliedError:number;meanPremultipliedError:number;maxContributionAlphaError:number;
 visibleDigitalHypothesisOnly:true;physicalInkCountCertified:false;
}
export interface V4NativeGroupDiagnostic {
 diagnosticOnly:true;canPrice:false;reason:'accepted'|'invalid-options'|'multi-layer'|'unsupported-layer'|'clip-or-crop'|'invalid-source'|
 'unsupported-native'|'dimension-mismatch'|'profile-unavailable'|'no-native-proof'|'reconstruction-mismatch'|'visibility-failed'|'source-changed'|'render-error';
 sourceHash?:string;nativeDimensions?:[number,number];proxyDimensions?:[number,number];
 nativeReasons?:{family:string;composite:string};proxyReasons?:{family:string;composite:string};
 trials:{method:Method;reason:string;inks?:V4NativeGroupInkWitness[]}[];
 hypotheses:V4NativeGroupHypothesis[];
}
function sameDimensions(a:Proxy,b:Proxy){return a.width===b.width&&a.height===b.height&&a.rgba.length===b.rgba.length;}
async function pixelsImage(data:Uint8Array|Uint8ClampedArray,w:number,h:number,wrapper?:ScreenPngWrapperDescriptor):Promise<Image>{
 const cv=createCanvas(w,h),ctx=cv.getContext('2d'),im=ctx.createImageData(w,h);im.data.set(data);ctx.putImageData(im,0,0);
 const png=cv.toBuffer('image/png');return loadImage(wrapper?screenPngWrapper(png,w,h,wrapper.crop):png);
}
function alphaDiff(a:Proxy,b:Proxy){
 let maxAlphaError=0,maxPremultipliedError=0,total=0,n=0;
 for(let p=0;p<a.rgba.length;p+=4){
  const aa=a.rgba[p+3],bb=b.rgba[p+3];maxAlphaError=Math.max(maxAlphaError,Math.abs(aa-bb));if(!aa&&!bb)continue;
  const e=Math.max(...[0,1,2].map(c=>Math.abs(a.rgba[p+c]*aa/255-b.rgba[p+c]*bb/255)));
  maxPremultipliedError=Math.max(maxPremultipliedError,e);total+=e;n++;
 }
 return {maxAlphaError,maxPremultipliedError,meanPremultipliedError:total/Math.max(1,n)};
}
/** Strict discrete-density witness. Original RGBA is used throughout: no
 * resampling or opaque endpoint inference. Fit a quantization interval for
 * each anchor independently, then require a single slope reconstructing every
 * assigned code exactly, repeated compact texels, and local opacity diversity.
 * This is a more restrictive alternative to the existing local regression,
 * intended for discrete repeated density ladders with wider texel spacing. */
export function inspectDiscreteNativeDensity(data:Uint8Array|Uint8ClampedArray,w:number,h:number,maxWork=30_000_000):V4AlphaFamilyProposal|undefined {
 const n=w*h;if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||n<1||n>524288||w<1||h<1||w>2048||h>2048||data.length!==n*4||!Number.isSafeInteger(maxWork)||maxWork<24*n||maxWork>64_000_000)return;
 const key=(p:number)=>((data[4*p]*256+data[4*p+1])*256+data[4*p+2])*256+data[4*p+3];
 const rgb=(k:number):V2Rgb=>[Math.floor(k/65536),(k>>8)&255,k&255];
 const codes=new Map<number,number>(),anchors=new Map<number,number>();
 for(let p=0;p<n;p++)if(data[4*p+3]){
  const k=key(p);codes.set(k,(codes.get(k)??0)+1);if(codes.size>512)return;
  if(k%256===255){const c=Math.floor(k/256);if(!anchors.has(c)){if(anchors.size>=8)return;anchors.set(c,anchors.size);}}
 }
 if(!anchors.size||codes.size===anchors.size)return;
 const palette=Array.from(anchors.keys(),rgb);
 // The two admissible fixed encodings are straight integer RGB and the
 // standard rounded premultiplied 8-bit compositor storage roundtrip.
 // Fit one route across all source codes, never a per-pixel tolerance.
 const fitCodes=(roundtrip:boolean)=>{
  const fits=palette.map(()=>({lo:.25,hi:1.10,levels:new Set<number>(),mass:0}));
  const decoded=new Map<number,{owner:number;darkness:number;isDensity:boolean;replayed:V2Rgb}>();
  const store=(p:number,a:number)=>roundtrip?Math.round(Math.round(p*a/255)*255/a):p;
  // Monotonic storage quantizer permits exact inversion to a finite
  // integer interval. Build each alpha table once; never infer a channel
  // by dividing raw RGB by alpha or widening its photometric error.
  const inverse=new Map<number,Int16Array>();
  const bounds=(a:number,q:number):[number,number]=>{
   if(!roundtrip)return [q,q];
   let b=inverse.get(a);if(!b){b=new Int16Array(512).fill(-1);for(let p=0;p<256;p++){const z=store(p,a);if(b[2*z]<0)b[2*z]=p;b[2*z+1]=p;}inverse.set(a,b);}
   return [b[2*q],b[2*q+1]];
  };
  for(const [k,count] of codes){
   const a=k%256,c=rgb(Math.floor(k/256)),direct=palette.flatMap((ink,j)=>ink.every((v,i)=>store(v,a)===c[i])?[j]:[]);
   if(direct.length>1)return;
   if(direct.length===1){const j=direct[0],ink=palette[j];decoded.set(k,{owner:j,darkness:0,isDensity:false,replayed:[store(ink[0],a),store(ink[1],a),store(ink[2],a)]});fits[j].mass+=count*a/255;continue;}
   if(a<24||a>248)return;
   const intervals=c.map(z=>bounds(a,z));if(intervals.some(([lo])=>lo<0))return;
   const possible:{j:number;lo:number;hi:number}[]=[];
   for(let j=0;j<palette.length;j++){
    const ink=palette[j],u=1-a/255;if(Math.max(...ink)<55)continue;
    let lo=.25,hi=1.10;
    for(let i=0;i<3;i++){
     const v=ink[i],[l,h]=intervals[i];if(!v){if(l!==0)lo=Infinity;continue;}
     // Exact latent Math.round(v*(1-s*u)) lies in [l,h]. Lower
     // slope bound is open; an inward epsilon excludes half ties.
     lo=Math.max(lo,(v-h-.5)/(v*u)+1e-10);hi=Math.min(hi,(v-l+.5)/(v*u));
    }
    if(lo<=hi)possible.push({j,lo,hi});
   }
   if(possible.length!==1)return;
   const {j,lo,hi}=possible[0],f=fits[j];f.lo=Math.max(f.lo,lo);f.hi=Math.min(f.hi,hi);if(f.lo>f.hi)return;
   f.levels.add(a);f.mass+=count*a/255;decoded.set(k,{owner:j,darkness:0,isDensity:true,replayed:[0,0,0]});
  }
  if(!fits.some(f=>f.levels.size))return;
  for(const f of fits)if(f.levels.size&&(f.levels.size<5||Math.max(...f.levels)-Math.min(...f.levels)<64))return;
  // A single slope fitted from all quantized intervals must replay every
  // original stored RGB code exactly along the selected encoding route.
  for(const [k,v] of decoded)if(v.isDensity){
   const a=k%256,c=rgb(Math.floor(k/256)),ink=palette[v.owner],f=fits[v.owner],s=(f.lo+f.hi)/2,t=1-s*(1-a/255);
   v.replayed=[store(Math.round(t*ink[0]),a),store(Math.round(t*ink[1]),a),store(Math.round(t*ink[2]),a)];if(c.some((z,i)=>v.replayed[i]!==z))return;v.darkness=Math.max(1,Math.round(255*(1-t)));
  }
  return {fits,decoded};
 };
 const model=fitCodes(false)??fitCodes(true);if(!model)return;
 const {fits,decoded}=model;
 const assignments=new Int16Array(n).fill(-1),density=new Uint8Array(n),predicted=new Uint8ClampedArray(data),queue=new Int32Array(n),visited=new Uint8Array(n);
 // Local grids are an independent coverage check, not fitting inputs.
 // 48-pixel cells support repeated texels up to 32px. Adjacent cells must
 // include pure ink and several distinct coverage levels.
 const size=48,cols=Math.ceil(w/size),rows=Math.ceil(h/size),cells=cols*rows;
 const local=new Uint16Array(cells*palette.length),parts=new Map<number,number>(),compactParts=new Map<number,number>();
 let straightPixels=0,densityPixels=0;
 const cell=(x:number,y:number,j:number)=>(Math.floor(y/size)*cols+Math.floor(x/size))*palette.length+j;
 for(let p=0;p<n;p++){const a=data[4*p+3];if(!a)continue;const v=decoded.get(key(p))!;assignments[p]=v.owner;density[p]=v.darkness;predicted.set(v.replayed,4*p);
  local[cell(p%w,Math.floor(p/w),v.owner)]|=(a===255?1:1<<(1+Math.min(11,Math.floor(a/22))));
  if(v.isDensity)densityPixels++;else straightPixels++;
 }
 if(densityPixels<128)return;
 // Require repeated connected equal-code components, neither broad fills
 // nor long single-shade strokes. Every density component borders another
 // alpha level of its own ink and has locally visible opaque support.
 for(let p=0;p<n;p++)if(density[p]&&!visited[p]){
  const k=key(p),j=assignments[p],alpha=data[4*p+3];let head=0,tail=1,x0=w,x1=-1,y0=h,y1=-1,attached=false;
  queue[0]=p;visited[p]=1;
  while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
   const visit=(r:number)=>{if(assignments[r]===j&&data[4*r+3]!==alpha)attached=true;if(!visited[r]&&density[r]&&key(r)===k){visited[r]=1;queue[tail++]=r;}};
   if(x)visit(q-1);if(x+1<w)visit(q+1);if(y)visit(q-w);if(y+1<h)visit(q+w);
   if(tail>1024||x1-x0>=32||y1-y0>=32)return;
  }
  const cw=x1-x0+1,ch=y1-y0+1;
  // The footprint may be clipped to a narrow strip at an ink boundary,
  // but a long authored line inside the ink remains an independent feature.
  if(!attached)return;
  if(Math.max(cw,ch)>4*Math.min(cw,ch)&&tail>=5){let boundary=0;for(let i=0;i<tail;i++){const q=queue[i],x=q%w,y=Math.floor(q/w);if(!x||!y||x+1===w||y+1===h||assignments[q-1]!==j||assignments[q+1]!==j||assignments[q-w]!==j||assignments[q+w]!==j)boundary++;}if(boundary<.9*Math.max(cw,ch))return;}else if(cw>=2&&ch>=2){compactParts.set(k,(compactParts.get(k)??0)+1);}
  const cx=Math.floor((x0+x1)/2/size),cy=Math.floor((y0+y1)/2/size);let bits=0;
  for(let yy=Math.max(0,cy-1);yy<=Math.min(rows-1,cy+1);yy++)for(let xx=Math.max(0,cx-1);xx<=Math.min(cols-1,cx+1);xx++)bits|=local[(yy*cols+xx)*palette.length+j];
  if(!(bits&1))return;let distinct=0;for(let b=1;b<13;b++)if(bits&(1<<b))distinct++;if(distinct<4)return;
  parts.set(k,(parts.get(k)??0)+1);
 }
 for(const [k,v] of decoded)if(v.isDensity&&((parts.get(k)??0)<3||(compactParts.get(k)??0)<3))return;
 const validation=validateV4Spatial(data,predicted,w,h);if(!validation.accepted)return;
 const total=fits.reduce((s,f)=>s+f.mass,0);if(!total)return;
 return {palette,predicted,assignments,density,coverage:fits.map(f=>100*f.mass/total),straightPixels,densityPixels,validation,physicalInkCountCertified:false};
}
/** Require original independent opaque geometry for every retained ink.
 * As in the native literal witness, an exact core is sufficient, but a
 * thin 3-texel line or compact 2x2 accent must have an adjacent contrasting
 * opaque pixel or transparency. Do not copy isolated raster-noise pixels
 * into automatic physical ink rows. */
function independentOpaqueAnchors(data:Uint8Array|Uint8ClampedArray,w:number,h:number,palette:V2Rgb[]):boolean{
 const keys=new Set(palette.map(c=>c[0]*65536+c[1]*256+c[2]));
 const k=(i:number)=>data[4*i]*65536+data[4*i+1]*256+data[4*i+2];
 const same=(i:number,c:number)=>data[4*i+3]===255&&k(i)===c;
 for(let y=0;y<h&&keys.size;y++)for(let x=0;x<w&&keys.size;x++){
  const i=y*w+x,o=4*i;if(data[o+3]!==255)continue;const c=k(i);if(!keys.has(c))continue;
  let core=x>0&&x+1<w&&y>0&&y+1<h;
  for(let dy=-1;dy<=1&&core;dy++)for(let dx=-1;dx<=1;dx++)if(!same(i+dx+dy*w,c)){core=false;break;}
  if(core){keys.delete(c);continue;}
  let line=x+1<w&&y+1<h&&same(i+1,c)&&same(i+w,c)&&same(i+w+1,c);
  if(!line)for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]])if(x-dx>=0&&x-dx<w&&x+dx>=0&&x+dx<w&&y-dy>=0&&y-dy<h&&y+dy>=0&&y+dy<h&&same(i-dx-dy*w,c)&&same(i+dx+dy*w,c)){line=true;break;}
  if(!line)continue;
  let contrast=false;
  for(let dy=-1;dy<=1&&!contrast;dy++)for(let dx=-1;dx<=1;dx++){
   if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;const q=4*(yy*w+xx);
   if(!data[q+3]||data[q+3]>=240&&Math.max(Math.abs(data[o]-data[q]),Math.abs(data[o+1]-data[q+1]),Math.abs(data[o+2]-data[q+2]))>=15){contrast=true;break;}
  }
  if(contrast)keys.delete(c);
 }
 return keys.size===0;
}
/** Compare native proof and actual composed proxy. Every source pure endpoint's support must survive the actual transform,
 * including contour/seam clipping and finite plan bounds. */
export async function inspectScreenV4NativeGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V4NativeGroupOptions={}):Promise<V4NativeGroupDiagnostic>{
 const out:V4NativeGroupDiagnostic={diagnosticOnly:true,canPrice:false,reason:'invalid-options',hypotheses:[],trials:[]};
 if(!options||typeof options!=='object')return out;
 const side=options.maxSide??512,maxColors=options.maxDiagnosticColors??8,maxWork=options.maxNativeWork,maxPixels=options.maxPixels??MAX_PIXELS,alphaOnly=options.alphaFamilyOnly??false;
 if(!Number.isInteger(side)||side<1||side>1024||!Number.isInteger(maxColors)||maxColors<1||maxColors>16||
 (maxWork!==undefined&&(!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>64_000_000))||!Number.isSafeInteger(maxPixels)||maxPixels<1||maxPixels>MAX_PIXELS||typeof alphaOnly!=='boolean')return out;
 // Immutable snapshot for async rendering; caller's object and any cache
 // owned by the production worker are never changed.
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 if(plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1){out.reason='multi-layer';return out;}
 const l=project.layers[plan.layerIndices[0]];
 if(product.id!==project.productId||product.version!==project.productVersion||!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file)){
  out.reason='unsupported-layer';return out;
 }
 const file=l.file,isWrapper=file.endsWith('.svg');
 let crop:ReturnType<typeof screenGroupCrop>,fullyPlaced=false;
 try{
  const piece=product.pieces.find(p=>p.id===l.pieceId);
  if(!piece||!Number.isFinite(l.width)||!Number.isFinite(l.height)||l.width<=0||l.height<=0||
   ![l.cx,l.cy,l.rotation,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||plan.x1<=plan.x0||plan.y1<=plan.y0){
   out.reason='clip-or-crop';return out;
  }
  crop=screenGroupCrop(product,project,plan);
  if(!crop&&!rectInsideContour(l,piece.contour)){out.reason='clip-or-crop';return out;}
  const b=layerExtent(l);
  // Flat products install the production clip even for wholly interior
  // groups. Only the strict alpha-only WebP / exact PNG-wrapper routes use the stronger
  // buffered whole-frame witness to regard that clip as non-intersecting.
  // PNG visibility semantics and the actual painter stay unchanged.
  const uncutStrictRaster=!!crop&&(file.endsWith('.webp')||isWrapper)&&alphaOnly&&screenGroupIsUnclippedForProof(product,project,plan,side);
  fullyPlaced=(!crop||uncutStrictRaster)&&plan.x0<=b.x0+1e-7&&plan.y0<=b.y0+1e-7&&plan.x1>=b.x1-1e-7&&plan.y1>=b.y1-1e-7;
 }catch{out.reason='clip-or-crop';return out;}
 if(isWrapper&&(!alphaOnly||!fullyPlaced||!screenGroupIsUnclippedForProof(product,project,plan,side))){out.reason='clip-or-crop';return out;}
 let source:SourceRead;
 try{source=readBoundedSource(uploadsDir,file);}catch{out.reason='invalid-source';return out;}
 out.sourceHash=source.hash;
 const isWebp=file.endsWith('.webp');
 const wrapper=isWrapper?embeddedScreenPng(source.bytes,maxPixels):undefined;
 if(isWrapper&&!wrapper){out.reason='unsupported-native';return out;}
 let raster:{data:Uint8Array|Uint8ClampedArray,width:number,height:number};
 if(isWebp){
  if(!alphaOnly){out.reason='unsupported-native';return out;}
  // New format route never guesses which native anchors survive clipping.
  if(!fullyPlaced){out.reason='clip-or-crop';return out;}
  const raw=await decodeScreenNativeDensityWebp(source.bytes,maxPixels);
  if(!raw){out.reason='unsupported-native';return out;}
  raster=raw;
 }else{
  const png=decodeScreenV4NativePng(wrapper?.bytes??source.bytes,{cropVisibleAlpha:false,maxPixels,maxSide:2048,maxInputBytes:MAX_BYTES});
  if(!png.ok||png.emptyVisible){out.reason='unsupported-native';return out;}
  if(png.profileUncalibrated){out.reason='profile-unavailable';return out;}
  raster=png;
 }
 const {data,width:w,height:h}=raster;
 out.nativeDimensions=[w,h];
 if(wrapper&&!screenWrapperAlphaBounds(wrapper,data,w,h)){out.reason='clip-or-crop';return out;}
 const imageW=wrapper?.crop?.width??w,imageH=wrapper?.crop?.height??h;
 if((l.srcWidthPx!==undefined&&l.srcWidthPx!==imageW)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==imageH)){
  out.reason='dimension-mismatch';return out;
 }
 // Geometry is checked on original texels, not a resampled thumbnail.
 // A source anchor entirely cut away cannot inherit visibility from
 // ringing at the clip boundary. Cache per-pixel answers, bounded by
 // native dimensions and explicit polygon-vertex work.
 const supportGeometry=new Int8Array(w*h).fill(-1),angle=l.rotation*Math.PI/180,cs=Math.cos(angle),sn=Math.sin(angle);
 const geomCost=5*(1+(crop?.inner.reduce((n,r)=>n+r.length,0)??0));let geomWork=0,geomExceeded=false;
 const visiblePure=(i:number)=>{
  if(fullyPlaced)return true;
  if(supportGeometry[i]>=0)return supportGeometry[i]===1;
  if((geomWork+=geomCost)>30_000_000){geomExceeded=true;return false;}
  const x=i%w,y=Math.floor(i/w);
  const pts=[[0,0],[1,0],[0,1],[1,1],[.5,.5]];
  const ok=pts.every(([dx,dy])=>{
   const u=((x+dx)/w-.5)*l.width,v=((y+dy)/h-.5)*l.height,X=l.cx+cs*u-sn*v,Y=l.cy+sn*u+cs*v;
   return X>=plan.x0-1e-8&&X<=plan.x1+1e-8&&Y>=plan.y0-1e-8&&Y<=plan.y1+1e-8&&
    (!crop||crop.inner.reduce((inside,ring)=>inside!==pointInPolygon(X,Y,ring),false));
  });
  supportGeometry[i]=Number(ok);return ok;
 };
 const work=maxWork===undefined?{}:{maxWork};
 const largeDiscrete=alphaOnly&&w*h>262144;
 let family:{reason:string;proposal?:V4AlphaFamilyProposal};
 if(isWebp||isWrapper){
  // The added format path is narrower than the PNG witness. Require the
  // existing strict discrete replay AND independent opaque source geometry.
  // For a small image, preserve the local rejection of coherent/ambiguous
  // structures, and require equality with an accepted local palette.
  // Reserve the existing discrete witness allowance before the second pass.
  const allowance=maxWork??30_000_000;
  const strict=inspectDiscreteNativeDensity(data,w,h,allowance);
  if(!strict||!independentOpaqueAnchors(data,w,h,strict.palette)){
   out.nativeReasons={family:'unexplained-visible',composite:isWrapper?'wrapper-strict-refusal':'webp-strict-refusal'};out.reason='no-native-proof';return out;
  }
  if(!largeDiscrete){
   const remaining=allowance-24*w*h;
   if(remaining<1){out.reason='no-native-proof';return out;}
   const local=proposeV4AlphaFamily(data,w,h,{maxWork:remaining});
   const keys=(pal:V2Rgb[])=>pal.map(c=>c.join(',')).sort().join(';');
   if(local.reason!=='unexplained-visible'&&(local.reason!=='accepted'||!local.proposal||keys(local.proposal.palette)!==keys(strict.palette))){
    out.nativeReasons={family:local.reason,composite:isWrapper?'wrapper-strict-refusal':'webp-strict-refusal'};out.reason='no-native-proof';return out;
   }
  }
  family={reason:'accepted',proposal:strict};
 }else{
  const localFamily=largeDiscrete?undefined:proposeV4AlphaFamily(data,w,h,work);
  // Reuse only the existing exact discrete native witness when the small
  // local-regression family could not explain visible RGB. Do not override
  // its explicit ambiguity, independent-structure, or budget failures.
  // Share the original native-work budget and keep composition replay,
  // source hash, visibility and all finalizer constraints unchanged.
  const remaining=(maxWork??30_000_000)-(localFamily?.work??0);
  const smallDiscrete=alphaOnly&&!largeDiscrete&&localFamily?.reason==='unexplained-visible'&&remaining>=24*w*h;
  const discrete=largeDiscrete?inspectDiscreteNativeDensity(data,w,h,maxWork):smallDiscrete?inspectDiscreteNativeDensity(data,w,h,remaining):undefined;
  family=largeDiscrete?{reason:discrete?'accepted' as const:'unexplained-visible' as const,proposal:discrete}:discrete?{reason:'accepted' as const,proposal:discrete}:localFamily!;
 }
 const composite=alphaOnly?undefined:proposeV4AlphaComposite(data,w,h,work);
 out.nativeReasons={family:family.reason,composite:composite?.reason??'not-run'};
 const tryModels:({method:'alpha-family';proposal:V4AlphaFamilyProposal}|{method:'alpha-composite';proposal:V4AlphaCompositeProposal})[]=[];
 if(family.reason==='accepted'&&family.proposal)tryModels.push({method:'alpha-family',proposal:family.proposal});
 if(composite&&(composite.reason==='accepted'||composite.reason==='straight-only')&&composite.proposal)tryModels.push({method:'alpha-composite',proposal:composite.proposal});
 if(!tryModels.length){out.reason='no-native-proof';return out;}
 const render=async(img:Image):Promise<Proxy>=>renderScreenProxy(product,project,plan,uploadsDir,undefined,side,{imageCache:new Map([[source.path,img]]),imageSmoothingEnabled:true});
 try {
  const img=await loadImage(source.bytes);
  if(img.width!==imageW||img.height!==imageH){out.reason='dimension-mismatch';return out;}
  const original=await render(img);out.proxyDimensions=[original.width,original.height];
  if(wrapper&&!await screenWrapperIntrinsicMatches(img,wrapper.bytes,w,h,wrapper.crop)){out.reason='reconstruction-mismatch';return out;}
  if(!alphaOnly)out.proxyReasons={family:proposeV4AlphaFamily(original.rgba,original.width,original.height,work).reason,
   composite:proposeV4AlphaComposite(original.rgba,original.width,original.height,work).reason};
  out.reason='reconstruction-mismatch';
  for(const model of tryModels){
   const {proposal:p,method}=model;
   if(p.palette.length>maxColors){out.trials.push({method,reason:'diagnostic-color-budget'});continue;}
   if(p.predicted.length!==data.length||p.predicted.some((v,i)=>i%4===3&&v!==data[i])){
    out.trials.push({method,reason:'native-alpha-mismatch'});continue;
   }
   const replay=await render(await pixelsImage(p.predicted,w,h,wrapper));
   if(!sameDimensions(original,replay)){out.trials.push({method,reason:'proxy-dimension-mismatch'});continue;}
   const errors=alphaDiff(original,replay);
   if(errors.maxAlphaError>1||errors.maxPremultipliedError>5||errors.meanPremultipliedError>2){
    out.trials.push({method,reason:'proxy-reconstruction-mismatch'});continue;
   }
   const inks:V4NativeGroupInkWitness[]=[],sumAlpha=new Uint16Array(original.width*original.height);
   let failed=false;
   for(let j=0;j<p.palette.length;j++){
    const color=p.palette[j],contribution=new Uint8ClampedArray(data.length),pure=new Uint8ClampedArray(data.length);
    let nativeContributionPixels=0,nativePurePixels=0;
    for(let i=0;i<w*h;i++){
     let amount=0,isPure=false;
     if(model.method==='alpha-family'){
      if(model.proposal.assignments[i]===j){amount=data[4*i+3];isPure=model.proposal.density[i]===0;}
     }else{
      const a=model.proposal.lowerAlpha[i],b=model.proposal.upperAlpha[i];
      if(model.proposal.lower[i]===j)amount+=255*a*(1-b);
      if(model.proposal.upper[i]===j)amount+=255*b;
      isPure=model.proposal.lower[i]===j&&model.proposal.upper[i]<0;
     }
     if(amount<.5)continue;
     const q=4*i;contribution.set([255,255,255,Math.round(amount)],q);nativeContributionPixels++;
     if(isPure&&data[q]===color[0]&&data[q+1]===color[1]&&data[q+2]===color[2]&&visiblePure(i)){
      pure.set([255,255,255,data[q+3]],q);nativePurePixels++;
     }
    }
    const a=await render(await pixelsImage(contribution,w,h,wrapper)),b=await render(await pixelsImage(pure,w,h,wrapper));
    if(!sameDimensions(original,a)||!sameDimensions(original,b)){failed=true;break;}
    let proxyContributionPixels=0,proxyPurePixels=0,proxyContributionMass=0,proxyPureMass=0;
    for(let i=3;i<a.rgba.length;i+=4){const x=a.rgba[i],y=b.rgba[i];sumAlpha[(i-3)/4]+=x;
     if(x)proxyContributionPixels++;if(y)proxyPurePixels++;proxyContributionMass+=x/255;proxyPureMass+=y/255;}
    inks.push({rgb:color,nativeContributionPixels,nativePurePixels,proxyContributionPixels,proxyPurePixels,proxyContributionMass,proxyPureMass});
    if(!nativePurePixels||!proxyPurePixels||!proxyContributionPixels)failed=true;
   }
   let maxContributionAlphaError=0;
   for(let i=0;i<sumAlpha.length;i++)maxContributionAlphaError=Math.max(maxContributionAlphaError,Math.abs(sumAlpha[i]-original.rgba[4*i+3]));
   if(failed||geomExceeded||maxContributionAlphaError>2+p.palette.length){
    out.reason='visibility-failed';out.trials.push({method,reason:'visibility-or-alpha-conservation',inks});continue;
   }
   out.trials.push({method,reason:'accepted',inks});
   out.hypotheses.push({method,palette:p.palette,inkWitnesses:inks,...errors,maxContributionAlphaError,visibleDigitalHypothesisOnly:true,physicalInkCountCertified:false});
  }
  // Detect source mutation after every async rendering/model computation.
  if(readBoundedSource(uploadsDir,file).hash!==source.hash){out.reason='source-changed';out.hypotheses=[];out.trials=out.trials.map(t=>({...t,reason:'source-changed'}));return out;}
  if(out.hypotheses.length)out.reason='accepted';
  return out;
 }catch{
  try{if(readBoundedSource(uploadsDir,file).hash!==source.hash){out.reason='source-changed';out.hypotheses=[];out.trials=out.trials.map(t=>({...t,reason:'source-changed'}));return out;}}catch{out.reason='source-changed';out.hypotheses=[];out.trials=out.trials.map(t=>({...t,reason:'source-changed'}));return out;}
  out.reason='render-error';out.hypotheses=[];return out;
 }
}
