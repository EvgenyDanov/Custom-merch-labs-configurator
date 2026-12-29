/** Native-raster, offline-only spatial edge hypothesis. A flat color is
 * never deleted because of area, global proximity, or press capacity.
 * Each synthesized edge sample must fit two locally observed source
 * endpoints and the area coverage of a straight half-plane at pixel scale.
 * A uniform one-pixel third-color ribbon is indistinguishable from an
 * axis-aligned partially covered edge and therefore remains unresolved.
 *
 * This reconstructs a digital image, NOT a measured physical ink model.
 * Never use alone to price a print or assert production separability.
 */
import type {V2Rgb} from './screenV2Regions';
type Pixels=Uint8Array|Uint8ClampedArray;
const MAX_PIXELS=8_388_608, MAX_COLORS=32, MAX_WORK=200_000_000;
const AXES=[[1,0],[0,1],[1,1],[1,-1]] as const;
const key=(d:Pixels,p:number)=>d[4*p]*65536+d[4*p+1]*256+d[4*p+2];
const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const hexKey=(a:V2Rgb)=>a[0]*65536+a[1]*256+a[2];
const dist=(a:V2Rgb,b:V2Rgb)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const finiteInt=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max;

export interface V5EdgeUnmixOptions {
 /** Optional independently extracted source swatches. Exact native 2x2
  * uniform patches remain protected, even if not in this palette. */
 palette?:readonly V2Rgb[];
 /** Diagnostic comparison to mildly noisy endpoints. Default 0, at most
  * 3 encoded RGB levels. Never allows an exact protected patch to merge. */
 directTolerance?:number;
 /** Finite work cap, independent of printing equipment. */
 maxWork?:number;
}
export interface V5EdgeInkWitness {rgb:V2Rgb;purePixels:number;pureMass:number;contributionMass:number;coverage:number}
export interface V5EdgeUnmixReport {
 diagnosticOnly:true;canPrice:false;
 complete:boolean;
 reason:'accepted'|'invalid-input'|'work-limit'|'anchor-limit'|'no-anchors'|'unresolved-pixels'|'no-edge-evidence';
 palette:V2Rgb[];
 visiblePixels:number;directPixels:number;edgePixels:number;unresolvedPixels:number;
 /** Alpha-weighted digital coverage, independent of the current substrate. */
 coverage:number;
 witnesses:V5EdgeInkWitness[];
 maxReconstructionError:number|null;maxGeometryError:number|null;
 /** Distinct authored-like uniform or wide structures and nonopaque mixtures are not silently dropped. */
 rejected:{partial:number;noLocalPair:number;notHalfPlane:number;uniformRibbon:number};
 /** Exact source replay only when complete; hidden RGB and alpha preserved. */
 predicted?:Uint8ClampedArray;
 /** One or two ink ids per source pixel; secondary and weights are only
  * digital fractional coverage. -1 indicates transparent/unresolved. */
 assignments?:Int16Array;
 secondary?:Int16Array;
 secondaryWeight?:Uint8Array;
 work:number;
}
interface Mix {a:number;b:number;t:number;error:number}
function mixture(p:V2Rgb,a:V2Rgb,b:V2Rgb):{t:number;error:number}|undefined{
 const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],den=x*x+y*y+z*z;
 if(den<30**2)return;
 const t=((p[0]-a[0])*x+(p[1]-a[1])*y+(p[2]-a[2])*z)/den;
 if(t<-.015||t>1.015)return;
 const q=clamp(t),error=Math.max(Math.abs(p[0]-a[0]-q*x),Math.abs(p[1]-a[1]-q*y),Math.abs(p[2]-a[2]-q*z));
 return {t:q,error};
}
// Square area projected onto a normal. The sum of two independent uniform
// variables (abs(nx), abs(ny)) has a trapezoidal density, not a sigmoid.
function squareCdf(d:number,a:number,b:number){
 if(d<=0)return 0;if(d>=a+b)return 1;
 if(b<1e-10)return d/a;
 if(d<b)return d*d/(2*a*b);
 if(d<=a)return (d-b/2)/a;
 return 1-(a+b-d)**2/(2*a*b);
}
function inverseSquare(t:number,a:number,b:number){
 if(b<1e-10)return a*t;
 const cut=b/(2*a);
 return t<cut?Math.sqrt(2*a*b*t):t<=1-cut?a*t+b/2:a+b-Math.sqrt(2*a*b*(1-t));
}
/** Exported for exact synthetic fixture generation; angle is a unit normal
 * toward the second color; d is the threshold along the projected unit square. */
