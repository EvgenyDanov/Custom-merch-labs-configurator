/** Verified geometric source-boundary witness for one completely visible,
 * rotated opaque raster. It changes no pixel, source palette, or placement.
 * The existing matte extractor may use the image boundary instead of the
 * axis-aligned transparent proxy frame. */
import path from 'node:path';
import fs from 'node:fs';
import type {Image} from '@napi-rs/canvas';
import type {ScreenJob} from './screenQuote';
import type {Layer,Pt} from '../../shared/types';
import {layerExtent,sizeScale} from '../../shared/prints';
import {pointInPolygon} from '../../shared/geometry';
import {screenGroupCrop,renderScreenProxy} from './export';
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
 if(job.options.technology!=='plastisol'||job.project.layers.length!==1||!l?.visible||l.type!=='image'||!l.file?.endsWith('.jpg')||
  plan.layerIndices.length!==1||plan.layerIndices[0]!==0||plan.layerIds.length!==1||plan.layerIds[0]!==l.id||plan.pieceId!==l.pieceId||
  plan.effects?.length||plan.colorEffects?.length||l.application?.technique==='screen'&&(l.application.effects?.length||l.application.colorEffects?.length)||
  job.project.screenPrinting?.pieces?.[l.pieceId]?.effects?.length||
  ![l.cx,l.cy,l.width,l.height,l.rotation,l.srcWidthPx,l.srcHeightPx].every(Number.isFinite)||!l.srcWidthPx||!l.srcHeightPx||
  l.srcWidthPx*l.srcHeightPx>4_000_000||l.srcWidthPx*l.srcHeightPx<1||l.width<=0||l.height<=0||
  Math.abs(l.width/l.height-l.srcWidthPx/l.srcHeightPx)>1e-5||l.rotation%90===0||!sameBounds(plan,layerExtent(l)))return;
 const piece=job.product.pieces.find(p=>p.id===l.pieceId);
 if(!piece||!inside(l,piece.contour)||screenGroupCrop(job.product,job.project,plan))return;
 return l;
}

export function verifiedOpaqueMatteFrame(job:ScreenJob,actual:Proxy,imageCache:Map<string,Image>):number[]|undefined {
 const l=sourceFrameLayer(job);if(!l)return;
 const image=imageCache.get(path.join(job.uploadsDir,l.file!));
 if(!image||image.width!==l.srcWidthPx||image.height!==l.srcHeightPx)return;
 // Upload identity is already hashed by the worker; independently check the
 // stored source starts with the opaque JPEG signature, not just its name.
 const fd=fs.openSync(path.join(job.uploadsDir,l.file!),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const header=Buffer.alloc(3);if(fs.readSync(fd,header,0,3,0)!==3||header[0]!==255||header[1]!==216||header[2]!==255)return;
 }finally{fs.closeSync(fd);}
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
 return frame;
}
