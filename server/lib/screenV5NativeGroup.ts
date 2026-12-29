/** Offline-only V5 tiled diagnostics for a single source PNG placed in the actual
 * server composition. No pricing, worker/route integration or physical masks.
 * Native inference is never used if any source ink loses its pure visible support. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {loadImage,type Image} from '@napi-rs/canvas';
import {deflateSync} from 'node:zlib';
import type {DtfGroupPlan,Layer,Product,Project,Pt} from '../../shared/types';
import type {V2Rgb} from '../../shared/screenV2Regions';
import {layerExtent} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {proposeV4NativeTiles,type V4NativeTileEvidence} from '../../shared/screenV4NativeTiles';
import {performance} from 'node:perf_hooks';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {renderScreenProxy,screenGroupCrop,uploadPath} from './export';

const FILE=/^[a-f0-9-]{36}\.png$/,MAX_BYTES=20*1024*1024,MAX_PIXELS=8_388_608,MAX_SIDE=8192,MAX_TILES=32,MAX_WORK=512_000_000,MAX_REPLAY_PIXELS=100_000_000;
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
  if(!a.isFile()||a.size<1||a.size>MAX_BYTES)throw Error('limit');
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

export interface V5NativeGroupOptions {
 maxSide?:number;/** Native source limits, independent of the number of press stations. */
 maxNativePixels?:number;maxNativeWork?:number;maxTiles?:number;maxDiagnosticColors?:number;
 /** Bound native conversion/render cost: pixels x (one reconstruction + two masks per ink). */
 maxReplayPixels?:number;
}
type Proxy=Awaited<ReturnType<typeof renderScreenProxy>>;
export interface V5NativeGroupInkWitness {
 rgb:V2Rgb;nativeContributionPixels:number;nativePurePixels:number;proxyContributionPixels:number;
 proxyPurePixels:number;proxyContributionMass:number;proxyPureMass:number;
}
export interface V5NativeGroupHypothesis {
 method:'native-tiles';palette:V2Rgb[];inkWitnesses:V5NativeGroupInkWitness[];
 /** Source pigments whose complete support is separated from the actual clip by a conservative margin. */
 clippedInks?:{rgb:V2Rgb;separationMm:number;requiredMarginMm:number}[];
 maxAlphaError:number;maxPremultipliedError:number;meanPremultipliedError:number;maxContributionAlphaError:number;
 visibleDigitalHypothesisOnly:true;physicalInkCountCertified:false;
}
export interface V5NativeGroupDiagnostic {
 diagnosticOnly:true;canPrice:false;reason:'accepted'|'invalid-options'|'multi-layer'|'unsupported-layer'|'clip-or-crop'|'invalid-source'|
 'unsupported-native'|'dimension-mismatch'|'profile-unavailable'|'no-native-proof'|'resource-limit'|'reconstruction-mismatch'|'visibility-failed'|'source-changed'|'render-error';
 sourceHash?:string;nativeDimensions?:[number,number];proxyDimensions?:[number,number];
 nativeReason?:string;tileEvidence?:{coreSide:number;work:number;tiles:V4NativeTileEvidence[];overlapPixels?:number;haloIdentityPixels?:number;densityPixels?:number};
 elapsedMs:number;replayPixels?:number;inkWitnesses?:V5NativeGroupInkWitness[];hypotheses:V5NativeGroupHypothesis[];
}
const DEFAULTS={maxSide:512,maxNativePixels:MAX_PIXELS,maxNativeWork:256_000_000,maxTiles:MAX_TILES,maxDiagnosticColors:8,maxReplayPixels:MAX_REPLAY_PIXELS};
function optionsOf(o:V5NativeGroupOptions){
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!Object.hasOwn(DEFAULTS,k)))return;
 const v={...DEFAULTS,...o};
 for(const [x,max] of [[v.maxSide,1024],[v.maxNativePixels,MAX_PIXELS],[v.maxNativeWork,MAX_WORK],[v.maxTiles,MAX_TILES],[v.maxDiagnosticColors,16],[v.maxReplayPixels,MAX_REPLAY_PIXELS]])
  if(!Number.isSafeInteger(x)||x<1||x>max)return;
 return v;
}
function sameDimensions(a:Proxy,b:Proxy){return a.width===b.width&&a.height===b.height&&a.rgba.length===b.rgba.length;}
// A bounded replay encoder keeps source RGBA straight and avoids
// constructing whole-size Skia canvases just to encode masks. Masks are
// white grayscale+alpha with only 1 native byte per pixel held by caller.
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function pngChunk(type:string,data:Uint8Array){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);
 let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);
 b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;
}
function pixelsPng(data:Uint8Array|Uint8ClampedArray,w:number,h:number,alphaOnly=false):Buffer{
 const channels=alphaOnly?2:4,row=w*channels;
 if(data.length!==w*h*(alphaOnly?1:4))throw Error('replay dimensions');
 const scan=Buffer.alloc(h*(row+1));
 if(alphaOnly){for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const q=y*(row+1)+1+2*x;scan[q]=255;scan[q+1]=data[y*w+x];
 }}else{for(let y=0;y<h;y++)scan.set(data.subarray(y*row,(y+1)*row),y*(row+1)+1);}
 const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=alphaOnly?4:6;
 return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),pngChunk('IHDR',hdr),
  pngChunk('IDAT',deflateSync(scan,{level:1})),pngChunk('IEND',new Uint8Array(0))]);
}
function alphaDiff(a:Proxy,b:Proxy){
 let maxAlphaError=0,maxPremultipliedError=0,total=0,n=0;
 for(let p=0;p<a.rgba.length;p+=4){
  const aa=a.rgba[p+3],bb=b.rgba[p+3];maxAlphaError=Math.max(maxAlphaError,Math.abs(aa-bb));if(!aa&&!bb)continue;
  const e=Math.max(Math.abs(a.rgba[p]*aa-b.rgba[p]*bb),Math.abs(a.rgba[p+1]*aa-b.rgba[p+1]*bb),Math.abs(a.rgba[p+2]*aa-b.rgba[p+2]*bb))/255;
  maxPremultipliedError=Math.max(maxPremultipliedError,e);total+=e;n++;
 }
 return {maxAlphaError,maxPremultipliedError,meanPremultipliedError:total/Math.max(1,n)};
}
/** Tiled native proof is accepted only as a hypothesis about the digital source and
 * actual clipped placement. Independently authored RGBs can still have multiple
 * physical interpretations; no count is certified. No pricing, new dependencies,
 * worker/route entry points or source file changes. */
