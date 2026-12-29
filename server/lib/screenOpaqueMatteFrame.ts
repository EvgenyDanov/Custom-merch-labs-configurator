/** Verified geometric source-boundary witness for one completely visible,
 * rotated opaque raster. It changes no pixel, source palette, or placement.
 * The existing matte extractor may use the image boundary instead of the
 * axis-aligned transparent proxy frame. */
import path from 'node:path';
import fs from 'node:fs';
import {createCanvas,type Image} from '@napi-rs/canvas';
import {MAX_PRINT_UPLOAD_BYTES,MAX_PRINT_UPLOAD_PIXELS,MAX_PRINT_UPLOAD_SIDE,PRINT_UPLOAD_NAME} from '../../shared/printUpload';
import {preflightPrintRaster,sniffImage,webpPrintDimensions} from './printUpload';
import {proveOpaquePngAlpha} from './screenOpaquePngAlpha';
import {matchingUploadOpacityProof,type UploadOpacityProof} from './uploadOpacityProof';
import type {ScreenJob} from './screenQuote';
import type {Layer,Pt} from '../../shared/types';
import {layerExtent,sizeScale} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {screenGroupCrop,renderScreenProxy,type ScreenDecodedSourceInfo} from './export';
type Proxy=Awaited<ReturnType<typeof renderScreenProxy>>;
const sameBounds=(a:Pick<ScreenJob['plan'],'x0'|'x1'|'y0'|'y1'>,b:ReturnType<typeof layerExtent>)=>Math.abs(a.x0-b.x0)<1e-6&&Math.abs(a.x1-b.x1)<1e-6&&Math.abs(a.y0-b.y0)<1e-6&&Math.abs(a.y1-b.y1)<1e-6;
function inside(l:Layer,contour:Pt[]):boolean {
 if(contour.length<3||contour.length>4096||contour.some(p=>p.length!==2||!p.every(Number.isFinite)))return false;
 const a=l.rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a),hw=l.width/2,hh=l.height/2;
 const world=(x:number,y:number):Pt=>[l.cx+c*x-s*y,l.cy+s*x+c*y];
 if(![[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].every(([x,y])=>pointInPolygon(...world(x,y),contour)))return false;
 const local=([x,y]:Pt):Pt=>[(x-l.cx)*c+(y-l.cy)*s,-(x-l.cx)*s+(y-l.cy)*c];
 const touches=(u:Pt,v:Pt)=>{
  let t0=0,t1=1;const dx=v[0]-u[0],dy=v[1]-u[1];
  for(const [p,q] of [[-dx,u[0]+hw],[dx,hw-u[0]],[-dy,u[1]+hh],[dy,hh-u[1]]]){
   if(Math.abs(p)<1e-12){if(q<0)return false;continue;}
   const t=q/p;if(p<0)t0=Math.max(t0,t);else t1=Math.min(t1,t);if(t0>t1)return false;
  }
  return true;
 };
 return !contour.some((p,i)=>touches(local(p),local(contour[(i+1)%contour.length])));
}

