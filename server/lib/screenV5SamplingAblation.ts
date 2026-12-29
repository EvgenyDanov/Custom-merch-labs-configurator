/** Offline source-only color conflict evidence. Never recommends a physical
 * ink deletion. A small isolated color may be deliberate. */
import {screenRgbToLab,screenDeltaE2000} from '../../shared/screenAnalysis';
type Pixels=Uint8Array|Uint8ClampedArray;
type RGB=readonly [number,number,number];
const HEX=/^#[0-9a-f]{6}$/i;
const fromHex=(s:string):RGB=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
const dist2=(a:RGB,b:RGB)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const md=(a:RGB,b:RGB)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const at=(d:Pixels,p:number):RGB=>[d[4*p],d[4*p+1],d[4*p+2]];
const delta=(a:RGB,b:RGB)=>screenDeltaE2000(screenRgbToLab(a),screenRgbToLab(b));
const linear=(v:number)=>v<=10.31475?v/3294.6:((v/255+.055)/1.055)**2.4;
const encode=(v:number)=>255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055);
/** Closest RGB convex-hull point via a bounded deterministic Frank-Wolfe
 * search. This is a DIGITAL approximation, not pigment/print calibration;
 * failure to find a visual fit is a reason to retain uncertainty. */
function closestHull(target:RGB,colors:readonly RGB[],lin=false):number{
 if(!colors.length)return Infinity;
 const conv=lin?linear:(x:number)=>x,unconv=lin?encode:(x:number)=>x;
 const q=target.map(conv),c=colors.map(v=>v.map(conv));let p=c.reduce((a,b)=>a.reduce((s,v,i)=>s+(v-q[i])**2,0)<=b.reduce((s,v,i)=>s+(v-q[i])**2,0)?a:b).slice();
 let best=Infinity;const observe=(v:number[])=>{const a=v.map(x=>Math.max(0,Math.min(255,Math.round(unconv(x))))) as unknown as RGB;best=Math.min(best,delta(target,a));};
 for(const a of c)observe(a);
 for(let k=0;k<64;k++){
  const g=p.map((v,i)=>v-q[i]),next=c.reduce((a,b)=>a.reduce((s,v,i)=>s+g[i]*v,0)<=b.reduce((s,v,i)=>s+g[i]*v,0)?a:b),v=next.map((x,i)=>x-p[i]);
  const d=v.reduce((s,x)=>s+x*x,0);if(d<1e-14)break;
  const t=Math.max(0,Math.min(1,-v.reduce((s,x,i)=>s+x*g[i],0)/d));if(t<1e-8)break;p=p.map((x,i)=>x+t*v[i]);observe(p);
 }
 return best;
}
export interface V5SamplingAblation {hex:string;exactPixels:number;opaqueExactPixels:number;supportPixels:number;components:number;largestComponentPixels:number;largestComponentMm:[number,number];exactTexelMm:[number,number];localAnchoredPixels:number;localMixturePixels:number;localMaxDeltaE:number|null;exactLocalMinDeltaE:number|null;globalCandidateHullDeltaE:number|null;complete:boolean;classification:'local-mixture-plausible'|'independent-or-unexplained'|'insufficient-evidence';physicalInkRemovalAllowed:false}
/** Fixed source support distance 24 (same as V4 regional evidence); require
 * actual opaque local endpoints within 4 texels with a stable 3x3 core.
 * Evaluate every support pixel, and require ΔE00 <=2 for a plausible fit.
 * Coherent native geometry remains an explicit veto, independent of size. */
