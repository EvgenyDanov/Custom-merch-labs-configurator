import {createCanvas} from '@napi-rs/canvas';
import type {V2Reconstruction} from '../../shared/screenV2Reconstruction';
import type {ScreenAnalysis} from '../../shared/screenAnalysis';
export interface CanvasRegistration {x:number;y:number;width:number;height:number;sourceWidth:number;sourceHeight:number}
export interface DesignerProxy {rgba:Uint8ClampedArray;width:number;height:number;registration:CanvasRegistration;sample:'smooth'|'nearest'}
export function alphaRegistration(rgba:Uint8ClampedArray,w:number,h:number):CanvasRegistration {
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||rgba.length!==w*h*4)throw Error('Invalid source canvas');
  let x0=w,y0=h,x1=0,y1=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(rgba[(y*w+x)*4+3]){x0=Math.min(x,x0);x1=Math.max(x+1,x1);y0=Math.min(y,y0);y1=Math.max(y+1,y1);}
  if(x1<=x0||y1<=y0)return {x:0,y:0,width:w,height:h,sourceWidth:w,sourceHeight:h};
  return {x:x0,y:y0,width:x1-x0,height:y1-y0,sourceWidth:w,sourceHeight:h};
}
function validRegistration(r:CanvasRegistration){return Object.values(r).every(Number.isInteger)&&r.x>=0&&r.y>=0&&r.width>0&&r.height>0&&r.sourceWidth>0&&r.sourceHeight>0&&r.x+r.width<=r.sourceWidth&&r.y+r.height<=r.sourceHeight;}
export function createDesignerProxy(rgba:Uint8ClampedArray,w:number,h:number,maxSide:number,sample:'smooth'|'nearest',crop=true):DesignerProxy {
  if(!Number.isInteger(maxSide)||maxSide<1||maxSide>1024||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||rgba.length!==w*h*4)throw Error('Invalid proxy dimensions');
  const r=crop?alphaRegistration(rgba,w,h):{x:0,y:0,width:w,height:h,sourceWidth:w,sourceHeight:h};
  // Match existing 512/1024 diagnostic resize policy, including upsampling a
  // small source. Registration remains in original source pixels; masks must
  // be sampled with the same rectangle and output dimensions, not stretched.
  const k=maxSide/Math.max(r.width,r.height),pw=Math.max(1,Math.round(r.width*k)),ph=Math.max(1,Math.round(r.height*k));
  const source=createCanvas(w,h),sc=source.getContext('2d'),im=sc.createImageData(w,h);im.data.set(rgba);sc.putImageData(im,0,0);
  const target=createCanvas(pw,ph),ctx=target.getContext('2d');ctx.imageSmoothingEnabled=sample==='smooth';ctx.drawImage(source,r.x,r.y,r.width,r.height,0,0,pw,ph);
  return {rgba:ctx.getImageData(0,0,pw,ph).data,width:pw,height:ph,registration:r,sample};
}
/** Reference films are normalized by the loader to opacity 0..255, already
 * alpha baked exactly once. Area resampling them in the same registered
 * rectangle avoids stretching/alignment errors and preserves fractional
 * density, while leaving halftone geometry at native size out of scope. */
export function proxyDesignerMask(mask:Uint8Array,r:CanvasRegistration,pw:number,ph:number):Uint8Array {
  if(!validRegistration(r)||mask.length!==r.sourceWidth*r.sourceHeight||!Number.isInteger(pw)||!Number.isInteger(ph)||pw<1||ph<1||pw>1024||ph>1024)throw Error('Mask/proxy registration mismatch');
  const out=new Uint8Array(pw*ph),sx=r.width/pw,sy=r.height/ph;
  // Separable exact area-weighted average in coverage space, not sRGB.
  // At the worst native size cap, use only a one-row intermediate; avoid
  // constructing 4-channel copies of every designer mask for the proxy.
  for(let y=0;y<ph;y++){
    const y0=r.y+y*sy,y1=r.y+(y+1)*sy;
    for(let x=0;x<pw;x++){
      const x0=r.x+x*sx,x1=r.x+(x+1)*sx;let sum=0;
      for(let iy=Math.floor(y0);iy<Math.min(r.y+r.height,Math.ceil(y1));iy++){
        const wy=Math.min(y1,iy+1)-Math.max(y0,iy);
        for(let ix=Math.floor(x0);ix<Math.min(r.x+r.width,Math.ceil(x1));ix++){
          const wx=Math.min(x1,ix+1)-Math.max(x0,ix);sum+=mask[iy*r.sourceWidth+ix]*wx*wy;
        }
      }
      out[y*pw+x]=Math.round(sum/(sx*sy));
    }
  }
  return out;
}
const hex=(rgb:readonly number[])=>'#'+rgb.map(c=>Math.round(c).toString(16).padStart(2,'0')).join('');
/** DIGITAL ASSIGNMENT ONLY. The virtual substrate/dark endpoints of the
 * reconstruction are not actual extra printing plates. The visible source
 * alpha is baked exactly once here. We deliberately don't emit a virtual
 * full white underbase or an independently printed top-white mask. */
export function digitalAssignmentMasks(analysis:ScreenAnalysis,proof:V2Reconstruction|undefined,proxy:DesignerProxy):Map<number,Uint8Array> {
  const out=new Map<number,Uint8Array>();
  if(!proof?.accepted||!proof.masks)return out;
  const m=proof.masks,n=proxy.width*proxy.height;
  if(m.primary.length!==n||m.secondary.length!==n||m.mix.length!==n||proxy.rgba.length!==n*4)return out;
  const map=new Map<number,number>();
  for(const [index,ink] of analysis.inks.entries()){
    if(ink.role==='underbase'||analysis.inks.filter(c=>c.role==='ink'&&c.sourceHex.toLowerCase()===ink.sourceHex.toLowerCase()).length!==1)continue; // no fictitious full base or ambiguous equal source keys
    const matches=proof.palette.flatMap((p,i)=>hex(p.rgb)===ink.sourceHex.toLowerCase()?[i]:[]);
    if(matches.length!==1||map.has(matches[0]))continue;
    map.set(matches[0],index);out.set(index,new Uint8Array(n));
  }
  for(let i=0;i<n;i++){
    const a=proxy.rgba[i*4+3]/255,p=m.primary[i],s=m.secondary[i],t=m.mix[i]/255;
    if(!a||p<0)continue;
    const pi=map.get(p),si=map.get(s);
    // Real secondary ink shares the sparse assignment; virtual substrate
    // is a tint, virtual dark a density placeholder rather than black ink.
    if(pi!==undefined)out.get(pi)![i]=Math.round(255*a*(s===-1?1:1-t));
    if(si!==undefined)out.get(si)![i]=Math.round(255*a*t);
  }
  return out;
}
