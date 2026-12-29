/** Offline global native-density source proof on an actually rendered, fully
 * placed PNG. No routes, effect masks, pricing or physical ink estimates. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {loadImage,type Image} from '@napi-rs/canvas';
import type {DtfGroupPlan,Layer,Product,Project,Pt} from '../../shared/types';
import type {V2Rgb} from '../../shared/screenV2Regions';
import {layerExtent} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {diagnoseScreenV5GlobalDensity,type V5GlobalDensityDiagnostic} from '../../shared/screenV5GlobalDensity';
import {renderScreenProxy,screenGroupCrop,uploadPath} from './export';
const FILE=/^[a-f0-9-]{36}\.png$/,MAX_BYTES=20*1024*1024,MAX_PIXELS=4_000_000,DEFAULT_PIXELS=2_097_152;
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
interface Witness {
 rgb:V2Rgb;nativePixels:number;nativeOpaquePixels:number;nativeMass:number;
 proxyPositivePixels:number;proxyPurePixels:number;proxyMass:number;proxyPureMass:number;
}
interface Plane {rgba:Uint8ClampedArray;width:number;height:number}
interface Replay {maxAlphaError:number;maxPremultipliedError:number;meanPremultipliedError:number}
export interface V5GlobalDensityGroupOptions {maxSide?:number;maxColors?:number;maxPixels?:number;maxWork?:number}
export interface V5GlobalDensityGroupDiagnostic {
 diagnosticOnly:true;canPrice:false;physicalInkCountCertified:false;
 reason:'accepted'|'invalid-options'|'multi-layer'|'unsupported-layer'|'clip-or-crop'|'invalid-source'|'unsupported-native'|'dimension-mismatch'|'profile-unavailable'|'palette-limit'|'empty-source'|'no-global-proof'|'visibility-failed'|'reconstruction-mismatch'|'source-changed'|'resource-limit'|'render-error';
 sourceHash?:string;nativeDimensions?:[number,number];proxyDimensions?:[number,number];
 nativeReason?:V5GlobalDensityDiagnostic['reason'];work?:number;densityPixels?:number;nativeReplay?:Omit<Replay,'maxAlphaError'>;
 palette:V2Rgb[];witnesses:Witness[];renderPasses:number;elapsedMs:number;maxContributionAlphaError?:number;
 maxAlphaError?:number;maxPremultipliedError?:number;meanPremultipliedError?:number;
}
const same=(a:Plane,b:Plane)=>a.width===b.width&&a.height===b.height&&a.rgba.length===b.rgba.length;
function alphaDiff(a:Plane,b:Plane):Replay {
 if(!same(a,b))throw Error('dimensions');let ma=0,mp=0,sum=0,n=0;
 for(let t=0;t<a.rgba.length;t+=4){const x=a.rgba[t+3],y=b.rgba[t+3];ma=Math.max(ma,Math.abs(x-y));if(x||y){const err=Math.max(Math.abs(a.rgba[t]*x/255-b.rgba[t]*y/255),Math.abs(a.rgba[t+1]*x/255-b.rgba[t+1]*y/255),Math.abs(a.rgba[t+2]*x/255-b.rgba[t+2]*y/255));mp=Math.max(mp,err);sum+=err;n++;}}
 return {maxAlphaError:ma,maxPremultipliedError:mp,meanPremultipliedError:sum/Math.max(1,n)};
}
/** Use actual PNG lossless buffers and the existing renderScreenProxy. The
 * original and every synthetic buffer use the same validated file-path
 * cache key, original geometry, rotation and sampling. No overwrite of
 * source or generated output in the user's uploads. */