function sourceFrameLayer(job:ScreenJob):Layer|undefined {
 const l=job.project.layers[0],plan=job.plan;
 if(job.options.technology!=='plastisol'||job.project.layers.length!==1||!l?.visible||l.type!=='image'||!l.file||!PRINT_UPLOAD_NAME.test(l.file)||!(/\.(?:jpg|png|webp)$/.test(l.file))||
  plan.layerIndices.length!==1||plan.layerIndices[0]!==0||plan.layerIds.length!==1||plan.layerIds[0]!==l.id||plan.pieceId!==l.pieceId||
  plan.effects?.length||plan.colorEffects?.length||l.application?.technique==='screen'&&(l.application.effects?.length||l.application.colorEffects?.length)||
  job.project.screenPrinting?.pieces?.[l.pieceId]?.effects?.length||
  ![l.cx,l.cy,l.width,l.height,l.rotation,l.srcWidthPx,l.srcHeightPx].every(Number.isFinite)||!l.srcWidthPx||!l.srcHeightPx||
  !Number.isSafeInteger(l.srcWidthPx)||!Number.isSafeInteger(l.srcHeightPx)||l.srcWidthPx<1||l.srcHeightPx<1||l.srcWidthPx>MAX_PRINT_UPLOAD_SIDE||l.srcHeightPx>MAX_PRINT_UPLOAD_SIDE||l.srcWidthPx*l.srcHeightPx>MAX_PRINT_UPLOAD_PIXELS||l.width<=0||l.height<=0||
  Math.abs(l.width/l.height-l.srcWidthPx/l.srcHeightPx)>1e-5||l.rotation%90===0||!sameBounds(plan,layerExtent(l)))return;
 const piece=job.product.pieces.find(p=>p.id===l.pieceId);
 if(!piece||!inside(l,piece.contour)||screenGroupCrop(job.product,job.project,plan))return;
 return l;
}

// Bounded structural read; never walk an untrusted chunk before its full
// declared payload and trailer have been checked against the file length.
function readAt(fd:number,pos:number,len:number,size:number):Buffer|undefined {
 if(!Number.isSafeInteger(pos)||!Number.isSafeInteger(len)||pos<0||len<1||pos+len>size)return;
 const b=Buffer.allocUnsafe(len);let done=0;
 while(done<len){const n=fs.readSync(fd,b,done,len-done,pos+done);if(!n)return;done+=n;}
 return b;
}
function staticNativePng(fd:number,size:number,w:number,h:number,intrinsic=false):boolean {
 const header=readAt(fd,0,33,size);if(!header||sniffImage(header)!=='png')return false;
 const dimensions=preflightPrintRaster(header,'png');
 if(!dimensions||dimensions.width!==w||dimensions.height!==h)return false;
 const depth=header[24],kind=header[25];
 if(intrinsic&&![0,2,3].includes(kind))return false;
 // Native renderer expresses alpha in 8-bit values. Do not certify a
 // higher-precision source whose fractional alpha may round to 255.
 if(kind===3||kind===0){if(![1,2,4,8].includes(depth))return false;}
 else if(depth!==8||![2,4,6].includes(kind))return false;
 if(header[26]!==0||header[27]!==0||header[28]>1)return false;
 let pos=8,count=0,seenData=false,closedData=false;
 while(pos<size){
  if(++count>16_384||size-pos<12)return false;
  const h=readAt(fd,pos,8,size);if(!h)return false;
  const len=h.readUInt32BE(0),type=h.toString('latin1',4,8);
  if(len>0x7fffffff||len>size-pos-12||!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type))return false;
  if(['acTL','fcTL','fdAT'].includes(type)||intrinsic&&type==='tRNS')return false;
  if(pos===8?(type!=='IHDR'||len!==13):type==='IHDR')return false;
  if(/^[A-Z]/.test(type)&&!['IHDR','PLTE','IDAT','IEND'].includes(type))return false;
  if(type==='IDAT'){if(closedData)return false;seenData=true;}
  else if(seenData)closedData=true;
  pos+=len+12;
  if(type==='IEND')return len===0&&seenData&&pos===size;
 }
 return false;
}
function staticNativeWebp(fd:number,size:number,w:number,h:number,intrinsic=false):boolean {
 // Reuse the canonical upload parser (RIFF padding, static frame and exact
 // dimensions). This temporary external Buffer is bounded by the existing
 // source byte ceiling and has no retained reference during native readback.
 const bytes=readAt(fd,0,size,size);
 if(!bytes||sniffImage(bytes)!=='webp')return false;
 const dimensions=webpPrintDimensions(bytes);
 if(dimensions.width!==w||dimensions.height!==h)return false;
 if(intrinsic){
  let vp8=0;
  // The canonical parser has already validated each RIFF chunk length.
  for(let pos=12;pos<bytes.length;){
   const type=bytes.toString('latin1',pos,pos+4),len=bytes.readUInt32LE(pos+4);
   if(type==='VP8L'||type==='ALPH'||type==='ANIM'||type==='ANMF'||type==='VP8X'&&(bytes[pos+8]&0x12))return false;
   if(type==='VP8 ')vp8++;
   pos+=8+len+(len&1);
  }
  if(vp8!==1)return false;
 }
 return true;
}
function intrinsicJpeg(fd:number,size:number,w:number,h:number):boolean {
 const sig=readAt(fd,0,3,size);if(!sig||sig[0]!==255||sig[1]!==216||sig[2]!==255)return false;
 // Cap total synchronous header-read work, not each marker separately.
 let pos=2,fill=0;
 for(let count=0;count<4096&&pos<size;count++){
  const first=readAt(fd,pos++,1,size);if(!first||first[0]!==255)return false;
  let m=readAt(fd,pos++,1,size);
  while(m&&m[0]===255){if(++fill>1024)return false;m=readAt(fd,pos++,1,size);}
  if(!m)return false;const marker=m[0];
  if(marker===0||marker===216||marker===217||marker===218)return false;
  if(marker===1||marker>=208&&marker<=215)continue;
  const length=readAt(fd,pos,2,size);if(!length)return false;const len=length.readUInt16BE(0);
  if(len<2||pos+len>size)return false;
  if(marker>=192&&marker<=207&&![196,200,204].includes(marker)){
   const sof=len>=8?readAt(fd,pos,8,size):undefined;
   return !!sof&&sof.readUInt16BE(3)===h&&sof.readUInt16BE(5)===w;
  }
  pos+=len;
 }
 return false;
}
function allNativeOpaque(image:Image):boolean {
 const canvas=createCanvas(image.width,image.height),ctx=canvas.getContext('2d',{willReadFrequently:true});
 ctx.imageSmoothingEnabled=false;ctx.drawImage(image,0,0);
 for(let y=0;y<image.height;y+=64){
  const d=ctx.getImageData(0,y,image.width,Math.min(64,image.height-y)).data;
  for(let i=3;i<d.length;i+=4)if(d[i]!==255)return false;
 }
 return true;
}
/** Native source opacity comes from the exact already loaded renderer Image,
 * with unchanged physical pixel dimensions. Neither transparent padding nor
 * a single native alpha=254 texel may disappear into the 512px sample and
 * masquerade as an opaque rectangle. JPEG's existing signature route is
 * unchanged for small images. Large images use only intrinsic format opacity
 * or a bounded streaming native alpha witness with successful primary-draw
 * dimensions, never a second full native decode. */
