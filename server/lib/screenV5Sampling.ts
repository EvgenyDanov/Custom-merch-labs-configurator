/** Offline multi-resolution comparison of the actual physical group. No
 * pricing, worker, persisted masks or customer-facing auto-selection. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import type {DtfGroupPlan,Layer,Product,Project,Pt} from '../../shared/types';
import {layerExtent,sizeScale} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {performance} from 'node:perf_hooks';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {renderScreenProxy,screenGroupCrop,uploadPath} from './export';

const FILE=/^[a-f0-9-]{36}\.png$/,MAX_BYTES=20*1024*1024,MAX_PIXELS=40_000_000,MAX_SIDE=12_000;
const digest=(data:Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(data).digest('hex');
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

import {analyzeScreenRgbaV2} from '../../shared/screenAnalysisV2';
import {diagnoseScreenRgbaV4LeanExperimental,type V4Decision} from '../../shared/screenAnalysisV4Experimental';
import {screenSourceInks,screenRgbToLab,screenDeltaE2000,type ScreenAnalysis,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';
import {createV4RegisteredPrimary,checkV4HighResRegistration,type V4HighResRegistration} from '../../shared/screenV4HighRes';
import type {V4ComparisonSample} from '../../shared/screenV4Candidates';
import {diagnoseV5SamplingAblation,type V5SamplingAblation} from './screenV5SamplingAblation';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V5PhysicalProjection {
 sample:V4ComparisonSample;ratio:number;missingHighArea:number;discardedAlphaPixels:number;discardedAlphaMass:number;
 /** True only when the full physical output grid is represented and all discarded high samples were invisible. */
 complete:boolean;comparison?:V4ComparisonSample;
}
const validPixels=(d:Pixels,w:number,h:number)=>Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w*h<=1_048_576&&
 (d instanceof Uint8Array||d instanceof Uint8ClampedArray)&&d.length===w*h*4;
/** The two actual canvases use the same physical origin and different pixel
 * densities, but each dimension is rounded independently. Do not silently
 * stretch 691 high pixels to 345 low pixels: when the transform ratio is 2,
 * low pixel x covers exactly high [2x,2x+2). Outside the available high grid
 * is marked missing, and discarded visible high samples are never hidden. */
export function createV5PhysicalAreaPrimary(high:V4ComparisonSample,w:number,h:number,ratio:number):V5PhysicalProjection|undefined{
 if(!validPixels(high.data,high.width,high.height)||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>1_048_576||!Number.isFinite(ratio)||ratio<1.25||ratio>2+1e-10)return;
 const hw=high.width,hh=high.height,den=ratio*ratio,X=w*ratio,Y=h*ratio;
 // A legitimate renderer differs only by output integer rounding, not crop drift.
 if(Math.abs(X-hw)>1.51||Math.abs(Y-hh)>1.51)return;
 const data=new Uint8ClampedArray(w*h*4);let missingHighArea=0,discardedAlphaPixels=0,discardedAlphaMass=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const x0=x*ratio,x1=(x+1)*ratio,y0=y*ratio,y1=(y+1)*ratio,q=4*(y*w+x);let r=0,g=0,b=0,a0=0,area=0;
  for(let yy=Math.floor(y0);yy<Math.min(hh,Math.ceil(y1));yy++)for(let xx=Math.floor(x0);xx<Math.min(hw,Math.ceil(x1));xx++){
   const wt=(Math.min(x1,xx+1)-Math.max(x0,xx))*(Math.min(y1,yy+1)-Math.max(y0,yy));if(wt<=0)continue;area+=wt;
   const p=4*(yy*hw+xx),a=high.data[p+3]*wt;r+=a*high.data[p];g+=a*high.data[p+1];b+=a*high.data[p+2];a0+=a;
  }
  missingHighArea+=Math.max(0,den-area);const a=Math.round(a0/den);if(a&&a0){data[q]=r/a0;data[q+1]=g/a0;data[q+2]=b/a0;data[q+3]=a;}
 }
 for(let y=0;y<hh;y++)for(let x=0;x<hw;x++){
  const a=high.data[4*(y*hw+x)+3];if(!a)continue;const inside=Math.max(0,Math.min(x+1,X)-x)*Math.max(0,Math.min(y+1,Y)-y);
  if(inside<1-1e-9){discardedAlphaPixels++;discardedAlphaMass+=a*(1-inside)/255;}
 }
 const complete=missingHighArea<1e-7&&!discardedAlphaPixels;
 // Existing V4 registration compares normalized arrays. Supply an exact
 // integer crop only when it represents the same physical box, not a rescale.
 let comparison:V4ComparisonSample|undefined;
 if(complete&&Math.abs(ratio-Math.round(ratio))<1e-10){const cw=w*Math.round(ratio),ch=h*Math.round(ratio);
  const cropped=new Uint8ClampedArray(cw*ch*4);for(let y=0;y<ch;y++)cropped.set(high.data.subarray(4*y*hw,4*(y*hw+cw)),4*y*cw);
  comparison={data:cropped,width:cw,height:ch,name:'actual-physical-high'};
 }
 return {sample:{data,width:w,height:h,name:'physical-area-primary'},ratio,missingHighArea,discardedAlphaPixels,discardedAlphaMass,complete,comparison};
}

