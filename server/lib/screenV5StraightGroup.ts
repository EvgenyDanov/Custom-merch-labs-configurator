/** Lightweight exact-source route for fully placed lossless raster with a small literal
 * palette and an opaque native witness for every source RGB. Pack three
 * disjoint contribution planes into one RGB render, preserving source alpha.
 * No fitting, quantization, equipment limit or physical film claim. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
import type {DtfGroupPlan,Layer,Product,Project,Pt} from '../../shared/types';
import type {V2Rgb} from '../../shared/screenV2Regions';
import {layerExtent,sizeScale} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {webpPrintDimensions} from './printUpload';
import {embeddedScreenPng,screenPngWrapper,screenWrapperIntrinsicMatches,screenWrapperAlphaBounds,MAX_EMBEDDED_PNG_WRAPPER} from './screenEmbeddedPng';
import {renderScreenProxy,screenGroupIsUnclippedForProof} from './export';

const FILE=/^[a-f0-9-]{36}\.(?:png|webp|svg)$/,MAX_BYTES=20*1024*1024,MAX_PIXELS=8_388_608;
interface Source {bytes:Buffer;hash:string}
function readSource(dir:string,file:string):Source {
 if(!FILE.test(file))throw Error('name');
 const root=fs.realpathSync(dir),p=path.join(root,file),entry=fs.lstatSync(p);
 if(!entry.isFile()||entry.isSymbolicLink()||fs.realpathSync(p)!==p||entry.size<1||entry.size>(file.endsWith('.svg')?MAX_EMBEDDED_PNG_WRAPPER:MAX_BYTES))throw Error('path');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const a=fs.fstatSync(fd);
  if(a.ino!==entry.ino||a.dev!==entry.dev||a.size!==entry.size)throw Error('changed');
  const bytes=Buffer.alloc(a.size);let n=0;while(n<bytes.length){const got=fs.readSync(fd,bytes,n,bytes.length-n,n);if(!got)throw Error('source');n+=got;}
  const b=fs.fstatSync(fd),end=fs.lstatSync(p);
  if(a.size!==b.size||a.ctimeMs!==b.ctimeMs||a.mtimeMs!==b.mtimeMs||end.dev!==b.dev||end.ino!==b.ino||end.ctimeMs!==b.ctimeMs||end.size!==b.size)throw Error('changed');
  return {bytes,hash:createHash('sha256').update(bytes).digest('hex')};
 }finally{fs.closeSync(fd);}
}
/** Only static VP8L with no profile/orientation metadata and binary alpha.
 * An opaque pixel has exactly its canonical decoded RGB; the RGB hidden
 * under alpha=0 is irrelevant to all contributions. Partial alpha can
 * lose unassociated channel precision in the renderer and is not certified.
 * Structural checks precede any allocation. The later exact contribution
 * replay and source digest are still required, just as for PNG. */