export async function inspectScreenV5GlobalDensityGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:V5GlobalDensityGroupOptions={}):Promise<V5GlobalDensityGroupDiagnostic>{
 const start=performance.now(),out:V5GlobalDensityGroupDiagnostic={diagnosticOnly:true,canPrice:false,physicalInkCountCertified:false,reason:'invalid-options',palette:[],witnesses:[],renderPasses:0,elapsedMs:0};
 const finish=(reason:V5GlobalDensityGroupDiagnostic['reason'])=>{out.reason=reason;out.elapsedMs=performance.now()-start;return out;};
 if(!options||typeof options!=='object')return out;
 const side=options.maxSide??512,maxColors=options.maxColors??16,maxPixels=options.maxPixels??DEFAULT_PIXELS,maxWork=options.maxWork??180_000_000;
 if(!Number.isInteger(side)||side<64||side>1024||!Number.isInteger(maxColors)||maxColors<1||maxColors>16||!Number.isSafeInteger(maxPixels)||maxPixels<1||maxPixels>MAX_PIXELS||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>512_000_000)return out;
 product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);
 if(plan.layerIds.length!==1||plan.layerIndices.length!==1||project.layers.filter(l=>l.visible).length!==1)return finish('multi-layer');
 const l=project.layers[plan.layerIndices[0]];
 if(product.id!==project.productId||product.version!==project.productVersion||!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file))return finish('unsupported-layer');
 const file=l.file,key=uploadPath(uploadsDir,file);if(!key)return finish('invalid-source');
 try{
  const piece=product.pieces.find(p=>p.id===l.pieceId),b=layerExtent(l);
  if(!piece||![l.cx,l.cy,l.rotation,l.width,l.height,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||l.width<=0||l.height<=0||!inside(l,piece.contour)||
    plan.x0>b.x0+1e-7||plan.x1<b.x1-1e-7||plan.y0>b.y0+1e-7||plan.y1<b.y1-1e-7||screenGroupCrop(product,project,plan))return finish('clip-or-crop');
 }catch{return finish('clip-or-crop');}
 let source:Source;try{source=readSource(uploadsDir,file);}catch{return finish('invalid-source');}
 out.sourceHash=source.hash;
 const png=decodeScreenV4NativePng(source.bytes,{cropVisibleAlpha:false,maxPixels,maxSide:8192,maxInputBytes:MAX_BYTES});
 if(!png.ok)return finish(png.reason==='resource-limit'?'resource-limit':'unsupported-native');
 if(png.profileUncalibrated)return finish('profile-unavailable');
 if(png.emptyVisible)return finish('empty-source');
 const {data,width:w,height:h}=png;out.nativeDimensions=[w,h];
 if((l.srcWidthPx!==undefined&&l.srcWidthPx!==w)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==h))return finish('dimension-mismatch');
 const proof=diagnoseScreenV5GlobalDensity(data,w,h,{maxWork});out.nativeReason=proof.reason;out.work=proof.work;
 const p=proof.proposal;
 if(proof.reason!=='accepted'||!p)return finish(proof.reason==='work-limit'?'resource-limit':'no-global-proof');
 if(p.palette.length>maxColors)return finish('palette-limit');
 const n=w*h;if(p.assignments.length!==n||p.predicted.length!==data.length||p.palette.length<1||p.palette.some(c=>c.length!==3||c.some(v=>!Number.isInteger(v)||v<0||v>255))||new Set(p.palette.map(c=>c.join(','))).size!==p.palette.length)return finish('reconstruction-mismatch');
 out.densityPixels=p.densityPixels;out.nativeReplay={maxPremultipliedError:p.maxPremultipliedError,meanPremultipliedError:p.meanPremultipliedError};
 const stats:Witness[]=p.palette.map(rgb=>({rgb,nativePixels:0,nativeOpaquePixels:0,nativeMass:0,proxyPositivePixels:0,proxyPurePixels:0,proxyMass:0,proxyPureMass:0}));
 // Independently validate the solver's assignment and exact alpha witness.
 for(let q=0,i=0;q<n;q++,i+=4){const a=data[i+3],owner=p.assignments[q];
  if(p.predicted[i+3]!==a||(!a&&owner!==-1)||(a&&(owner<0||owner>=stats.length)))return finish('reconstruction-mismatch');
  if(!a)continue;const st=stats[owner];st.nativePixels++;st.nativeMass+=a/255;
  if(a===255&&data[i]===st.rgb[0]&&data[i+1]===st.rgb[1]&&data[i+2]===st.rgb[2])st.nativeOpaquePixels++;
 }
 if(stats.some(w=>!w.nativeOpaquePixels||!w.nativePixels))return finish('visibility-failed');
 const verify=()=>{try{return readSource(uploadsDir,file).hash===source.hash;}catch{return false;}};
 const row=4*w,scan=Buffer.alloc(h*(row+1)),header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
 const encode=()=>Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),chunk('IDAT',deflateSync(scan,{level:1})),chunk('IEND',new Uint8Array(0))]);
 try{
  const render=async(bytes:Buffer):Promise<Plane>=>{
   if(bytes.length>MAX_BYTES)throw Error('resource');const image=await loadImage(bytes);if(image.width!==w||image.height!==h)throw Error('dimensions');
   const cache=new Map<string,Image>([[key,image]]);out.renderPasses++;
   return renderScreenProxy(product,project,plan,uploadsDir,undefined,side,{imageCache:cache,imageSmoothingEnabled:true});
  };
  const raw=await render(source.bytes);out.proxyDimensions=[raw.width,raw.height];
  for(let y=0;y<h;y++)scan.set(p.predicted.subarray(y*row,(y+1)*row),y*(row+1)+1);
  // Replay actual predicted RGB rather than a constant anchor approximation:
  // density/opacity are independent and every assigned native pixel retained.
  const replay=await render(encode());Object.assign(out,alphaDiff(raw,replay));
  if(out.maxAlphaError!>1||out.maxPremultipliedError!>5||out.meanPremultipliedError!>2)return finish('reconstruction-mismatch');
  // Three exclusive source-opacity contributions per pass. Pure anchor
  // visibility is validated via a second packed mask set with unchanged alpha.
  const sum=new Float32Array(raw.width*raw.height);let maxContributionAlphaError=0;
  for(let offset=0;offset<stats.length;offset+=3){
   const pass=async(pure:boolean)=>{
    scan.fill(0);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const q=y*w+x,i=4*q,t=y*(row+1)+1+4*x,a=data[i+3];if(!a)continue;
     scan[t+3]=a;const owner=p.assignments[q],c=owner-offset;if(c<0||c>=3)continue;
     const rgb=stats[owner].rgb;if(!pure||a===255&&data[i]===rgb[0]&&data[i+1]===rgb[1]&&data[i+2]===rgb[2])scan[t+c]=255;
    }
    const result=await render(encode());if(!same(result,raw))throw Error('dimensions');return result;
   };
   const projected=await pass(false),pure=await pass(true);
   for(let q=0,i=0;q<sum.length;q++,i+=4){const a=projected.rgba[i+3],b=pure.rgba[i+3],old=raw.rgba[i+3];maxContributionAlphaError=Math.max(maxContributionAlphaError,Math.abs(a-old),Math.abs(b-old));
    for(let c=0;c<3&&offset+c<stats.length;c++){const amount=projected.rgba[i+c]*a/255,anchor=pure.rgba[i+c]*b/255,st=stats[offset+c];
     if(anchor>amount+2)return finish('reconstruction-mismatch');
     if(amount>0){st.proxyPositivePixels++;st.proxyMass+=amount/255;}if(anchor>0){st.proxyPurePixels++;st.proxyPureMass+=anchor/255;}sum[q]+=amount;
    }
   }
  }
  for(let q=0;q<sum.length;q++)maxContributionAlphaError=Math.max(maxContributionAlphaError,Math.abs(sum[q]-raw.rgba[4*q+3]));out.maxContributionAlphaError=maxContributionAlphaError;
  if(!verify())return finish('source-changed');
  if(stats.some(st=>!st.proxyPositivePixels||!st.proxyPurePixels))return finish('visibility-failed');
  if(maxContributionAlphaError>2+stats.length)return finish('reconstruction-mismatch');
  out.palette=stats.map(st=>st.rgb);out.witnesses=stats;return finish('accepted');
 }catch(e){return finish(!verify()?'source-changed':e instanceof Error&&e.message==='resource'?'resource-limit':e instanceof Error&&e.message==='dimensions'?'dimension-mismatch':'render-error');}
}