export function screenV5SquareCoverage(dx:number,dy:number,nx:number,ny:number,t:number):number{
 const a=Math.max(Math.abs(nx),Math.abs(ny)),b=Math.min(Math.abs(nx),Math.abs(ny));
 if(!(a>0)||!Number.isFinite(t))return 0;
 return squareCdf(inverseSquare(clamp(t),a,b)+nx*dx+ny*dy,a,b);
}
function geometryFit(t:number,near:readonly {dx:number;dy:number;t:number}[],budget:(n:number)=>boolean):number|undefined{
 // 5-degree coarse normals, refined to 0.5 degrees. A trial is charged by
 // the number of local coverage comparisons before doing any work.
 let angle=0,best=Infinity,bestMean=Infinity;
 const evaluate=(theta:number)=>{
  if(!budget(near.length))return false;
  const nx=Math.cos(theta),ny=Math.sin(theta),a=Math.max(Math.abs(nx),Math.abs(ny)),b=Math.min(Math.abs(nx),Math.abs(ny)),d=inverseSquare(t,a,b);
  let mx=0,total=0;
  for(const s of near){const e=Math.abs(squareCdf(d+nx*s.dx+ny*s.dy,a,b)-s.t);mx=Math.max(mx,e);total+=e;}
  if(mx<best-1e-12||Math.abs(mx-best)<1e-12&&total<bestMean){best=mx;bestMean=total;angle=theta;}
  return true;
 };
 for(let i=0;i<72;i++)if(!evaluate(i*Math.PI/36))return undefined;
 const coarse=angle;
 for(let i=-10;i<=10;i++)if(!evaluate(coarse+i*Math.PI/360))return undefined;
 return best<=.055&&bestMean/near.length<=.022?best:Infinity;
}
/** Detect exact/very mildly noisy source edge interpolation. A complete
 * result means every visible texel has a digital explanation, including
 * the smallest marks; an unresolved texel invalidates the palette proposal.
 * A successful flat palette without edges is deliberately tagged separately
 * so callers do not confuse it with novel edge evidence.
 */
