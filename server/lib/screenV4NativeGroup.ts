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
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {renderScreenProxy,screenGroupCrop,uploadPath} from './export';

const FILE=/^[a-f0-9-]{36}\.png$/,MAX_BYTES=20*1024*1024,MAX_PIXELS=1_048_576;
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
async function pixelsImage(data:Uint8Array|Uint8ClampedArray,w:number,h:number):Promise<Image>{
 const cv=createCanvas(w,h),ctx=cv.getContext('2d'),im=ctx.createImageData(w,h);im.data.set(data);ctx.putImageData(im,0,0);
 return loadImage(cv.toBuffer('image/png'));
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
 const file=l.file;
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
  fullyPlaced=!crop&&plan.x0<=b.x0+1e-7&&plan.y0<=b.y0+1e-7&&plan.x1>=b.x1-1e-7&&plan.y1>=b.y1-1e-7;
 }catch{out.reason='clip-or-crop';return out;}
 let source:SourceRead;
 try{source=readBoundedSource(uploadsDir,file);}catch{out.reason='invalid-source';return out;}
 out.sourceHash=source.hash;
 const png=decodeScreenV4NativePng(source.bytes,{cropVisibleAlpha:false,maxPixels,maxSide:2048,maxInputBytes:MAX_BYTES});
 if(!png.ok||png.emptyVisible){out.reason='unsupported-native';return out;}
 if(png.profileUncalibrated){out.reason='profile-unavailable';return out;}
 const {data,width:w,height:h}=png;
 out.nativeDimensions=[w,h];
 if((l.srcWidthPx!==undefined&&l.srcWidthPx!==w)||(l.srcHeightPx!==undefined&&l.srcHeightPx!==h)){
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
 const family=proposeV4AlphaFamily(data,w,h,work),composite=alphaOnly?undefined:proposeV4AlphaComposite(data,w,h,work);
 out.nativeReasons={family:family.reason,composite:composite?.reason??'not-run'};
 const tryModels:({method:'alpha-family';proposal:V4AlphaFamilyProposal}|{method:'alpha-composite';proposal:V4AlphaCompositeProposal})[]=[];
 if(family.reason==='accepted'&&family.proposal)tryModels.push({method:'alpha-family',proposal:family.proposal});
 if(composite&&(composite.reason==='accepted'||composite.reason==='straight-only')&&composite.proposal)tryModels.push({method:'alpha-composite',proposal:composite.proposal});
 if(!tryModels.length){out.reason='no-native-proof';return out;}
 const render=async(img:Image):Promise<Proxy>=>renderScreenProxy(product,project,plan,uploadsDir,undefined,side,{imageCache:new Map([[source.path,img]]),imageSmoothingEnabled:true});
 try {
  const img=await loadImage(source.bytes);
  if(img.width!==w||img.height!==h){out.reason='dimension-mismatch';return out;}
  const original=await render(img);out.proxyDimensions=[original.width,original.height];
  if(!alphaOnly)out.proxyReasons={family:proposeV4AlphaFamily(original.rgba,original.width,original.height,work).reason,
   composite:proposeV4AlphaComposite(original.rgba,original.width,original.height,work).reason};
  out.reason='reconstruction-mismatch';
  for(const model of tryModels){
   const {proposal:p,method}=model;
   if(p.palette.length>maxColors){out.trials.push({method,reason:'diagnostic-color-budget'});continue;}
   if(p.predicted.length!==data.length||p.predicted.some((v,i)=>i%4===3&&v!==data[i])){
    out.trials.push({method,reason:'native-alpha-mismatch'});continue;
   }
   const replay=await render(await pixelsImage(p.predicted,w,h));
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
    const a=await render(await pixelsImage(contribution,w,h)),b=await render(await pixelsImage(pure,w,h));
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