// Read and validate the PNG container even when native exact decoding is
// deliberately out of budget. The actual renderer decides whether the image
// decodes. Reject malformed chunks and animation, never infer raw RGB for
// oversized or unsupported profile files from renderer bytes alone.
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function pngMetadata(bytes:Buffer):{width:number;height:number;profileWarning:boolean}|undefined{
 if(bytes.length<45||!Buffer.of(137,80,78,71,13,10,26,10).equals(bytes.subarray(0,8)))return;
 let at=8,header=false,sawData=false,closedData=false,sawEnd=false,count=0,width=0,height=0,profileWarning=false;
 while(at<bytes.length){if(++count>16_384||at+12>bytes.length)return;const n=bytes.readUInt32BE(at),start=at+8,end=start+n;
  if(n>0x7fffffff||end+4>bytes.length)return;const kind=bytes.toString('ascii',at+4,at+8);if(!/^[A-Za-z]{4}$/.test(kind)||(/[a-z]/.test(kind[2])))return;
  let c=0xffffffff;for(let i=at+4;i<end;i++)c=CRC[(c^bytes[i])&255]^(c>>>8);if(((c^0xffffffff)>>>0)!==bytes.readUInt32BE(end))return;
  if(!header){if(kind!=='IHDR'||n!==13)return;width=bytes.readUInt32BE(start);height=bytes.readUInt32BE(start+4);header=true;if(width<1||height<1||width>MAX_SIDE||height>MAX_SIDE||width*height>MAX_PIXELS||bytes[start+10]!==0||bytes[start+11]!==0||bytes[start+12]!==0)return;}
  else if(kind==='IHDR')return;
  if(kind==='IDAT'){if(closedData)return;sawData=true;}else if(sawData)closedData=true;
  if(['acTL','fcTL','fdAT'].includes(kind))return;
  if(['iCCP','eXIf','cICP','mDCv','cLLi','sBIT'].includes(kind))profileWarning=true;
  if(kind==='gAMA'&&(n!==4||Math.abs(bytes.readUInt32BE(start)/100000-.45455)>.0001))profileWarning=true;
  if(kind==='cHRM'&&(n!==32||[31270,32900,64000,33000,30000,60000,15000,6000].some((v,i)=>Math.abs(v-bytes.readUInt32BE(start+4*i))>5)))profileWarning=true;
  if(kind==='IEND'){if(n!==0||!sawData||end+4!==bytes.length)return;sawEnd=true;break;}
  if(!['IHDR','PLTE','IDAT'].includes(kind)&&/^[A-Z]/.test(kind))return;
  at=end+4;
 }
 return header&&sawEnd?{width,height,profileWarning}:undefined;
}
export interface V5SamplingPalette {status:ScreenAnalysis['status'];count:number;palette:{hex:string;coverage:number}[];codes:NonNullable<ScreenAnalysis['reviewCodes']>;unconfirmed:boolean;photo:boolean;independent:string[]}
export interface V5SamplingSample {name:'actual512'|'nearest512'|'actual1024'|'registered512'|'physical512'|'native';dimensions:[number,number];hash:string;v2:V5SamplingPalette;v4:V5SamplingPalette;decision:V4Decision;elapsedMs:number}
export interface V5SamplingDiagnostic {
 diagnosticOnly:true;canPrice:false;reason:'completed'|'invalid-options'|'multi-layer'|'unsupported-layer'|'clip-or-crop'|'invalid-source'|'unsupported-source'|'dimension-mismatch'|'source-changed'|'render-error';
 decision:'not-assessed'|'photo-retained'|'registration-conflict'|'source-conflict'|'sampling-conflict'|'stable-digital-palette'|'source-corroborated-alternative';
 sourceHash?:string;sourceDimensions?:[number,number];sourceProfileWarning?:boolean;samples:V5SamplingSample[];
 registration?:V4HighResRegistration;physicalRegistration?:V4HighResRegistration;physicalProjection?:Omit<V5PhysicalProjection,'sample'|'comparison'>;
 comparisons:{a:string;b:string;compatible:boolean;matched:number;unmatchedA:string[];unmatchedB:string[]}[];
 nativeEvidence:'not-assessed'|'exact-raw'|'resource-limit'|'profile-unavailable'|'geometry-unavailable'|'unsupported-native';
 ablations?:V5SamplingAblation[];
 hypothesis?:{palette:string[];count:number;physicalInkCountCertified:false;visibleDigitalHypothesisOnly:true};elapsedMs:number;
}
const simple=(a:ScreenAnalysis):V5SamplingPalette=>({status:a.status,count:a.inks.length,palette:screenSourceInks(a.inks).map(c=>({hex:c.sourceHex,coverage:c.coverage})),codes:a.reviewCodes??[],unconfirmed:!!a.formCountsUnconfirmed,photo:!!a.continuousToneUnconfirmed||a.reviewCodes?.includes('photo')===true,independent:a.evidence?.independentSpots??[]});
const HEX=/^#[0-9a-f]{6}$/i;
const lab=(s:string)=>screenRgbToLab([parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)]);
/** Match distinct observed source inks one-to-one in perceptual space. Count
 * equality alone is insufficient; similarly colored true anchors cannot
 * both borrow the same representative. Never use press capacity in match. */