export async function decodeBinaryLosslessWebp(bytes:Buffer,maxPixels:number):Promise<{data:Uint8Array;width:number;height:number;emptyVisible:boolean;image:Image}|undefined>{
 try{
  const {width,height}=webpPrintDimensions(bytes);
  if(width>8192||height>8192||width*height>Math.min(maxPixels,1048576))return;
  let frames=0;
  for(let pos=12;pos<bytes.length;){
   const type=bytes.toString('latin1',pos,pos+4),length=bytes.readUInt32LE(pos+4);
   if(type==='VP8L')frames++;
   else if(type==='VP8X'){
    // Only the optional alpha flag, already structurally validated.
    if(bytes[pos+8]&~0x10)return;
   }else return; // No loss, animation, color profile or orientation metadata.
   pos+=8+length+(length&1);
  }
  if(frames!==1)return;
  const image=await loadImage(bytes);
  if(image.width!==width||image.height!==height)return;
  const canvas=createCanvas(width,height),ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingEnabled=false;ctx.drawImage(image,0,0);
  const rgba=ctx.getImageData(0,0,width,height).data;
  let visible=false;
  for(let i=3;i<rgba.length;i+=4){if(rgba[i]!==0&&rgba[i]!==255)return;if(rgba[i]===255)visible=true;}
  return {data:new Uint8Array(rgba.buffer,rgba.byteOffset,rgba.byteLength),width,height,emptyVisible:!visible,image};
 }catch{return;}
}
export function inside(l:Layer,contour:Pt[]):boolean {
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
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(type:string,data:Uint8Array){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);
 let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;
}
const rgb=(key:number):V2Rgb=>[key>>16,(key>>8)&255,key&255];
const key=(d:Uint8Array,i:number)=>d[i]*65536+d[i+1]*256+d[i+2];
interface Witness {rgb:V2Rgb;nativePixels:number;nativeOpaquePixels:number;nativeIndependent:boolean;nativeMass:number;proxyPositivePixels:number;proxyOpaquePositivePixels:number;proxyMass:number}
export interface V5StraightGroupDiagnostic {
 diagnosticOnly:true;canPrice:false;physicalInkCountCertified:false;
 reason:'accepted'|'invalid-options'|'multi-layer'|'unsupported-layer'|'clip-or-crop'|'invalid-source'|'unsupported-native'|'dimension-mismatch'|'profile-unavailable'|'palette-limit'|'partial-only-color'|'ambiguous-edge-color'|'no-independent-geometry'|'empty-source'|'visibility-failed'|'reconstruction-mismatch'|'source-changed'|'resource-limit'|'render-error';
 sourceHash?:string;nativeDimensions?:[number,number];proxyDimensions?:[number,number];
 palette:V2Rgb[];witnesses:Witness[];renderPasses:number;elapsedMs:number;maxAlphaError?:number;maxPremultipliedError?:number;meanPremultipliedError?:number;
}
export async function inspectScreenV5StraightGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:{maxSide?:number;maxColors?:number;maxPixels?:number;binaryAlphaOnly?:boolean;coherentSourceKeys?:readonly string[]}={}):Promise<V5StraightGroupDiagnostic>{
 const start=performance.now(),out:V5StraightGroupDiagnostic={diagnosticOnly:true,canPrice:false,physicalInkCountCertified:false,reason:'invalid-options',palette:[],witnesses:[],renderPasses:0,elapsedMs:0};
 const finish=(reason:V5StraightGroupDiagnostic['reason'])=>{out.reason=reason;out.elapsedMs=performance.now()-start;return out;};
 if(!options||typeof options!=='object')return out;
 const maxSide=options.maxSide??512,maxColors=options.maxColors??16,maxPixels=options.maxPixels??MAX_PIXELS;
 if(!Number.isInteger(maxSide)||maxSide<64||maxSide>1024||!Number.isInteger(maxColors)||maxColors<1||maxColors>16||!Number.isSafeInteger(maxPixels)||maxPixels<1||maxPixels>MAX_PIXELS)return out;
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 if(plan.layerIds.length!==1||plan.layerIndices.length!==1||project.layers.filter(l=>l.visible).length!==1)return finish('multi-layer');
 const l=project.layers[plan.layerIndices[0]];
 if(product.id!==project.productId||product.version!==project.productVersion||!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file))return finish('unsupported-layer');
 const file=l.file,isWrapper=file.endsWith('.svg');
 try{
  const piece=product.pieces.find(p=>p.id===l.pieceId),b=layerExtent(l);
  if(!piece||![l.cx,l.cy,l.rotation,l.width,l.height,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||l.width<=0||l.height<=0||!inside(l,piece.contour)||
    plan.x0>b.x0+1e-7||plan.x1<b.x1-1e-7||plan.y0>b.y0+1e-7||plan.y1<b.y1-1e-7||!screenGroupIsUnclippedForProof(product,project,plan,maxSide))return finish('clip-or-crop');
 }catch{return finish('clip-or-crop');}
 let source:Source;try{source=readSource(uploadsDir,file);}catch{return finish('invalid-source');}
 out.sourceHash=source.hash;
 let raster:{data:Uint8Array;width:number;height:number;emptyVisible:boolean};
 let nativeImage:Image|undefined;
 const wrapper=isWrapper?embeddedScreenPng(source.bytes,maxPixels):undefined;
 if(isWrapper&&!wrapper)return finish('unsupported-native');
 if(file.endsWith('.webp')){
  const webp=await decodeBinaryLosslessWebp(source.bytes,maxPixels);
  if(!webp)return finish('unsupported-native');
  raster=webp;nativeImage=webp.image;
 }else{
  const png=decodeScreenV4NativePng(wrapper?.bytes??source.bytes,{maxPixels,maxSide:8192,maxInputBytes:MAX_BYTES,allowRgbColorKey:true,allowAdam7:true});
  if(!png.ok)return finish(png.reason==='resource-limit'?'resource-limit':'unsupported-native');
  if(png.profileUncalibrated)return finish('profile-unavailable');
  raster=png;
 }
 if(raster.emptyVisible)return finish('empty-source');
 const {data,width:w,height:h}=raster;out.nativeDimensions=[w,h];
 if(wrapper&&!screenWrapperAlphaBounds(wrapper,data,w,h))return finish('clip-or-crop');
 if(wrapper?.crop&&options.coherentSourceKeys)return finish('invalid-options');
 const imageW=wrapper?.crop?.width??w,imageH=wrapper?.crop?.height??h;
 if((l.srcWidthPx!==undefined&&l.srcWidthPx!==imageW)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==imageH))return finish('dimension-mismatch');
 const lookup=new Map<number,number>(),stats:Witness[]=[];
 for(let i=0;i<data.length;i+=4){
  const a=data[i+3];if(!a)continue;if(options.binaryAlphaOnly&&a!==255)return finish('partial-only-color');const k=key(data,i);let j=lookup.get(k);
  if(j===undefined){if(stats.length>=maxColors)return finish('palette-limit');j=stats.length;lookup.set(k,j);stats.push({rgb:rgb(k),nativePixels:0,nativeOpaquePixels:0,nativeIndependent:false,nativeMass:0,proxyPositivePixels:0,proxyOpaquePositivePixels:0,proxyMass:0});}
  const p=stats[j];p.nativePixels++;p.nativeMass+=a/255;if(a===255)p.nativeOpaquePixels++;
 }
 // Optional strict large-source rescue: literal colors must be EXACTLY
 // the already detected unresolved palette. It is not a new inference
 // or merging route. Require every source paint to have predominantly
 // solid native geometry and at least one resolvable fully opaque square
 // spanning 2 mm in both print axes, not a few chance halftone-dot pixels.
 // The 2 mm square is a conservative positive scope restriction, not a
 // rule for deciding that small true accents are absent.
 if(options.coherentSourceKeys){
  const wanted=[...options.coherentSourceKeys].sort().join(','),found=stats.map(p=>'#'+p.rgb.map(v=>v.toString(16).padStart(2,'0')).join('')).sort().join(',');
  if(wanted!==found)return finish('palette-limit');
  if(!options.binaryAlphaOnly)return finish('invalid-options');
  const scale=sizeScale(product,project.size);
  const side=Math.max(3,Math.ceil(2*Math.max(w/(l.width*scale),h/(l.height*scale))));
  if(!Number.isSafeInteger(side)||side>Math.min(w,h))return finish('no-independent-geometry');
  const row=new Uint16Array(w+1),core=new Uint32Array(stats.length),square=new Uint16Array(stats.length);
  const sameRgb=(i:number,color:number)=>data[4*i+3]===255&&key(data,4*i)===color;
  for(let y=0;y<h;y++){
   let previousDiagonal=0;
   for(let x=0;x<w;x++){
    const i=y*w+x,oldUp=row[x+1],a=data[4*i+3];
    if(a!==255){row[x+1]=0;previousDiagonal=oldUp;continue;}
    const color=key(data,4*i),j=lookup.get(color)!;
    row[x+1]=1;
    if(x>0&&y>0&&sameRgb(i-1,color)&&sameRgb(i-w,color)&&sameRgb(i-w-1,color))row[x+1]=1+Math.min(row[x],oldUp,previousDiagonal);
    previousDiagonal=oldUp;
    square[j]=Math.max(square[j],row[x+1]);
    // A native 3x3 homogeneous core is the smallest positive solid
    // witness. Require it for a majority of each independent paint,
    // alongside the physical-size square. No threshold on hue/deltaE.
    if(x>0&&x+1<w&&y>0&&y+1<h&&sameRgb(i-1,color)&&sameRgb(i+1,color)&&sameRgb(i-w,color)&&sameRgb(i+w,color)&&sameRgb(i-w-1,color)&&sameRgb(i-w+1,color)&&sameRgb(i+w-1,color)&&sameRgb(i+w+1,color))core[j]++;
   }
  }
  if(stats.some((p,j)=>square[j]<side||core[j]*2<p.nativeOpaquePixels))return finish('no-independent-geometry');
 }
 // No partial-only color may be guessed as an independent ink; route to the
 // alpha-family/other algorithm instead. Every retained RGB has a real opaque sample.
 if(stats.some(p=>p.nativeOpaquePixels===0))return finish('partial-only-color');
 // Finite RGB does not establish a finite physical palette: quantized
 // antialias, halftone and overprint may have broad exact plateaus. Do not
 // promote a plausible global intermediate by 3x3 core alone. This is a
 // veto, not a merge: every visible native RGB remains intact and the
 // ordinary estimator handles ambiguity. Fixed byte and sRGB-linear
 // display chords plus the channel-multiply hypothesis, never tuned to
 // the press capacity or artwork. Endpoints must be distinct.
 const lin=(v:number)=>v<=10.31475?v/3294.6:((v+14.025)/269.025)**2.4;
 const encode=(v:number)=>255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055);
 const distance=(a:V2Rgb,b:V2Rgb)=>Math.max(...a.map((v,k)=>Math.abs(v-b[k])));
 const chord=(p:V2Rgb,a:V2Rgb,b:V2Rgb,linear:boolean)=>{
  const x=linear?a.map(lin):a,y=linear?b.map(lin):b,q=linear?p.map(lin):p,v=y.map((c,k)=>c-x[k]),den=v.reduce((n,c)=>n+c*c,0);
  if(!den)return false;const t=v.reduce((n,c,k)=>n+c*(q[k]-x[k]),0)/den;
  if(t<=.02||t>=.98)return false;
  return Math.max(...p.map((c,k)=>Math.abs(c-(linear?encode(x[k]+t*v[k]):x[k]+t*v[k]))))<=3;
 };
 for(let j=0;j<stats.length;j++)for(let ai=0;ai<stats.length;ai++)for(let bi=ai+1;bi<stats.length;bi++){
  if(ai===j||bi===j)continue;const p=stats[j].rgb,a=stats[ai].rgb,b=stats[bi].rgb;
  if(distance(a,b)<=6||distance(p,a)<=3||distance(p,b)<=3)continue;
  if(chord(p,a,b,false)||chord(p,a,b,true))return finish('ambiguous-edge-color');
  const multiply=a.map((c,k)=>c*b[k]/255);
  if(Math.max(...p.map((c,k)=>Math.abs(c-multiply[k])))<=3)return finish('ambiguous-edge-color');
 }
 // Opaque anchor and independent local geometry for EVERY literal color.
 // Exact 3x3 interiors establish broad/compact ink. A narrow or subpixel
 // accent has a resolved exact native centerline (or 2x2 block) and a
 // contrasting adjacent opaque color or transparency. Do not turn lone
 // corrupted/noisy pixels or an almost indistinguishable edge into a price.
 const remaining=new Set(stats.map((_,j)=>j));
 const same=(q:number,k:number)=>data[4*q+3]===255&&key(data,4*q)===k;
 for(let y=0;y<h&&remaining.size;y++)for(let x=0;x<w&&remaining.size;x++){
  const i=4*(y*w+x);if(data[i+3]!==255)continue;const k=key(data,i),j=lookup.get(k)!;if(!remaining.has(j))continue;const p=stats[j].rgb,q=y*w+x;
  let core=x>0&&x+1<w&&y>0&&y+1<h;
  for(let dy=-1;dy<=1&&core;dy++)for(let dx=-1;dx<=1;dx++)if(!same(q+dy*w+dx,k)){core=false;break;}
  if(core){stats[j].nativeIndependent=true;remaining.delete(j);continue;}
  let line=false,contrast=false;
  for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
   if(x-dx>=0&&x-dx<w&&x+dx>=0&&x+dx<w&&y-dy>=0&&y-dy<h&&y+dy>=0&&y+dy<h&&same(q-dx-dy*w,k)&&same(q+dx+dy*w,k))line=true;
  }
  if(!line&&x+1<w&&y+1<h&&same(q+1,k)&&same(q+w,k)&&same(q+w+1,k))line=true;
  if(!line)continue;
  for(let dy=-1;dy<=1&&!contrast;dy++)for(let dx=-1;dx<=1;dx++){
   if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;const z=(yy*w+xx)*4;
   if(!data[z+3]||data[z+3]>=240&&distance(p,rgb(key(data,z)))>=15){contrast=true;break;}
  }
  if(contrast){stats[j].nativeIndependent=true;remaining.delete(j);}
 }
 if(remaining.size)return finish('no-independent-geometry');
 const verify=()=>{try{return readSource(uploadsDir,file).hash===source.hash;}catch{return false;}};
 let temp:string|undefined;
 try{
  // Actual worker scope is small; use the original upload identity with
  // in-memory image overrides. Existing large offline diagnostics alone
  // may need temporary files because the strict painter cache is 4 MP.
  const inMemory=w*h<=4_000_000;
  if(!inMemory)temp=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-straight-'));
  const render=async(bytes:Buffer)=>{
   if(bytes.length>MAX_BYTES)throw Error('resource');out.renderPasses++;
   if(inMemory){const image=bytes===source.bytes&&nativeImage?nativeImage:await loadImage(wrapper&&bytes!==source.bytes?screenPngWrapper(bytes,w,h,wrapper.crop):bytes);if(image.width!==imageW||image.height!==imageH)throw Error('dimension');return renderScreenProxy(product,project,plan,uploadsDir,undefined,maxSide,{imageCache:new Map([[path.join(uploadsDir,file),image]]),imageSmoothingEnabled:true});}
   fs.writeFileSync(path.join(temp!,file),bytes,{mode:0o600});return renderScreenProxy(product,project,plan,temp!,undefined,maxSide,{imageSmoothingEnabled:true});
  };
  // Reuse the exact same decoded wrapper for actual rendering and intrinsic
  // comparison, avoiding a second SVG rasterization for crop proofs.
  if(wrapper?.crop)nativeImage=await loadImage(source.bytes);
  const raw=await render(source.bytes);out.proxyDimensions=[raw.width,raw.height];
  if(wrapper&&!await screenWrapperIntrinsicMatches(nativeImage??await loadImage(source.bytes),wrapper.bytes,w,h,wrapper.crop))return finish('reconstruction-mismatch');
  // Three exact 1-hot plane contributions per pass. The original source-alpha
  // is preserved in each pass; non-target pure pixels are black, not transparent.
  const row=4*w,scan=Buffer.alloc(h*(row+1)),header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
  const sums=new Float32Array(raw.rgba.length),partial=stats.some(st=>st.nativeOpaquePixels<st.nativePixels);
  let maxAlphaError=0;
  for(let offset=0;offset<stats.length;offset+=3){
   scan.fill(0);
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=4*(y*w+x),q=y*(row+1)+1+4*x,a=data[i+3];if(!a)continue;
    scan[q+3]=a;const c=lookup.get(key(data,i))!-offset;if(c>=0&&c<3)scan[q+c]=255;
   }
   const packed=Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),chunk('IDAT',deflateSync(scan,{level:1})),chunk('IEND',new Uint8Array(0))]);
   const p=await render(packed);
   if(p.width!==raw.width||p.height!==raw.height)return finish('reconstruction-mismatch');
   for(let i=0;i<p.rgba.length;i+=4){
    const a=p.rgba[i+3],orig=raw.rgba[i+3];maxAlphaError=Math.max(maxAlphaError,Math.abs(a-orig));
    for(let k=0;k<3&&offset+k<stats.length;k++){
     const amount=p.rgba[i+k]*a/255;if(amount>0){const st=stats[offset+k];st.proxyPositivePixels++;st.proxyMass+=amount/255;if(!partial)st.proxyOpaquePositivePixels++;}
     sums[i+3]+=amount;for(let c=0;c<3;c++)sums[i+c]+=stats[offset+k].rgb[c]*amount/255;
    }
   }
   if(partial){
    // Same geometry, same original alpha, separate opaque source witness
    // plane. A partially transparent extension alone cannot certify that
    // the true native opaque anchor for an ink survives proxy sampling.
    scan.fill(0);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     const i=4*(y*w+x),q=y*(row+1)+1+4*x,a=data[i+3];if(!a)continue;scan[q+3]=a;
     const c=lookup.get(key(data,i))!-offset;if(a===255&&c>=0&&c<3)scan[q+c]=255;
    }
    const packedOpaque=Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),chunk('IDAT',deflateSync(scan,{level:1})),chunk('IEND',new Uint8Array(0))]);
    const opaque=await render(packedOpaque);if(opaque.width!==raw.width||opaque.height!==raw.height)return finish('reconstruction-mismatch');
    for(let i=0;i<opaque.rgba.length;i+=4){const a=opaque.rgba[i+3];maxAlphaError=Math.max(maxAlphaError,Math.abs(a-raw.rgba[i+3]));for(let k=0;k<3&&offset+k<stats.length;k++)if(opaque.rgba[i+k]&&a)stats[offset+k].proxyOpaquePositivePixels++;}
   }
  }
  let maxPremultipliedError=0,total=0,n=0;
  for(let i=0;i<raw.rgba.length;i+=4){
   const a=raw.rgba[i+3];maxAlphaError=Math.max(maxAlphaError,Math.abs(sums[i+3]-a));
   if(a||sums[i+3]){const e=Math.max(...[0,1,2].map(c=>Math.abs(raw.rgba[i+c]*a/255-sums[i+c])));maxPremultipliedError=Math.max(maxPremultipliedError,e);total+=e;n++;}
  }
  out.maxAlphaError=maxAlphaError;out.maxPremultipliedError=maxPremultipliedError;out.meanPremultipliedError=total/Math.max(1,n);
  if(!verify())return finish('source-changed');
  if(stats.some(p=>!p.nativeIndependent||p.proxyPositivePixels===0||p.proxyOpaquePositivePixels===0))return finish('visibility-failed');
  if(maxAlphaError>2+stats.length||maxPremultipliedError>3+stats.length||out.meanPremultipliedError>1.5)return finish('reconstruction-mismatch');
  out.palette=stats.map(p=>p.rgb);out.witnesses=stats;
  return finish('accepted');
 }catch(e){return finish(!verify()?'source-changed':e instanceof Error&&e.message==='resource'?'resource-limit':'render-error');}
 finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});}
}
