/** Lightweight exact-source route for fully placed PNG with a small literal
 * palette and an opaque native witness for every source RGB. Pack three
 * disjoint contribution planes into one RGB render, preserving source alpha.
 * No fitting, quantization, equipment limit or physical film claim. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import type {DtfGroupPlan,Layer,Product,Project,Pt} from '../../shared/types';
import type {V2Rgb} from '../../shared/screenV2Regions';
import {layerExtent} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {renderScreenProxy,screenGroupCrop} from './export';

const FILE=/^[a-f0-9-]{36}\.png$/,MAX_BYTES=20*1024*1024,MAX_PIXELS=8_388_608;
interface Source {bytes:Buffer;hash:string}
function readSource(dir:string,file:string):Source {
 if(!FILE.test(file))throw Error('name');
 const root=fs.realpathSync(dir),p=path.join(root,file),entry=fs.lstatSync(p);
 if(!entry.isFile()||entry.isSymbolicLink()||fs.realpathSync(p)!==p||entry.size<1||entry.size>MAX_BYTES)throw Error('path');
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
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(type:string,data:Uint8Array){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);
 let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;
}
const rgb=(key:number):V2Rgb=>[key>>16,(key>>8)&255,key&255];
const key=(d:Uint8Array,i:number)=>d[i]*65536+d[i+1]*256+d[i+2];
interface Witness {rgb:V2Rgb;nativePixels:number;nativeOpaquePixels:number;nativeMass:number;proxyPositivePixels:number;proxyMass:number}
export interface V5StraightGroupDiagnostic {
 diagnosticOnly:true;canPrice:false;physicalInkCountCertified:false;
 reason:'accepted'|'invalid-options'|'multi-layer'|'unsupported-layer'|'clip-or-crop'|'invalid-source'|'unsupported-native'|'dimension-mismatch'|'profile-unavailable'|'palette-limit'|'partial-only-color'|'ambiguous-edge-color'|'empty-source'|'visibility-failed'|'reconstruction-mismatch'|'source-changed'|'resource-limit'|'render-error';
 sourceHash?:string;nativeDimensions?:[number,number];proxyDimensions?:[number,number];
 palette:V2Rgb[];witnesses:Witness[];renderPasses:number;elapsedMs:number;maxAlphaError?:number;maxPremultipliedError?:number;meanPremultipliedError?:number;
}
export async function inspectScreenV5StraightGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:{maxSide?:number;maxColors?:number;maxPixels?:number}={}):Promise<V5StraightGroupDiagnostic>{
 const start=performance.now(),out:V5StraightGroupDiagnostic={diagnosticOnly:true,canPrice:false,physicalInkCountCertified:false,reason:'invalid-options',palette:[],witnesses:[],renderPasses:0,elapsedMs:0};
 const finish=(reason:V5StraightGroupDiagnostic['reason'])=>{out.reason=reason;out.elapsedMs=performance.now()-start;return out;};
 if(!options||typeof options!=='object')return out;
 const maxSide=options.maxSide??512,maxColors=options.maxColors??16,maxPixels=options.maxPixels??MAX_PIXELS;
 if(!Number.isInteger(maxSide)||maxSide<64||maxSide>1024||!Number.isInteger(maxColors)||maxColors<1||maxColors>16||!Number.isSafeInteger(maxPixels)||maxPixels<1||maxPixels>MAX_PIXELS)return out;
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 if(plan.layerIds.length!==1||plan.layerIndices.length!==1||project.layers.filter(l=>l.visible).length!==1)return finish('multi-layer');
 const l=project.layers[plan.layerIndices[0]];
 if(product.id!==project.productId||product.version!==project.productVersion||!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file))return finish('unsupported-layer');
 const file=l.file;
 try{
  const piece=product.pieces.find(p=>p.id===l.pieceId),b=layerExtent(l);
  if(!piece||![l.cx,l.cy,l.rotation,l.width,l.height,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||l.width<=0||l.height<=0||!inside(l,piece.contour)||
    plan.x0>b.x0+1e-7||plan.x1<b.x1-1e-7||plan.y0>b.y0+1e-7||plan.y1<b.y1-1e-7||screenGroupCrop(product,project,plan))return finish('clip-or-crop');
 }catch{return finish('clip-or-crop');}
 let source:Source;try{source=readSource(uploadsDir,file);}catch{return finish('invalid-source');}
 out.sourceHash=source.hash;
 const png=decodeScreenV4NativePng(source.bytes,{maxPixels,maxSide:8192,maxInputBytes:MAX_BYTES});
 if(!png.ok)return finish(png.reason==='resource-limit'?'resource-limit':'unsupported-native');
 if(png.profileUncalibrated)return finish('profile-unavailable');
 if(png.emptyVisible)return finish('empty-source');
 const {data,width:w,height:h}=png;out.nativeDimensions=[w,h];
 if((l.srcWidthPx!==undefined&&l.srcWidthPx!==w)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==h))return finish('dimension-mismatch');
 const lookup=new Map<number,number>(),stats:Witness[]=[];
 for(let i=0;i<data.length;i+=4){
  const a=data[i+3];if(!a)continue;const k=key(data,i);let j=lookup.get(k);
  if(j===undefined){if(stats.length>=maxColors)return finish('palette-limit');j=stats.length;lookup.set(k,j);stats.push({rgb:rgb(k),nativePixels:0,nativeOpaquePixels:0,nativeMass:0,proxyPositivePixels:0,proxyMass:0});}
  const p=stats[j];p.nativePixels++;p.nativeMass+=a/255;if(a===255)p.nativeOpaquePixels++;
 }
 // No partial-only color may be guessed as an independent ink; route to the
 // alpha-family/other algorithm instead. Every retained RGB has a real opaque sample.
 if(stats.some(p=>p.nativeOpaquePixels===0))return finish('partial-only-color');
 // A literal opaque RGB can still be an antialias mixture. Any interior
 // chord color without independent 3x3 opaque support is ambiguous, not
 // an automatic new ink even though the small palette is exact.
 const chordColors=stats.map((p,j)=>stats.some((a,ai)=>ai!==j&&stats.some((b,bi)=>{
  if(ai===bi||bi===j)return false;const v=b.rgb.map((c,k)=>c-a.rgb[k]),den=v.reduce((n,c)=>n+c*c,0);
  if(!den)return false;const t=v.reduce((n,c,k)=>n+c*(p.rgb[k]-a.rgb[k]),0)/den;
  return t>.02&&t<.98&&p.rgb.reduce((n,c,k)=>n+(c-a.rgb[k]-t*v[k])**2,0)<=9;
 })));
 const remaining=new Set(chordColors.flatMap((c,j)=>c?[j]:[]));
 for(let y=1;y+1<h&&remaining.size;y++)for(let x=1;x+1<w&&remaining.size;x++){
  const i=4*(y*w+x);if(data[i+3]!==255)continue;const k=key(data,i),j=lookup.get(k)!;if(!remaining.has(j))continue;
  let core=true;for(let dy=-1;dy<=1&&core;dy++)for(let dx=-1;dx<=1;dx++){const q=i+4*(dy*w+dx);if(data[q+3]!==255||key(data,q)!==k){core=false;break;}}
  if(core)remaining.delete(j);
 }
 if(remaining.size)return finish('ambiguous-edge-color');
 const verify=()=>{try{return readSource(uploadsDir,file).hash===source.hash;}catch{return false;}};
 let temp:string|undefined;
 try{
  temp=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-straight-'));
  const f=path.join(temp,file);
  const render=async(bytes:Buffer)=>{
   if(bytes.length>MAX_BYTES)throw Error('resource');
   fs.writeFileSync(f,bytes,{mode:0o600});out.renderPasses++;
   return renderScreenProxy(product,project,plan,temp!,undefined,maxSide,{imageSmoothingEnabled:true});
  };
  const raw=await render(source.bytes);out.proxyDimensions=[raw.width,raw.height];
  // Three exact 1-hot plane contributions per pass. The original source-alpha
  // is preserved in each pass; non-target pure pixels are black, not transparent.
  const row=4*w,scan=Buffer.alloc(h*(row+1)),header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
  const sums=new Float32Array(raw.rgba.length);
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
     const amount=p.rgba[i+k]*a/255;if(amount>0){const st=stats[offset+k];st.proxyPositivePixels++;st.proxyMass+=amount/255;}
     sums[i+3]+=amount;for(let c=0;c<3;c++)sums[i+c]+=stats[offset+k].rgb[c]*amount/255;
    }
   }
  }
  let maxPremultipliedError=0,total=0,n=0;
  for(let i=0;i<raw.rgba.length;i+=4){
   const a=raw.rgba[i+3];maxAlphaError=Math.max(maxAlphaError,Math.abs(sums[i+3]-a));
   if(a||sums[i+3]){const e=Math.max(...[0,1,2].map(c=>Math.abs(raw.rgba[i+c]*a/255-sums[i+c])));maxPremultipliedError=Math.max(maxPremultipliedError,e);total+=e;n++;}
  }
  out.maxAlphaError=maxAlphaError;out.maxPremultipliedError=maxPremultipliedError;out.meanPremultipliedError=total/Math.max(1,n);
  if(!verify())return finish('source-changed');
  if(stats.some(p=>p.proxyPositivePixels===0))return finish('visibility-failed');
  if(maxAlphaError>2+stats.length||maxPremultipliedError>3+stats.length||out.meanPremultipliedError>1.5)return finish('reconstruction-mismatch');
  out.palette=stats.map(p=>p.rgb);out.witnesses=stats;
  return finish('accepted');
 }catch(e){return finish(!verify()?'source-changed':e instanceof Error&&e.message==='resource'?'resource-limit':'render-error');}
 finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});}
}