export function compareV5SamplingPalettes(a:V5SamplingPalette,b:V5SamplingPalette){
 const x=a.palette.map(p=>p.hex),y=b.palette.map(p=>p.hex),owners=new Int16Array(y.length).fill(-1);
 if(x.length>32||y.length>32||![...x,...y].every(s=>HEX.test(s)))return {compatible:false,matched:0,unmatchedA:x,unmatchedB:y};
 const lx=x.map(lab),ly=y.map(lab),edges=lx.map(l=>ly.map((r,j)=>({j,e:screenDeltaE2000(l,r)})).filter(({e})=>e<=4).sort((a,b)=>a.e-b.e));
 const put=(i:number,seen:Set<number>):boolean=>{for(const {j} of edges[i]){if(seen.has(j))continue;seen.add(j);if(owners[j]<0||put(owners[j],seen)){owners[j]=i;return true;}}return false;};
 for(let i=0;i<x.length;i++)put(i,new Set());
 const matched=new Set(Array.from(owners).filter(i=>i>=0)),unmatchedA=x.filter((_,i)=>!matched.has(i)),unmatchedB=y.filter((_,i)=>owners[i]<0);
 return {compatible:x.length>0&&a.count===b.count&&!unmatchedA.length&&!unmatchedB.length,matched:matched.size,unmatchedA,unmatchedB};
}
const confirmed=(a:V5SamplingPalette)=>a.status!=='empty'&&!a.unconfirmed&&!a.photo&&a.palette.length>0&&a.codes.every(c=>c==='form-limit'||c==='book');
/** Compare exactly the same immutable single source and print placement.
 * Stable evidence is descriptive, not pricing authority. A smaller palette
 * cannot win simply from a majority vote among related resize kernels. */