export function diagnoseV5SamplingAblation(data:Pixels,w:number,h:number,extraHex:string,retainedHex:readonly string[],physicalWidthMm:number,physicalHeightMm:number):V5SamplingAblation|undefined{
 if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>1_048_576||data.length!==w*h*4||!HEX.test(extraHex)||retainedHex.length<1||retainedHex.length>16||retainedHex.some(v=>!HEX.test(v))||![physicalWidthMm,physicalHeightMm].every(v=>Number.isFinite(v)&&v>0))return;
 const extra=fromHex(extraHex),palette=retainedHex.map(fromHex),tw=physicalWidthMm/w,th=physicalHeightMm/h,n=w*h;
 const out:V5SamplingAblation={hex:extraHex,exactPixels:0,opaqueExactPixels:0,supportPixels:0,components:0,largestComponentPixels:0,largestComponentMm:[0,0],exactTexelMm:[tw,th],localAnchoredPixels:0,localMixturePixels:0,localMaxDeltaE:null,exactLocalMinDeltaE:null,globalCandidateHullDeltaE:null,complete:true,classification:'insufficient-evidence',physicalInkRemovalAllowed:false};
 const g=Math.min(closestHull(extra,palette),closestHull(extra,palette,true));out.globalCandidateHullDeltaE=Number.isFinite(g)?g:null;
 const mask=new Uint8Array(n),labels=new Int16Array(n).fill(-1),support:number[]=[];
 for(let p=0;p<n;p++){
  const alpha=data[4*p+3];if(!alpha)continue;const c=at(data,p),de=dist2(c,extra);let best=Infinity,id=-1;
  for(let j=0;j<palette.length;j++){const v=dist2(c,palette[j]);if(v<best){best=v;id=j;}}
  if(de===0){out.exactPixels++;out.opaqueExactPixels+=Number(alpha===255);}
  if(de<=24**2&&de<best){mask[p]=1;support.push(p);if(support.length>100_000){out.complete=false;return out;}}
  else if(best<=8**2&&alpha>=232)labels[p]=id;
 }
 out.supportPixels=support.length;if(!support.length)return out;
 const core=new Uint8Array(n);
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const p=y*w+x,j=labels[p];if(j<0)continue;const c=at(data,p);let ok=true;
  for(let dy=-1;dy<=1&&ok;dy++)for(let dx=-1;dx<=1;dx++){const q=p+dy*w+dx;if(labels[q]!==j||md(at(data,q),c)>2){ok=false;break;}}
  if(ok)core[p]=1;
 }
 let independent=false;const seen=new Uint8Array(n),queue=new Int32Array(n);
 for(const p of support){if(seen[p])continue;let head=0,tail=0,minX=w,minY=h,maxX=0,maxY=0;queue[tail++]=p;seen[p]=1;
  while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h)continue;const k=yy*w+xx;if(mask[k]&&!seen[k]){seen[k]=1;queue[tail++]=k;}}
  }
  out.components++;if(tail>out.largestComponentPixels){out.largestComponentPixels=tail;out.largestComponentMm=[(maxX-minX+1)*tw,(maxY-minY+1)*th];}
  // 5-pixel coherent connected feature, no absolute-area deletion threshold.
  if(tail>=5)independent=true;
 }
 for(const p of support){const x=p%w,y=Math.floor(p/w),c=at(data,p),local=new Map<number,{rgb:RGB;d:number}>();
  if(data[4*p+3]<232)continue; // translucent raw color may be independently authored
  for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h)continue;const q=yy*w+xx;if(!core[q])continue;
   const id=labels[q],raw=at(data,q),d=dx*dx+dy*dy;if(!local.has(id)||d<local.get(id)!.d)local.set(id,{rgb:raw,d});
  }
  const colors=[...local.values()].map(v=>v.rgb);if(!colors.length)continue;out.localAnchoredPixels++;
  const e=Math.min(closestHull(c,colors),closestHull(c,colors,true));if(!Number.isFinite(e))continue;
  out.localMaxDeltaE=Math.max(out.localMaxDeltaE??0,e);if(dist2(c,extra)===0)out.exactLocalMinDeltaE=Math.min(out.exactLocalMinDeltaE??Infinity,e);
  if(colors.length>=2&&e<=2)out.localMixturePixels++;
 }
 if(!independent&&out.localMixturePixels===out.supportPixels)out.classification='local-mixture-plausible';
 else if(independent||out.localMaxDeltaE!==null&&out.localMaxDeltaE>6||out.globalCandidateHullDeltaE!==null&&out.globalCandidateHullDeltaE>6)out.classification='independent-or-unexplained';
 return out;
}