async function verifiedSourceFormat(file:string,decoded:ScreenDecodedSourceInfo,image:Image|undefined,streamDeadline:number,proof?:UploadOpacityProof,sourceSha?:string):Promise<boolean> {
 const kind=path.extname(file).slice(1),fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const before=fs.fstatSync(fd),size=before.size;
  if(!before.isFile()||size<3||size>MAX_PRINT_UPLOAD_BYTES)return false;
  let valid=false;
  if(kind==='jpg'){
   const header=readAt(fd,0,3,size);
   valid=image?!!header&&header[0]===255&&header[1]===216&&header[2]===255:intrinsicJpeg(fd,size,decoded.width,decoded.height);
  }else if(kind==='png'){
   if(image)valid=staticNativePng(fd,size,decoded.width,decoded.height)&&allNativeOpaque(image);
   else valid=staticNativePng(fd,size,decoded.width,decoded.height,true)||await proveOpaquePngAlpha(fd,size,decoded.width,decoded.height,streamDeadline);
  }
  else if(kind==='webp'){
   if(image)valid=staticNativeWebp(fd,size,decoded.width,decoded.height)&&allNativeOpaque(image);
   else {
    // Match exact worker-hashed bytes, verified frame dimensions and the
    // static source format. No alpha readback or decoded Image retention.
    const trusted=typeof sourceSha==='string'&&matchingUploadOpacityProof(proof,path.basename(file),decoded.width,decoded.height,size,sourceSha);
    valid=staticNativeWebp(fd,size,decoded.width,decoded.height,!trusted);
   }
  }
  if(!valid)return false;
  const after=fs.fstatSync(fd),end=fs.lstatSync(file);
  return end.isFile()&&!end.isSymbolicLink()&&before.ino===end.ino&&before.dev===end.dev&&before.size===end.size&&before.mtimeMs===end.mtimeMs&&before.ctimeMs===end.ctimeMs&&before.ino===after.ino&&before.dev===after.dev&&before.size===after.size&&before.mtimeMs===after.mtimeMs&&before.ctimeMs===after.ctimeMs;
 }catch{return false;}finally{fs.closeSync(fd);}
}