export async function inspectScreenV5Sampling(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,o:ScreenAnalysisOptions):Promise<V5SamplingDiagnostic>{
 const started=performance.now(),out:V5SamplingDiagnostic={diagnosticOnly:true,canPrice:false,reason:'invalid-options',decision:'not-assessed',samples:[],comparisons:[],nativeEvidence:'not-assessed',elapsedMs:0};
 const finish=(reason:V5SamplingDiagnostic['reason'])=>{out.reason=reason;out.elapsedMs=performance.now()-started;return out;};
 if(!o||!HEX.test(o.fabricHex)||!Number.isInteger(o.maxForms)||o.maxForms<1||o.maxForms>32||!Array.isArray(o.book)||o.book.length>10000||!['plastisol','water','discharge'].includes(o.technology))return out;
 try{product=structuredClone(product);project=structuredClone(project);plan=structuredClone(plan);o=structuredClone(o);}catch{return out;}
 if(product.id!==project.productId||product.version!==project.productVersion||!Array.isArray(project.layers)||!Array.isArray(plan.layerIndices)||!Array.isArray(plan.layerIds)||plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1)return finish('multi-layer');
 const l=project.layers[plan.layerIndices[0]];
 if(!l||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file))return finish('unsupported-layer');
 let crop:ReturnType<typeof screenGroupCrop>,fullyPlaced=false,ratio=0,expectedDims:(side:number)=>[number,number];
 try{
  const piece=product.pieces.find(p=>p.id===l.pieceId);if(!piece||!Number.isFinite(l.width)||!Number.isFinite(l.height)||l.width<=0||l.height<=0||![l.cx,l.cy,l.rotation,plan.x0,plan.x1,plan.y0,plan.y1].every(Number.isFinite)||plan.x1<=plan.x0||plan.y1<=plan.y0)return finish('clip-or-crop');
  crop=screenGroupCrop(product,project,plan);if(!crop&&!rectInsideContour(l,piece.contour))return finish('clip-or-crop');
  const b=layerExtent(l);fullyPlaced=!crop&&l.rotation===0&&Math.abs(plan.x0-b.x0)<1e-7&&Math.abs(plan.y0-b.y0)<1e-7&&Math.abs(plan.x1-b.x1)<1e-7&&Math.abs(plan.y1-b.y1)<1e-7;
  const scale=sizeScale(product,project.size),w=(plan.x1-plan.x0)*scale,h=(plan.y1-plan.y0)*scale;if(![w,h].every(Number.isFinite)||w<=0||h<=0)return finish('clip-or-crop');
  const density=(side:number)=>Math.min(300/25.4,side/Math.max(w,h));ratio=density(1024)/density(512);
  expectedDims=side=>[Math.max(1,Math.round(w*density(side))),Math.max(1,Math.round(h*density(side)))];
 }catch{return finish('clip-or-crop');}
 let source:SourceRead;try{source=readBoundedSource(uploadsDir,l.file);}catch{return finish('invalid-source');}out.sourceHash=source.hash;
 const m=pngMetadata(source.bytes);if(!m)return finish('unsupported-source');out.sourceDimensions=[m.width,m.height];out.sourceProfileWarning=m.profileWarning;
 if((l.srcWidthPx!==undefined&&l.srcWidthPx!==m.width)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==m.height))return finish('dimension-mismatch');
 const unchanged=()=>{try{return readBoundedSource(uploadsDir,l.file!).hash===source.hash;}catch{return false;}};
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-sampling-'));
 try{
  // Immutable private copy permits uncached actual renderer's normal 40 MP
  // source limit, without violating the production 4 MP image cache cap.
  fs.writeFileSync(path.join(dir,l.file),source.bytes,{mode:0o600});
  const render=async(side:number,smooth:boolean)=>renderScreenProxy(product,project,plan,dir,undefined,side,{imageSmoothingEnabled:smooth});
  const d=await render(512,true),hi=await render(1024,true),n=await render(512,false);
  const dimOK=(p:typeof d,side:number)=>validPixels(p.rgba,p.width,p.height)&&p.width===expectedDims(side)[0]&&p.height===expectedDims(side)[1];
  if(!dimOK(d,512)||!dimOK(n,512)||!dimOK(hi,1024))return finish('dimension-mismatch');
  const high:V4ComparisonSample={data:hi.rgba,width:hi.width,height:hi.height,name:'actual-high1024'};
  out.registration=checkV4HighResRegistration(d.rgba,d.width,d.height,high);
  const reg=createV4RegisteredPrimary(high,Math.max(d.width,d.height)),physical=createV5PhysicalAreaPrimary(high,d.width,d.height,ratio);
  if(physical){const {sample,comparison,...details}=physical;out.physicalProjection=details;if(comparison)out.physicalRegistration=checkV4HighResRegistration(d.rgba,d.width,d.height,comparison);}
  const add=(name:V5SamplingSample['name'],data:Pixels,width:number,height:number,comparisonSamples:V4ComparisonSample[]=[])=>{
   const hash=digest(data),t=performance.now(),v2=analyzeScreenRgbaV2(data,width,height,o),v4=diagnoseScreenRgbaV4LeanExperimental(data,width,height,o,{comparisonSamples});
   if(hash!==digest(data))throw Error('analyzer mutated source');
   out.samples.push({name,dimensions:[width,height],hash,v2:simple(v2),v4:simple(v4.analysis),decision:v4.decision,elapsedMs:performance.now()-t});
  };
  add('actual512',d.rgba,d.width,d.height,out.registration.accepted?[high]:[]);
  add('nearest512',n.rgba,n.width,n.height);add('actual1024',hi.rgba,hi.width,hi.height);
  if(reg&&Math.max(hi.width,hi.height)>Math.max(d.width,d.height))add('registered512',reg.data,reg.width,reg.height,[high]);
  if(physical){const q=physical.sample;add('physical512',q.data,q.width,q.height,physical.comparison?[physical.comparison]:[]);}
  // Native exact source supports the same full unrotated, unclipped artwork
  // only. Other cases still have actual physical projection but no claim
  // that unplaced native pixels represent visible ink. No resize for raw proof.
  if(!fullyPlaced)out.nativeEvidence='geometry-unavailable';
  else if(m.profileWarning)out.nativeEvidence='profile-unavailable';
  else if(m.width*m.height>1_048_576||Math.max(m.width,m.height)>2048)out.nativeEvidence='resource-limit';
  else{
   const raw=decodeScreenV4NativePng(source.bytes,{cropVisibleAlpha:false,maxPixels:1_048_576,maxSide:2048,maxInputBytes:MAX_BYTES});
   if(raw.ok&&!raw.profileUncalibrated){out.nativeEvidence='exact-raw';add('native',raw.data,raw.width,raw.height);
    const highSample=out.samples.find(s=>s.name==='actual1024')!,rawSample=out.samples.find(s=>s.name==='native')!;
    if(confirmed(highSample.v4)&&confirmed(rawSample.v4)){const conflict=compareV5SamplingPalettes(rawSample.v4,highSample.v4);
     if(conflict.unmatchedA.length&&conflict.unmatchedA.length<=4){const scale=sizeScale(product,project.size);out.ablations=conflict.unmatchedA.flatMap(hex=>{const a=diagnoseV5SamplingAblation(raw.data,raw.width,raw.height,hex,highSample.v4.palette.map(c=>c.hex),l.width*scale,l.height*scale);return a?[a]:[];});}
    }
   }
   else out.nativeEvidence=raw.ok?'profile-unavailable':'unsupported-native';
  }
  // Every comparison is one-to-one color matching, not a vote by counts.
  for(let i=0;i<out.samples.length;i++)for(let j=i+1;j<out.samples.length;j++){
   const a=out.samples[i],b=out.samples[j];out.comparisons.push({a:a.name,b:b.name,...compareV5SamplingPalettes(a.v4,b.v4)});
  }
  const get=(name:V5SamplingSample['name'])=>out.samples.find(s=>s.name===name),a=get('actual512')!,b=get('actual1024')!,c=get('physical512'),raw=get('native'),near=get('nearest512')!,r=get('registered512');
  const independentConflict=out.samples.some(s=>[s.v2,s.v4].some(p=>{
   const independent=[...new Set(p.independent)];return independent.length>0&&compareV5SamplingPalettes({...p,palette:independent.map(hex=>({hex,coverage:0}))},b.v4).unmatchedA.length>0;
  }));
  if(out.samples.some(s=>s.v2.photo||s.v4.photo)){out.decision='photo-retained';}
  else if(!physical?.complete||!out.physicalRegistration?.accepted){out.decision='registration-conflict';}
  else if(independentConflict||!c||!confirmed(b.v4)||!confirmed(c.v4)||!compareV5SamplingPalettes(b.v4,c.v4).compatible||out.samples.some(s=>s.decision==='conflict')){out.decision='sampling-conflict';}
  else if(raw&&(!confirmed(raw.v4)||!compareV5SamplingPalettes(b.v4,raw.v4).compatible)){out.decision='source-conflict';}
  else if((confirmed(a.v4)&&!compareV5SamplingPalettes(b.v4,a.v4).compatible)||(confirmed(near.v4)&&!compareV5SamplingPalettes(b.v4,near.v4).compatible)||(r&&confirmed(r.v4)&&!compareV5SamplingPalettes(b.v4,r.v4).compatible)){out.decision='sampling-conflict';}
  else if(confirmed(a.v4)&&compareV5SamplingPalettes(b.v4,a.v4).compatible){out.decision='stable-digital-palette';out.hypothesis={palette:a.v4.palette.map(c=>c.hex),count:a.v4.count,physicalInkCountCertified:false,visibleDigitalHypothesisOnly:true};}
  else if(raw&&confirmed(raw.v4)&&compareV5SamplingPalettes(b.v4,raw.v4).compatible){
   // A direct unconfirmed estimate can be compared to source-corroborated
   // evidence, not automatically replaced. Confirmed direct/nearest conflicts
   // are vetoes; a raw independent ink can never disappear in this branch.
   out.decision='source-corroborated-alternative';out.hypothesis={palette:raw.v4.palette.map(c=>c.hex),count:raw.v4.count,physicalInkCountCertified:false,visibleDigitalHypothesisOnly:true};
  }else out.decision='sampling-conflict';
  if(!unchanged()){out.decision='not-assessed';delete out.hypothesis;out.samples=[];return finish('source-changed');}
  return finish('completed');
 }catch{out.decision='not-assessed';delete out.hypothesis;out.samples=[];return finish(unchanged()?'render-error':'source-changed');}finally{fs.rmSync(dir,{recursive:true,force:true});}
}
