/** Offline-only diagnostic for source-local AA line witness.
 * Uses actual server group renderer, strict source-space footprint and fixed
 * linear-light native interpolation + byte-RGB proxy chord. Not a price route. */
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {diagnoseScreenRgbaV2} from '../shared/screenAnalysisV2';
import {verifyV2Palette} from '../shared/screenV2Reconstruction';
import {renderScreenProxy} from '../server/lib/export';
import {DEFAULT_PRICING} from '../server/lib/defaultPricing';
import {SCREEN_NAME} from '../shared/screenSettings';
import {layerExtent} from '../shared/prints';
import {createHash} from 'node:crypto';
const file='12345678-4321-1234-4321-123456789abc.png';
const key=(a:ArrayLike<number>,i=0)=>a[i]*65536+a[i+1]*256+a[i+2];const rgb=(k:number)=>[k>>16,(k>>8)&255,k&255];const hex=(c:number[])=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');
const maxdiff=(a:ArrayLike<number>,b:ArrayLike<number>)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
function chord(c:ArrayLike<number>,a:ArrayLike<number>,b:ArrayLike<number>){const v=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],D=v.reduce((n,x)=>n+x*x,0);if(!D)return;const t=v.reduce((n,x,i)=>n+x*(c[i]-a[i]),0)/D;if(t<.025||t>.975)return;const est=v.map((x,i)=>Math.round(a[i]+t*x));return {err:maxdiff(c,est),est,t};}
const lin=(x:number)=>x/255<=.04045?x/255/12.92:((x/255+.055)/1.055)**2.4;const srgb=(x:number)=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055));
export function nativeChord(c:ArrayLike<number>,a:ArrayLike<number>,b:ArrayLike<number>){const aa=Array.from(a,lin),bb=Array.from(b,lin),cc=Array.from(c,lin),v=bb.map((x,i)=>x-aa[i]),D=v.reduce((n,x)=>n+x*x,0);if(!D)return;const t=v.reduce((n,x,i)=>n+x*(cc[i]-aa[i]),0)/D;if(t<.001||t>.999)return;const est=v.map((x,i)=>srgb(aa[i]+t*x));return {err:maxdiff(c,est),est,t};}
const decode=(img:any)=>{const c=createCanvas(img.width,img.height),x=c.getContext('2d');x.drawImage(img,0,0);return x.getImageData(0,0,img.width,img.height).data;};
async function reimage(d:Uint8Array|Uint8ClampedArray,w:number,h:number){const c=createCanvas(w,h),x=c.getContext('2d'),im=x.createImageData(w,h);im.data.set(d);x.putImageData(im,0,0);return loadImage(c.toBuffer('image/png'));}
function group(w:number,h:number,fabric:string,technology:string,rotation=0,shift=0){const piece={id:'front',name:'Перед',glbKey:'front',side:'front',width:400,height:400,centerlineX:200,necklineY:0,contour:[[0,0],[400,0],[400,400],[0,400]]};const product:any={id:'p',name:'probe',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Cloth',hex:fabric,dark:fabric!=='#ffffff'}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};const s=300/Math.max(w,h),l:any={id:'img',pieceId:'front',type:'image',file,cx:200+shift,cy:200,width:s*w,height:s*h,rotation,visible:true,srcWidthPx:w,srcHeightPx:h};const project:any={id:'o',productId:'p',productVersion:1,color:fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};const plan:any={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А3',widthMm:l.width,heightMm:l.height,quantity:55,technology,effects:[],members:[]};return {product,project,plan,l};}
async function probe(temp:string,id:string,source:Buffer,fabric:string,technology:any,rotation=0,shift=0){const filepath=path.join(temp,file),start=performance.now(),hash=createHash('sha256').update(source).digest('hex');fs.writeFileSync(filepath,source);const img=await loadImage(source),W=img.width,H=img.height;if(W*H>4_000_000)return {id,reason:'pixel-budget',W,H};const g=group(W,H,fabric,technology,rotation,shift);const proxy=(x:any=img)=>renderScreenProxy(g.product,g.project,g.plan,temp,undefined,512,{imageCache:new Map([[filepath,x]])});
 const p=await proxy(),d=diagnoseScreenRgbaV2(p.rgba,p.width,p.height,{fabricHex:fabric,technology,maxForms:6,book:[]},undefined,undefined,false),r=d.regions;
 const prior={count:d.analysis.inks.length,unconfirmed:!!d.analysis.formCountsUnconfirmed,decision:d.decision};
 if(!r||r.overflow||d.analysis.continuousToneUnconfirmed||d.decision==='photo-review')return {id,prior,reason:'photo-or-no-region',ms:performance.now()-start};
 const query=r.candidates.flatMap((c,j)=>c.protected&&c.corePixels===0&&c.kind==='line'?[j]:[]);if(query.length>4)return {id,prior,reason:'candidate-budget'};if(!query.length)return {id,prior,reason:'no-zero-core-protected-line',ms:performance.now()-start};
 const native=decode(img),anchorIds=r.candidates.flatMap((c,j)=>c.protected&&c.corePixels>0?[j]:[]),anchorKeys=new Map(anchorIds.map(j=>[key(r.candidates[j].rgb),j])),nativeCore=new Uint32Array(r.candidates.length);
 // Globally independently supported literal native endpoint (not inferred from a near RGB cluster).
 for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){const q=y*W+x,i=q*4;if(native[i+3]!==255)continue;const k=key(native,i),j=anchorKeys.get(k);if(j===undefined)continue;let ok=true;for(const z of [q-1,q+1,q-W,q+W,q-W-1,q-W+1,q+W-1,q+W+1])if(native[z*4+3]!==255||key(native,z*4)!==k){ok=false;break;}if(ok)nativeCore[j]++;}
 const anchors=new Map(anchorIds.filter(j=>nativeCore[j]>0).map(j=>[key(r.candidates[j].rgb),j]));if(anchors.size<2)return {id,prior,reason:'no-global-native-anchors'};
 const k=Math.min(300/25.4,512/Math.max(g.plan.x1-g.plan.x0,g.plan.y1-g.plan.y0)),ang=rotation*Math.PI/180,cs=Math.cos(ang),sn=Math.sin(ang),rx=W/g.l.width/k,ry=H/g.l.height/k;
 const radiusX=Math.ceil((Math.abs(cs)+Math.abs(sn))*rx/2)+1,radiusY=Math.ceil((Math.abs(cs)+Math.abs(sn))*ry/2)+1;
 if(radiusX>8||radiusY>8)return {id,reason:'native-filter-budget',prior};
 const res:any[]=[],remove:number[]=[];
 for(const j of query){const c=r.candidates[j],target=c.rgb,patches:number[]=[],pixels:number[]=[],marked=new Uint8Array(W*H),predicted=new Uint8ClampedArray(native);let bad='',maxChord=0,maxLocal=0;
  const dirs=[[1,0],[0,1],[1,1],[1,-1]];
  // Native exact authored centerline/plateau veto. A near RGB line center
  // can be an AA edge only if both actual opposing anchors independently
  // explain it in the same fixed linear-light model. Coherent non-edge
  // evidence is never discarded for a smaller count.
  const nativeEdge=(n:number,v:number[])=>{for(const [dx,dy] of dirs){const ends=[];for(const sign of [-1,1]){let endpoint=-1;for(let s=1;s<=2;s++){const x=n%W+dx*s*sign,y=Math.floor(n/W)+dy*s*sign;if(x<0||x>=W||y<0||y>=H)break;const z=(y*W+x)*4,a1=anchors.get(key(native,z));if(a1!==undefined&&native[z+3]===255){endpoint=a1;break;}}ends.push(endpoint);}if(ends[0]>=0&&ends[1]>=0&&ends[0]!==ends[1]){const e=nativeChord(v,r.candidates[ends[0]].rgb,r.candidates[ends[1]].rgb);if(e&&e.err<=3)return true;}}return false;};
  for(let n=0;n<W*H;n++){const q=n*4;if(!native[q+3])continue;if(Math.abs(native[q]-target[0])>3||Math.abs(native[q+1]-target[1])>3||Math.abs(native[q+2]-target[2])>3)continue;
   const v=rgb(key(native,q));if(maxdiff(v,target)===0){bad='native-exact-rgb';break;}const x=n%W,y=Math.floor(n/W),k0=key(native,q);
   for(const [dx,dy] of dirs){if(x-dx<0||x+dx>=W||x-dx>=W||x+dx<0||y-dy<0||y+dy>=H||y-dy>=H||y+dy<0)continue;const a=n-dx-dy*W,b=n+dx+dy*W;if(key(native,4*a)===k0&&key(native,4*b)===k0&&native[4*a+3]===native[q+3]&&native[4*b+3]===native[q+3]&&!nativeEdge(n,v)){bad='native-independent-line';break;}}if(bad)break;
  }
  if(bad){res.push({candidate:hex([...target]),pixels:0,patches:0,reason:bad});continue;}
  if(r.labels.reduce((n,id)=>n+Number(id===j),0)>512){res.push({candidate:hex([...target]),pixels:0,patches:0,reason:'label-budget'});continue;}

  for(let q=0;q<r.labels.length;q++)if(r.labels[q]===j){pixels.push(q);if(p.rgba[4*q+3]!==255){bad='proxy-alpha';break;}
   const wx=g.plan.x0+(q%p.width+.5)/k-g.l.cx,wy=g.plan.y0+(Math.floor(q/p.width)+.5)/k-g.l.cy,sx=(cs*wx+sn*wy)/g.l.width*W+W/2-.5,sy=(-sn*wx+cs*wy)/g.l.height*H+H/2-.5,xx=Math.round(sx),yy=Math.round(sy);
   if(xx<radiusX||xx+radiusX>=W||yy<radiusY||yy+radiusY>=H){bad='edge-footprint';break;}
   const local=new Set<number>(),area:number[]=[];
   for(let y=yy-radiusY;y<=yy+radiusY;y++)for(let x=xx-radiusX;x<=xx+radiusX;x++){const n=y*W+x,i=4*n;if(native[i+3]!==255){bad='native-alpha';break;}const color=rgb(key(native,i));if(maxdiff(color,target)<=3){bad='native-candidate-positive';break;}const a=anchors.get(key(native,i));if(a!==undefined)local.add(a);area.push(n);}if(bad)break;
   const ids=[...local];if(ids.length<2){bad='missing-local-endpoints';break;}let best=999;const qrgb=rgb(key(p.rgba,4*q));for(let a=0;a<ids.length;a++)for(let b=a+1;b<ids.length;b++){const fit=chord(qrgb,r.candidates[ids[a]].rgb,r.candidates[ids[b]].rgb);if(fit)best=Math.min(best,fit.err);}if(best>3){bad='proxy-not-chord';break;}maxChord=Math.max(maxChord,best);
   // Reconstruct source support independently from locally observed literal endpoints; no unmatched sample allowed.
   for(const n of area){const i=4*n,k0=key(native,i),a=anchors.get(k0);if(a!==undefined){if(!marked[n]){marked[n]=1;patches.push(n);}continue;}let fitbest:{err:number;est:number[]}|undefined;const v=rgb(k0),localIds=new Set(ids);for(let yy=Math.max(0,Math.floor(n/W)-2);yy<=Math.min(H-1,Math.floor(n/W)+2);yy++)for(let xx=Math.max(0,n%W-2);xx<=Math.min(W-1,n%W+2);xx++){const a=anchors.get(key(native,(yy*W+xx)*4));if(a!==undefined)localIds.add(a);}const nn=[...localIds];for(let a0=0;a0<nn.length;a0++)for(let b0=a0+1;b0<nn.length;b0++){const f=nativeChord(v,r.candidates[nn[a0]].rgb,r.candidates[nn[b0]].rgb);if(f&&(!fitbest||f.err<fitbest.err))fitbest=f;}
    let simple=false;for(const j0 of nn){const est=[...r.candidates[j0].rgb],err=maxdiff(v,est);if(err<=3&&(!fitbest||err<=fitbest.err)){fitbest={err,est};simple=true;}}if(!fitbest||fitbest.err>3){bad='native-patch-not-chord';break;}
    // Native anti-alias color must be a one-pixel local boundary, not a
    // resolved thin stroke without opposing exact endpoints. Check pair support on at least 1 pair of opposing rays.
    const edge=nativeEdge(n,v);
    if(!edge&&!simple){bad='native-independent-structure';break;}
    if(marked[n]&&maxdiff(predicted.subarray(i,i+3),fitbest.est)>0){bad='native-model-conflict';break;}
    if(!marked[n]){marked[n]=1;patches.push(n);}predicted.set(fitbest.est,i);maxLocal=Math.max(maxLocal,fitbest.err);
   }if(bad)break;
  }
  if(!bad&&(!pixels.length||patches.length>100000))bad='work-budget';
  if(!bad){const mask=new Uint8ClampedArray(native.length);for(let q=0;q<W*H;q++){mask[4*q+3]=255;if(marked[q])mask.fill(255,4*q,4*q+3);}const maskProxy=await proxy(await reimage(mask,W,H));if(pixels.some(q=>maskProxy.rgba[4*q]<254||maskProxy.rgba[4*q+3]!==255))bad='filter-support-not-covered';}
  if(!bad){const pp=await proxy(await reimage(predicted,W,H));let err=0;for(const q of pixels)err=Math.max(err,maxdiff(pp.rgba.subarray(4*q,4*q+3),p.rgba.subarray(4*q,4*q+3)));if(err>3)bad='actual-replay';else remove.push(j);res.push({candidate:hex([...target]),pixels:pixels.length,patches:patches.length,maxChord,maxLocal,replayError:err,reason:bad||'proved'});}else res.push({candidate:hex([...target]),pixels:pixels.length,patches:patches.length,maxChord,maxLocal,reason:bad});
 }
 let verification;if(remove.length){const rr={...r,candidates:r.candidates.map((c,i)=>remove.includes(i)?{...c,protected:false}:c)},v=verifyV2Palette(p.rgba,p.width,p.height,rr,fabric,technology);const base=fabric.toLowerCase()!=='#ffffff'&&technology==='plastisol',sharedWhite=base&&v.palette.some(c=>Math.min(...c.rgb)>=248&&Math.max(...c.rgb)-Math.min(...c.rgb)<=4);verification={beforeSourceCandidates:r.candidates.filter(c=>c.protected).length,afterSourceCandidates:v.palette.length,hypotheticalVisiblePlusBase:v.palette.length+Number(base&&!sharedWhite),physicalCountCertified:false,accepted:v.accepted,modeled:v.modeledCoverage,p95:v.p95Error,residualLargest:v.residualLargest};}
 return {id,W,H,rotation,shift,prior,physicalCountCertified:false,sourceUnchanged:createHash('sha256').update(fs.readFileSync(filepath)).digest('hex')===hash,radiusX,radiusY,query:res,verification,ms:Math.round(performance.now()-start)};
}
/** Private, offline proof; source is read-only and no masks/art are delivered.
 * Nothing here participates in pricing or mutates any live project. */
export async function inspectOfflineSourceLocalLines(id:string,source:Buffer,fabric:string,technology:string,rotation=0,shift=0){
 if(source.length>20*1024*1024||source.length<1)return {id,reason:'source-byte-budget'};
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cml-line-probe-'));
 try{return await probe(temp,id,source,fabric,technology,rotation,shift);}finally{fs.rmSync(temp,{recursive:true,force:true});}
}