export async function inspectScreenV5NativeGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V5NativeGroupOptions={}):Promise<V5NativeGroupDiagnostic>{
 const started=performance.now(),out:V5NativeGroupDiagnostic={diagnosticOnly:true,canPrice:false,reason:'invalid-options',hypotheses:[],elapsedMs:0};
 const finish=(reason:V5NativeGroupDiagnostic['reason'])=>{out.reason=reason;out.elapsedMs=performance.now()-started;return out;};
 const o=optionsOf(options);if(!o)return finish('invalid-options');
 try{product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);}catch{return finish('unsupported-layer');}
 if(!Array.isArray(plan?.layerIndices)||!Array.isArray(plan?.layerIds)||!Array.isArray(project?.layers)||plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1)return finish('multi-layer');
 const l=project.layers[plan.layerIndices[0]];
 if(product.id!==project.productId||product.version!==project.productVersion||!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file))return finish('unsupported-layer');
 const file=l.file;
 let crop:ReturnType<typeof screenGroupCrop>,fullyPlaced=false;
 try{
  const piece=product.pieces.find(p=>p.id===l.pieceId);
  if(!piece||!Number.isFinite(l.width)||!Number.isFinite(l.height)||l.width<=0||l.height<=0||
   ![l.cx,l.cy,l.rotation,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||plan.x1<=plan.x0||plan.y1<=plan.y0)return finish('clip-or-crop');
  crop=screenGroupCrop(product,project,plan);
  if(!crop&&!rectInsideContour(l,piece.contour))return finish('clip-or-crop');
  const b=layerExtent(l);
  fullyPlaced=!crop&&plan.x0<=b.x0+1e-7&&plan.y0<=b.y0+1e-7&&plan.x1>=b.x1-1e-7&&plan.y1>=b.y1-1e-7;
 }catch{return finish('clip-or-crop');}
 let source:SourceRead;
 try{source=readBoundedSource(uploadsDir,file);}catch{return finish('invalid-source');}
 out.sourceHash=source.hash;
 const png=decodeScreenV4NativePng(source.bytes,{cropVisibleAlpha:false,maxPixels:o.maxNativePixels,maxSide:MAX_SIDE,maxInputBytes:MAX_BYTES});
 if(!png.ok||png.emptyVisible)return finish(!png.ok&&png.reason==='resource-limit'?'resource-limit':'unsupported-native');
 if(png.profileUncalibrated)return finish('profile-unavailable');
 const {data,width:w,height:h}=png,n=w*h;
 out.nativeDimensions=[w,h];
 if((l.srcWidthPx!==undefined&&l.srcWidthPx!==w)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==h))return finish('dimension-mismatch');
 // The grid is chosen by source dimensions only, never by a favorable palette.
 // The 768 option allows long-aspect sources to fit the 32-tile hard cap.
 const gridCount=(side:number)=>Math.ceil(w/side)*Math.ceil(h/side);
 const coreSide=gridCount(512)<=o.maxTiles?512:768;
 const result=proposeV4NativeTiles(data,w,h,{coreSide,halo:64,maxTiles:o.maxTiles,maxPixels:o.maxNativePixels,maxWork:o.maxNativeWork});
 const p=result.proposal;
 out.nativeReason=result.reason;
 out.tileEvidence={coreSide,work:result.work,tiles:result.tiles,...(p?{overlapPixels:p.overlapPixels,haloIdentityPixels:p.haloIdentityPixels,densityPixels:p.densityPixels}:{})};
 if(result.reason!=='accepted'||!p)return finish(result.reason==='resource-limit'||result.reason==='work-limit'?'resource-limit':'no-native-proof');
 out.replayPixels=n*(1+2*p.palette.length);
 if(p.palette.length>o.maxDiagnosticColors||out.replayPixels>o.maxReplayPixels)return finish('resource-limit');
 if(p.predicted.length!==data.length||p.assignments.length!==n)return finish('reconstruction-mismatch');
 for(let i=0;i<n;i++)if(p.predicted[4*i+3]!==data[4*i+3])return finish('reconstruction-mismatch');
 // Geometry is checked on original texels: neither clipped-away anchors nor
 // ringing at a seam constitute genuine support. No unbounded polygon work.
 const angle=l.rotation*Math.PI/180,cs=Math.cos(angle),sn=Math.sin(angle);
 const geomCost=5*(1+(crop?.inner.reduce((sum,r)=>sum+r.length,0)??0));let geomWork=0,geomExceeded=false;
 const visiblePure=(i:number)=>{
  if(fullyPlaced)return true;
  if((geomWork+=geomCost)>30_000_000){geomExceeded=true;return false;}
  const x=i%w,y=Math.floor(i/w);
  for(const [dx,dy] of [[0,0],[1,0],[0,1],[1,1],[.5,.5]]){
   const u=((x+dx)/w-.5)*l.width,v=((y+dy)/h-.5)*l.height,X=l.cx+cs*u-sn*v,Y=l.cy+sn*u+cs*v;
   if(!(X>=plan.x0-1e-8&&X<=plan.x1+1e-8&&Y>=plan.y0-1e-8&&Y<=plan.y1+1e-8&&
    (!crop||crop.inner.reduce((inside,ring)=>inside!==pointInPolygon(X,Y,ring),false))))return false;
  }
  return true;
 };
 const render=async(img:Image):Promise<Proxy>=>renderScreenProxy(product,project,plan,uploadsDir,undefined,o.maxSide,{imageCache:new Map([[source.path,img]]),imageSmoothingEnabled:true});
 let tempDir:string|undefined;
 // The ordinary renderer deliberately limits its decoded image cache to 4 MP.
 // It already supports larger *uncached* PNGs. For this offline-only path, use
 // the same renderer's uncached branch on an isolated private temporary copy;
 // no production bound, user source or drawing transform is changed.
 const renderBytes=async(bytes:Buffer):Promise<Proxy>=>{
  if(bytes.length>MAX_BYTES)throw Error('replay size');
  if(n<=4_000_000){const img=await loadImage(bytes);if(img.width!==w||img.height!==h)throw Error('replay dimensions');return render(img);}
  tempDir??=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-native-'));
  fs.writeFileSync(path.join(tempDir,file),bytes,{mode:0o600});
  return renderScreenProxy(product,project,plan,tempDir,undefined,o.maxSide,{imageSmoothingEnabled:true});
 };
 const unchanged=()=>{try{return readBoundedSource(uploadsDir,file).hash===source.hash;}catch{return false;}};
 const afterRender=(reason:V5NativeGroupDiagnostic['reason'])=>{if(!unchanged()){out.hypotheses=[];return finish('source-changed');}return finish(reason);};
 try{
  const original=await renderBytes(source.bytes);out.proxyDimensions=[original.width,original.height];
  const replay=await renderBytes(pixelsPng(p.predicted,w,h));
  if(!sameDimensions(original,replay))return afterRender('reconstruction-mismatch');
  const errors=alphaDiff(original,replay);
  if(errors.maxAlphaError>1||errors.maxPremultipliedError>5||errors.meanPremultipliedError>2)return afterRender('reconstruction-mismatch');
  const inks:V5NativeGroupInkWitness[]=[],clippedInks:NonNullable<V5NativeGroupHypothesis['clippedInks']>=[],sumAlpha=new Uint16Array(original.width*original.height);
  // Reuse a single mask buffer across all passes; no palette-sized native allocation.
  const mask=new Uint8Array(n);
  // Restrict elimination to the simple, provably separated bounding-rectangle
  // case. Never infer absence solely from a downsampled zero. For rotated layers
  // transform the entire native support box's corners; for concave/holey clips
  // use the conservative enclosing box, never prune from a hole or narrow notch.
  const clipBounds={x0:plan.x0,x1:plan.x1,y0:plan.y0,y1:plan.y1};
  if(crop&&crop.inner.length){let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
   for(const ring of crop.inner)for(const [x,y] of ring){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
   clipBounds.x0=Math.max(clipBounds.x0,minX);clipBounds.x1=Math.min(clipBounds.x1,maxX);clipBounds.y0=Math.max(clipBounds.y0,minY);clipBounds.y1=Math.min(clipBounds.y1,maxY);
  }
  // Require clearance covering both a wide source-pixel support footprint
  // and a wide output filter footprint. Output pixels already exceed the
  // physical full-resolution export footprint; this is a conservative digital
  // diagnostic, not a physical mask claim. Actual zero contribution is a
  // second independent necessary condition before omission.
  const requiredMarginMm=8*(Math.hypot(l.width/w,l.height/h)+Math.hypot((plan.x1-plan.x0)/Math.max(1,original.width),(plan.y1-plan.y0)/Math.max(1,original.height)));
  const separated=(x0:number,y0:number,x1:number,y1:number)=>{
   if(!(x1>x0&&y1>y0&&clipBoundsFinite()))return 0;
   const xs:number[]=[],ys:number[]=[];
   for(const [x,y] of [[x0,y0],[x1,y0],[x0,y1],[x1,y1]]){
    const u=(x/w-.5)*l.width,v=(y/h-.5)*l.height;
    xs.push(l.cx+cs*u-sn*v);ys.push(l.cy+sn*u+cs*v);
   }
   return Math.max(clipBounds.x0-Math.max(...xs),Math.min(...xs)-clipBounds.x1,clipBounds.y0-Math.max(...ys),Math.min(...ys)-clipBounds.y1);
  };
  const clipBoundsFinite=()=>Object.values(clipBounds).every(Number.isFinite)&&clipBounds.x1>clipBounds.x0&&clipBounds.y1>clipBounds.y0;
  for(let j=0;j<p.palette.length;j++){
   const color=p.palette[j];let nativeContributionPixels=0,nativePurePixels=0,x0=w,y0=h,x1=0,y1=0;
   mask.fill(0);
   for(let i=0;i<n;i++)if(p.assignments[i]===j){
    const q=4*i,a=data[q+3];if(!a)continue;
    mask[i]=a;nativeContributionPixels++;
    const x=i%w,y=Math.floor(i/w);x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);
   }
   const a=await renderBytes(pixelsPng(mask,w,h,true));
   if(!sameDimensions(original,a))return afterRender('reconstruction-mismatch');
   mask.fill(0);
   for(let i=0;i<n;i++)if(p.assignments[i]===j){
    const q=4*i,alpha=data[q+3];
    // A fitted density color is not pure. The observed original straight RGB
    // must equal the assigned raw pigment and survive the actual geometry.
    if(alpha&&data[q]===color[0]&&data[q+1]===color[1]&&data[q+2]===color[2]&&visiblePure(i)){
     mask[i]=alpha;nativePurePixels++;
    }
   }
   const b=await renderBytes(pixelsPng(mask,w,h,true));
   if(!sameDimensions(original,b))return afterRender('reconstruction-mismatch');
   let proxyContributionPixels=0,proxyPurePixels=0,proxyContributionMass=0,proxyPureMass=0;
   for(let i=3;i<a.rgba.length;i+=4){const x=a.rgba[i],y=b.rgba[i];sumAlpha[(i-3)/4]+=x;
    if(x)proxyContributionPixels++;if(y)proxyPurePixels++;proxyContributionMass+=x/255;proxyPureMass+=y/255;}
   inks.push({rgb:color,nativeContributionPixels,nativePurePixels,proxyContributionPixels,proxyPurePixels,proxyContributionMass,proxyPureMass});
   if(!nativePurePixels&&!proxyPurePixels&&!proxyContributionPixels&&nativeContributionPixels){
    const separationMm=separated(x0,y0,x1,y1);
    if(separationMm>requiredMarginMm)clippedInks.push({rgb:color,separationMm,requiredMarginMm});
   }
  }
  out.inkWitnesses=inks;
  let maxContributionAlphaError=0;
  for(let i=0;i<sumAlpha.length;i++)maxContributionAlphaError=Math.max(maxContributionAlphaError,Math.abs(sumAlpha[i]-original.rgba[4*i+3]));
  const visibleInks=inks.filter(k=>!clippedInks.some(c=>c.rgb===k.rgb));
  if(geomExceeded||!visibleInks.length||visibleInks.some(k=>!k.nativePurePixels||!k.proxyPurePixels||!k.proxyContributionPixels)||maxContributionAlphaError>2+p.palette.length)return afterRender('visibility-failed');
  out.hypotheses.push({method:'native-tiles',palette:visibleInks.map(i=>i.rgb),inkWitnesses:visibleInks,...(clippedInks.length?{clippedInks}:{}),...errors,maxContributionAlphaError,visibleDigitalHypothesisOnly:true,physicalInkCountCertified:false});
  return afterRender('accepted');
 }catch{return afterRender('render-error');}finally{if(tempDir)fs.rmSync(tempDir,{recursive:true,force:true});}
}