export async function verifiedOpaqueMatteFrame(job:ScreenJob,actual:Proxy,imageCache:Map<string,Image>,decodedSources?:ReadonlyMap<string,ScreenDecodedSourceInfo>,streamDeadline=Infinity,sourceSha?:string):Promise<number[]|undefined> {
 const l=sourceFrameLayer(job);if(!l)return;
 const sourcePath=path.join(job.uploadsDir,l.file!),small=l.srcWidthPx!*l.srcHeightPx!<=4_000_000;
 const image=small?imageCache.get(sourcePath):undefined,decoded=small?image:decodedSources?.get(sourcePath);
 if(!decoded||decoded.width!==l.srcWidthPx||decoded.height!==l.srcHeightPx)return;
 const {width:w,height:h,rgba:d}=actual,g=job.plan,scale=sizeScale(job.product,job.project.size),a=l.rotation*Math.PI/180,cs=Math.cos(a),sn=Math.sin(a);
 const k=Math.min(300/25.4*scale,512/Math.max(g.x1-g.x0,g.y1-g.y0));
 if(!Number.isFinite(k)||k<=0||Math.max(w,h)>512||w!==Math.max(1,Math.round((g.x1-g.x0)*k))||h!==Math.max(1,Math.round((g.y1-g.y0)*k))||
  d.length!==w*h*4)return;
 const frame:number[]=[],sides=[0,0,0,0];
 let opaqueInterior=0,nearBlackBoundary=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=y*w+x,alpha=d[4*p+3],dx=(x+.5)/k+g.x0-l.cx,dy=(y+.5)/k+g.y0-l.cy,
   X=dx*cs+dy*sn,Y=-dx*sn+dy*cs,
   edges=[(l.width/2-X)*k,(l.width/2+X)*k,(l.height/2-Y)*k,(l.height/2+Y)*k],edge=Math.min(...edges);
  if(edge>=1.5){if(alpha<248)return;opaqueInterior++;}
  else if(edge<=-1.5&&alpha>8)return;
  // The actual opaque support perimeter is one pixel wide. Transparent
  // antialiased fringe is left out. It is valid only after the geometric
  // rectangle's interior/exterior support check above.
  if(alpha>=248&&(x===0||x===w-1||y===0||y===h-1||d[(p-1)*4+3]<248||d[(p+1)*4+3]<248||d[(p-w)*4+3]<248||d[(p+w)*4+3]<248)){
   frame.push(p);sides[edges.indexOf(edge)]++;if(Math.max(d[4*p],d[4*p+1],d[4*p+2])<=12)nearBlackBoundary++;
  }
 }
 if(!opaqueInterior||frame.length<Math.min(w,h)||frame.length>8*(w+h)||sides.some(n=>n<12)||nearBlackBoundary<frame.length*.6)return;
 // Run the extra native opacity proof only after the actual composition's
 // inexpensive geometry and dark-perimeter witness has succeeded.
 if(!await verifiedSourceFormat(sourcePath,decoded,image,streamDeadline,job.opaqueUploadProof,sourceSha))return;
 return frame;
}