export function diagnoseScreenV5EdgeUnmix(data:Pixels,w:number,h:number,options:V5EdgeUnmixOptions={}):V5EdgeUnmixReport{
 const out:V5EdgeUnmixReport={diagnosticOnly:true,canPrice:false,complete:false,reason:'invalid-input',palette:[],visiblePixels:0,directPixels:0,edgePixels:0,unresolvedPixels:0,coverage:0,witnesses:[],maxReconstructionError:null,maxGeometryError:null,rejected:{partial:0,noLocalPair:0,notHalfPlane:0,uniformRibbon:0},work:0};
 if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!finiteInt(w,1,8192)||!finiteInt(h,1,8192)||w*h>MAX_PIXELS||data.length!==w*h*4||!options||typeof options!=='object')return out;
 const tolerance=options.directTolerance??0,maxWork=options.maxWork??80_000_000;
 if(!finiteInt(tolerance,0,3)||!finiteInt(maxWork,1,MAX_WORK)||options.palette!==undefined&&(!Array.isArray(options.palette)||options.palette.length<1||options.palette.length>MAX_COLORS||options.palette.some(c=>!Array.isArray(c)||c.length!==3||c.some(v=>!finiteInt(v,0,255)))))return out;
 const n=w*h,anchors=new Map<number,number>();let exhausted=false;
 const pay=(cost:number)=>{if(out.work+cost>maxWork){exhausted=true;return false;}out.work+=cost;return true;};
 const add=(k:number)=>{if(!anchors.has(k)){if(anchors.size>=MAX_COLORS)return false;anchors.set(k,anchors.size);}return true;};
 // Exact adjacent stable source colors are retained independently of area
 // and supplied candidates. Alpha need not be fully opaque: a stable
 // low-opacity authored swatch can still be a genuinely distinct color.
 if(!pay(n*3)){out.reason='work-limit';return out;}
 for(let y=0;y+1<h;y++)for(let x=0;x+1<w;x++){
  const p=y*w+x,a=data[4*p+3];if(!a)continue;const k=key(data,p);
  if(data[4*(p+1)+3]===a&&data[4*(p+w)+3]===a&&data[4*(p+w+1)+3]===a&&key(data,p+1)===k&&key(data,p+w)===k&&key(data,p+w+1)===k)
   if(!add(k)){out.reason='anchor-limit';return out;}
 }
 if(options.palette)for(const c of options.palette)if(!add(hexKey(c))){out.reason='anchor-limit';return out;}
 if(!anchors.size){out.reason='no-anchors';return out;}
 const palette=Array.from(anchors.keys(),rgb),labels=new Int16Array(n).fill(-1),secondary=new Int16Array(n).fill(-1),mixWeight=new Uint8Array(n),pure=new Uint32Array(palette.length),masses=new Float64Array(palette.length),contributions=new Float64Array(palette.length);
 const nearRgb=(p:number,c:V2Rgb)=>Math.max(Math.abs(data[4*p]-c[0]),Math.abs(data[4*p+1]-c[1]),Math.abs(data[4*p+2]-c[2]));
 let total=0,modeled=0,maxErr=0,maxGeom=0;
 if(!pay(n*(1+(tolerance?palette.length:0)))){out.reason='work-limit';return out;}
 for(let p=0;p<n;p++){
  const a=data[4*p+3];if(!a)continue;out.visiblePixels++;total+=a/255;
  let j=anchors.get(key(data,p));
  if(j===undefined&&tolerance){
   let best=tolerance+1,amb=false;
   for(let id=0;id<palette.length;id++){const d=nearRgb(p,palette[id]);if(d<best){j=id;best=d;amb=false;}else if(d===best){amb=true;}}
   if(amb)j=undefined;
  }
  if(j!==undefined){labels[p]=j;pure[j]++;masses[j]+=a/255;contributions[j]+=a/255;out.directPixels++;modeled+=a/255;maxErr=Math.max(maxErr,nearRgb(p,palette[j]));}
 }
 out.palette=palette.slice();
 if(!total){out.reason='no-anchors';return out;}
 const at=(x:number,y:number)=>x>=0&&x<w&&y>=0&&y<h?y*w+x:-1;
 const exactLocal=(x:number,y:number,dx:number,dy:number):{id:number;k:number}|undefined=>{
  // Endpoint sample is not merely another edge pixel. Require another
  // same source endpoint in its immediate neighborhood;
  // no gaps/alpha holes are traversed.
  for(let k=1;k<=3;k++){
   const q=at(x+k*dx,y+k*dy);if(q<0||data[4*q+3]!==255)return;
   const id=secondary[q]>=0?-1:labels[q];if(id<0)continue;
   const qx=q%w,qy=Math.floor(q/w);let supported=false;
   for(let yy=-1;yy<=1;yy++)for(let xx=-1;xx<=1;xx++){if(!xx&&!yy)continue;const r=at(qx+xx,qy+yy);if(r>=0&&secondary[r]<0&&labels[r]===id&&data[4*r+3]===255)supported=true;}
   if(!supported)return;
   return {id,k};
  }
  return;
 };
 const getMix=(p:number,a:number,b:number)=>mixture(rgb(key(data,p)),palette[a],palette[b]);
 for(let p=0;p<n;p++){
  const ap=data[4*p+3];if(!ap||labels[p]>=0)continue;
  if(ap!==255){out.rejected.partial++;continue;}
  if(!pay(160)){out.reason='work-limit';break;}
  const x=p%w,y=Math.floor(p/w),pairs=new Map<string,Mix>();
  for(const [dx,dy] of AXES){
   const left=exactLocal(x,y,-dx,-dy),right=exactLocal(x,y,dx,dy);
   if(!left||!right||left.id===right.id||left.k+right.k-1>2)continue;
   const a=Math.min(left.id,right.id),b=Math.max(left.id,right.id),mix=getMix(p,a,b);
   if(!mix||mix.error>1.6||mix.t<=0||mix.t>=1)continue;
   pairs.set(a+':'+b,{a,b,...mix});
  }
  if(!pairs.size){out.rejected.noLocalPair++;continue;}
  let best:Mix|undefined,bestGeometry=Infinity,hasVariability=false,foundGeometry=false;
  for(const m of pairs.values()){
   if(!pay(72)){exhausted=true;break;}
   const neighborhood:{dx:number;dy:number;t:number}[]=[];let foreign=false,hasA=false,hasB=false,vary=false;
   // Same half-plane must explain the full visible 5x5 sample footprint.
   // No third color can hide a pairwise residual inside the local witness.
   for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
    if(!dx&&!dy)continue;const q=at(x+dx,y+dy);
    if(q<0)continue;if(data[4*q+3]!==255){foreign=true;continue;}
    const j=secondary[q]>=0?-1:labels[q];
    if(j===m.a){hasA=true;neighborhood.push({dx,dy,t:0});continue;}
    if(j===m.b){hasB=true;neighborhood.push({dx,dy,t:1});continue;}
    if(j>=0){foreign=true;continue;}
    const v=getMix(q,m.a,m.b);
    if(!v||v.error>1.6){foreign=true;continue;}
    if(v.t>0&&v.t<1&&Math.abs(v.t-m.t)>.075)vary=true;
    neighborhood.push({dx,dy,t:v.t});
   }
   if(foreign||!hasA||!hasB||neighborhood.length<8)continue;
   if(!vary)continue;
   hasVariability=true;
   const gm=geometryFit(m.t,neighborhood,pay);
   if(gm===undefined){exhausted=true;break;}
   if(!Number.isFinite(gm))continue;
   foundGeometry=true;
   if(!best||gm<bestGeometry-1e-9||Math.abs(gm-bestGeometry)<=1e-9&&m.error<best.error){best=m;bestGeometry=gm;}
  }
  if(exhausted){out.reason='work-limit';break;}
  if(!best){if(!hasVariability)out.rejected.uniformRibbon++;else if(!foundGeometry)out.rejected.notHalfPlane++;continue;}
  // Store digital fractional coverage / replay. The quantization error
  // from the 8-bit coverage field is explicitly included below.
  const a=best.a,b=best.b,t=Math.round(255*best.t),q=t/255;
  const predicted:V2Rgb=palette[a].map((v,k)=>Math.round(v*(1-q)+palette[b][k]*q)) as unknown as V2Rgb;
  const err=nearRgb(p,predicted);
  if(err>2){out.rejected.notHalfPlane++;continue;}
  labels[p]=a;secondary[p]=b;mixWeight[p]=t;
  contributions[a]+=1-q;contributions[b]+=q;modeled++;out.edgePixels++;
  maxErr=Math.max(maxErr,err);maxGeom=Math.max(maxGeom,bestGeometry);
 }
 out.unresolvedPixels=out.visiblePixels-out.directPixels-out.edgePixels;
 out.coverage=100*modeled/total;
 out.maxReconstructionError=maxErr;out.maxGeometryError=out.edgePixels?maxGeom:null;
 out.witnesses=palette.map((c,i)=>({rgb:c,purePixels:pure[i],pureMass:masses[i],contributionMass:contributions[i],coverage:100*contributions[i]/total}));
 if(exhausted){out.reason='work-limit';return out;}
 // No unused supplied swatch gets counted, and no explanation can use a
 // pigment with no source evidence of its own.
 out.palette=out.witnesses.filter(v=>v.purePixels>0).map(v=>v.rgb);
 out.witnesses=out.witnesses.filter(v=>v.purePixels>0);
 if(out.unresolvedPixels){out.reason='unresolved-pixels';return out;}
 if(!out.edgePixels){out.reason='no-edge-evidence';return out;}
 if(!pay(n)){out.reason='work-limit';return out;}
 const pred=new Uint8ClampedArray(data);
 for(let p=0;p<n;p++){
  if(!data[4*p+3])continue;
  const id=labels[p],b=secondary[p],t=mixWeight[p]/255;
  if(id<0){out.reason='unresolved-pixels';return out;}
  for(let k=0;k<3;k++)pred[4*p+k]=Math.round(palette[id][k]*(1-t)+(b<0?palette[id][k]:palette[b][k])*t);
 }
 // Compact assignments after filtering unused supplied swatches.
 const remap=new Map(out.palette.map((c,i)=>[hexKey(c),i]));
 for(let p=0;p<n;p++){
  if(labels[p]>=0)labels[p]=remap.get(hexKey(palette[labels[p]]))!;
  if(secondary[p]>=0)secondary[p]=remap.get(hexKey(palette[secondary[p]]))!;
 }
 out.complete=true;out.reason='accepted';out.predicted=pred;out.assignments=labels;out.secondary=secondary;out.secondaryWeight=mixWeight;
 return out;
}
