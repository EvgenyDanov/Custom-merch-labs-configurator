import type {V2Rgb} from './screenV2Regions';
import {validateV4Spatial,type V4SpatialValidation} from './screenV4SpatialValidation';

type Pixels=Uint8Array|Uint8ClampedArray;
type Domain='srgb'|'linear';
type Vec=readonly [number,number,number];
interface Anchor {rgb:V2Rgb;literalPixels:number;boundaryPixels:number;alphaBands:number;detachedComponents:number;sharpAccentComponents:number}
interface CrossingEvidence {inks:number[];pixels:number;isolatedVariation:number[];independentWindows:number;pureContacts:number[];order:number[];orderAmbiguous:boolean}
export interface V5RasterOpacityProposal {
  domain:Domain;palette:V2Rgb[];anchors:Anchor[];predicted:Uint8ClampedArray;
  /** Visible contribution in straight-alpha source-over only. Not physical film or hidden lower-layer density. */
  visibleWeights:Float32Array[];validation:V4SpatialValidation;crossings:CrossingEvidence[];
  purePixels:number;mixedPixels:number;diagnosticOnly:true;physicalInkCountCertified:false;
}
export interface V5RasterOpacityResult {reason:'accepted'|'invalid-input'|'work-limit'|'no-transparent-anchors'|'anchor-overflow'|'no-complete-digital-fit'|'ambiguous-model'|'straight-only'|'ambiguous-local-structure'|'no-independent-crossing';work:number;anchors:Anchor[];proposal?:V5RasterOpacityProposal;domainReasons?:Partial<Record<Domain,string>>;diagnosticOnly:true}
const MAX=262144,MAX_WORK=64_000_000,MAX_ANCHORS=6,MAX_COMPONENTS=65536;
const key=(d:Pixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];
const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const dist=(a:Vec,b:Vec)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const lin=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const enc=(v:number)=>v<=.0031308?v*12.92:1.055*clamp(v)**(1/2.4)-.055;
const toDomain=(c:V2Rgb,mode:Domain):Vec=>[0,1,2].map(i=>mode==='srgb'?c[i]/255:lin(c[i]/255)) as unknown as Vec;
const fromDomain=(c:Vec,mode:Domain):V2Rgb=>[0,1,2].map(i=>Math.round(clamp(mode==='srgb'?c[i]:enc(c[i]))*255)) as unknown as V2Rgb;
const dirs=[[1,0],[-1,0],[0,1],[0,-1]] as const;
const bits=(x:number)=>{let n=0;for(;x;x&=x-1)n++;return n;};
class Budget {used=0;exhausted=false;constructor(readonly max:number){} pay(n:number){if(this.used+n>this.max){this.exhausted=true;return false;}this.used+=n;return true;}}
/** Use actual connected exact RGB source components meeting a transparent silhouette,
 * rather than treating every flat interior overprint plateau as a new pigment. */
function discover(d:Pixels,w:number,h:number,b:Budget):Anchor[]|undefined {
 const n=w*h,seen=new Uint8Array(n),queue=new Int32Array(n),stats=new Map<number,{n:number;boundary:number;bands:number;detached:number;accent:number}>();
 const index=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?y*w+x:-1;
 let components=0;
 for(let p=0;p<n;p++){
  if(!b.pay(1))return;if(seen[p]||!d[p*4+3])continue;
  const k=key(d,p);let head=0,end=1,opaque=0,alphaBands=0,boundary=0,clearBoundary=0,x0=w,x1=-1,y0=h,y1=-1;
  queue[0]=p;seen[p]=1;
  while(head<end){if(!b.pay(5))return;const q=queue[head++],x=q%w,y=Math.floor(q/w),a=d[q*4+3];x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);opaque+=Number(a===255);alphaBands|=1<<(a>>4);
   for(const [dx,dy] of dirs){const r=index(x+dx,y+dy);if(r<0)continue;const ra=d[r*4+3];if(!ra){clearBoundary++;boundary++;continue;}const rk=key(d,r);if(rk===k){if(!seen[r]){seen[r]=1;queue[end++]=r;}continue;}boundary++;}
  }
  const span=Math.max(x1-x0+1,y1-y0+1);
  if(++components>MAX_COMPONENTS){b.exhausted=true;return;}
  const s=stats.get(k)??{n:0,boundary:0,bands:0,detached:0,accent:0};s.n+=end;
  // Stable exact chroma close to a genuine transparent silhouette (not the canvas edge).
  if(end>=8&&span>=5&&clearBoundary>=4){s.boundary+=clearBoundary;s.bands|=alphaBands;}
  // A detached one-pixel or thin literal mark is positive evidence even if it is tiny.
  if(clearBoundary>=2&&clearBoundary===boundary&&(end>=2||opaque===1)||opaque===end&&span>=6&&clearBoundary>=Math.max(8,boundary*.5)){s.detached++;s.boundary+=clearBoundary;s.bands|=alphaBands;}
  stats.set(k,s);
 }
 const anchors=new Map<number,Anchor>();
 const add=(k:number)=>{const s=stats.get(k)!;anchors.set(k,{rgb:rgb(k),literalPixels:s.n,boundaryPixels:s.boundary,alphaBands:bits(s.bands),detachedComponents:s.detached,sharpAccentComponents:s.accent});};
 for(const [k,s] of stats)if(s.detached>0||s.boundary>=8&&s.n>=20&&bits(s.bands)>=3)add(k);
 if(!anchors.size||anchors.size>MAX_ANCHORS)return [...anchors.values()];
 // Do not seed an opaque interior stripe: overprint can create literal
 // opaque stripes too. Any unmodeled stripe remains an unexplained RGB;
 // independently authored same-chord stripes are guarded by spatial tests.
 return [...anchors.values()].sort((a,b)=>a.rgb[0]-b.rgb[0]||a.rgb[1]-b.rgb[1]||a.rgb[2]-b.rgb[2]);
}
interface Fit {ids:number[];weights:number[];mask:number;error:number;prediction:V2Rgb}
function candidates(c:V2Rgb,p:V2Rgb[],mode:Domain,b:Budget):Fit[]|undefined {
 const exact=p.findIndex(v=>dist(v,c)===0);if(exact>=0)return [{ids:[exact],weights:[1],mask:1<<exact,error:0,prediction:c}];
 const near=p.flatMap((v,i)=>dist(v,c)<=1?[i]:[]);if(near.length)return near.map(i=>({ids:[i],weights:[1],mask:1<<i,error:dist(c,p[i]),prediction:p[i]}));
 const cp=p.map(v=>toDomain(v,mode)),fits:Fit[]=[];
 const add=(ids:number[],weights:number[])=>{if(weights.some(x=>x<.004||x>1.001))return;const v=[0,1,2].map(k=>ids.reduce((s,i,j)=>s+cp[i][k]*weights[j],0)) as unknown as Vec;const prediction=fromDomain(v,mode),error=dist(c,prediction);if(error<=2)fits.push({ids,weights,mask:ids.reduce((s,i)=>s|1<<i,0),error,prediction});};
 // Inverse quantization: work in the authored compositing domain, but
 // bound the forward error in encoded RGB byte space. A dark sRGB channel
 // has much narrower linear-space quantization intervals than a light one.
 const bound=(x:number)=>mode==='srgb'?clamp(x/255):lin(clamp(x/255));
 for(let i=0;i<cp.length;i++)for(let j=i+1;j<cp.length;j++){
  if(!b.pay(1))return;const u=sub(cp[j],cp[i]);if(dot(u,u)<.0004)continue;
  for(const tol of [.50001,1.49999,2.49999]){let lo=.004,hi=.996;for(let k=0;k<3;k++){
   const a=bound(c[k]-tol)-cp[i][k],z=bound(c[k]+tol)-cp[i][k];if(Math.abs(u[k])<1e-12){if(a>0||z<0)lo=1;continue;}const l=a/u[k],h=z/u[k];lo=Math.max(lo,Math.min(l,h));hi=Math.min(hi,Math.max(l,h));
  }if(lo<=hi){const t=(lo+hi)/2;add([i,j],[1-t,t]);break;}}
 }
 if(fits.some(f=>f.error===0))return fits.filter(f=>f.error===0);
 // Clip the simplex polygon by all six RGB quantization half planes.
 // Reject degenerate nearly collinear source anchors instead of inventing
 // an unstable third contribution from rounding noise.
 for(let i=0;i<cp.length;i++)for(let j=i+1;j<cp.length;j++)for(let k=j+1;k<cp.length;k++){
  if(!b.pay(1))return;const u=sub(cp[j],cp[i]),v=sub(cp[k],cp[i]),uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),d=uu*vv-uv*uv;if(d<.000001*uu*vv)continue;
  for(const tol of [.50001,1.49999,2.49999]){
   let poly:number[][]=[[.004,.004],[.992,.004],[.004,.992]];
   const clip=(a:number,b:number,c:number)=>{const next:number[][]=[];for(let q=0;q<poly.length;q++){const p=poly[q],r=poly[(q+1)%poly.length],s=a*p[0]+b*p[1]-c,t=a*r[0]+b*r[1]-c;if(s<=0)next.push(p);if((s<=0)!==(t<=0)){const f=s/(s-t);next.push([p[0]+f*(r[0]-p[0]),p[1]+f*(r[1]-p[1])]);}}poly=next;};
   for(let c0=0;c0<3;c0++){clip(u[c0],v[c0],bound(c[c0]+tol)-cp[i][c0]);clip(-u[c0],-v[c0],cp[i][c0]-bound(c[c0]-tol));}
   if(poly.length){const x=poly.reduce((s,q)=>s+q[0],0)/poly.length,y=poly.reduce((s,q)=>s+q[1],0)/poly.length;add([i,j,k],[1-x-y,x,y]);break;}
  }
 }
 const best=Math.min(...fits.map(f=>f.error));const sparse=Math.min(...fits.filter(f=>f.error===best).map(f=>f.ids.length));return fits.filter(f=>f.error===best&&f.ids.length===sparse);
}
const permutations=(x:number[]):number[][]=>x.length===1?[x]:x.flatMap((v,i)=>permutations(x.filter((_,j)=>i!==j)).map(p=>[v,...p]));
interface DomainOutput {reason:string;proposal?:V5RasterOpacityProposal}
function model(d:Pixels,w:number,h:number,anchors:Anchor[],mode:Domain,b:Budget):DomainOutput {
 const n=w*h,p=anchors.map(a=>a.rgb),cache=new Map<number,Fit[]>(),choices:(Fit[]|undefined)[]=new Array(n),allowed=new Uint8Array(n),reached=new Uint8Array(n),queue=new Int32Array(n);
 const index=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?y*w+x:-1;
 for(let i=0;i<n;i++){if(!b.pay(1))return {reason:'work-limit'};if(!d[i*4+3])continue;const k=key(d,i);let f=cache.get(k);if(!f){f=candidates(rgb(k),p,mode,b);if(!f)return {reason:'work-limit'};if(cache.size<32768)cache.set(k,f);}if(!f.length)return {reason:'unfit RGB'};choices[i]=f;for(const z of f)allowed[i]|=z.mask;}
 // Every visible contributor must connect through supported pixels to
 // a literal source endpoint. A remote swatch across transparency cannot
 // explain a deliberately authored intermediate-colored detached mark.
 for(let ink=0;ink<p.length;ink++){
  if(!b.pay(n))return {reason:'work-limit'};const bit=1<<ink;let head=0,end=0;
  for(let i=0;i<n;i++){const f=choices[i];if(f?.length===1&&f[0].mask===bit){reached[i]|=bit;queue[end++]=i;}}
  while(head<end){if(!b.pay(5))return {reason:'work-limit'};const i=queue[head++],x=i%w,y=Math.floor(i/w);for(const [dx,dy] of dirs){const r=index(x+dx,y+dy);if(r>=0&&allowed[r]&bit&&!(reached[r]&bit)){reached[r]|=bit;queue[end++]=r;}}}
 }
 let purePixels=0,mixedPixels=0;const fits:(Fit|undefined)[]=new Array(n),weights=p.map(()=>new Float32Array(n)),predicted=new Uint8ClampedArray(d);
 for(let i=0;i<n;i++){if(!b.pay(1))return {reason:'work-limit'};const c=choices[i];if(!c)continue;const f=c.filter(z=>(z.mask&reached[i])===z.mask);if(f.length!==1)return {reason:f.length?'ambiguous local fit':'unconnected color'};const z=f[0];fits[i]=z;z.ids.forEach((v,j)=>weights[v][i]=z.weights[j]*d[4*i+3]/255);predicted.set(z.prediction,i*4);if(z.ids.length===1)purePixels++;else mixedPixels++;}
 if(!mixedPixels)return {reason:'straight-only'};
 // A coherent abrupt thin chord-colored line or isolated opaque pixel in a
 // translucent mixing field must not borrow a distant crossing proof. Detect
 // exact RGBA components and inspect both sides, rather than a blanket area cutoff.
 const visited=new Uint8Array(n);
 for(let start=0;start<n;start++){
  const f=fits[start];if(!b.pay(1))return {reason:'work-limit'};if(visited[start]||!f||f.ids.length<2)continue;
  let head=0,end=1,x0=w,x1=-1,y0=h,y1=-1,sharp=0,boundary=0,lowerAlpha=0,continuous=0;const k=key(d,start),a=d[4*start+3];queue[0]=start;visited[start]=1;
  while(head<end){if(!b.pay(5))return {reason:'work-limit'};const i=queue[head++],x=i%w,y=Math.floor(i/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
   for(const [dx,dy] of dirs){const r=index(x+dx,y+dy);if(r<0)continue;if(fits[r]?.ids.length!>1&&key(d,r)===k&&d[4*r+3]===a){if(!visited[r]){visited[r]=1;queue[end++]=r;}continue;}
    if(!fits[r])continue;boundary++;const e=Math.max(...weights.map(v=>Math.abs(v[i]-v[r])));if(e>.12)sharp++;else if(e<=.045)continuous++;if(d[r*4+3]<a-30)lowerAlpha++;
   }
  }
  const span=Math.max(x1-x0+1,y1-y0+1),minor=Math.min(x1-x0+1,y1-y0+1);
  if((end===1&&a===255&&lowerAlpha>=3)||(span>=12&&minor<=2&&sharp>=Math.max(4,boundary*.5)))return {reason:'independent narrow/opaque mark'};
  // Wide abrupt flat spot with no compatible continuation may be authored;
  // a repeated small texture plateau is not rejected merely for step changes.
  if(end>=100&&span>=15&&continuous===0&&sharp>=Math.max(8,boundary*.95))return {reason:'ambiguous abrupt flat spot'};
 }
 // Thin authored marks can vary RGBA every pixel. A local isolated
 // excursion between two mutually compatible opposite neighbors is stronger
 // evidence than counting same-RGBA components. Reject coherent excursions.
 const anomalies=new Uint8Array(n),distance=(a:number,c:number)=>Math.max(...weights.map(v=>Math.abs(v[a]-v[c])));
 for(let i=0;i<n;i++){
  if(!b.pay(10))return {reason:'work-limit'};if(!fits[i]||fits[i]!.ids.length<2)continue;
  const x=i%w,y=Math.floor(i/w);
  for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
   const a=index(x-dx,y-dy),c=index(x+dx,y+dy);if(a<0||c<0||!fits[a]||!fits[c])continue;
   if(distance(a,c)<.045&&distance(i,a)>.12&&distance(i,c)>.12){anomalies[i]=1;break;}
  }
 }
 for(let i=0;i<n;i++)if(anomalies[i]){let head=0,end=1;anomalies[i]=0;queue[0]=i;while(head<end){if(!b.pay(9))return {reason:'work-limit'};const q=queue[head++],x=q%w,y=Math.floor(q/w);for(const [dx,dy]of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){const r=index(x+dx,y+dy);if(r>=0&&anomalies[r]){anomalies[r]=0;queue[end++]=r;}}}if(end>=8)return {reason:'independent narrow varying mark'};}
 const crossings:CrossingEvidence[]=[],seen=new Uint8Array(n);
 for(let start=0;start<n;start++){
  const f=fits[start];if(!b.pay(1))return {reason:'work-limit'};if(seen[start]||!f||f.ids.length<2)continue;
  // Components include pair and triple intersections connected through the
  // same mixed field. All active contributor pairs must have independent
  // density variation, not simply a monotonic one-dimensional RGB ramp.
  let head=0,end=1;seen[start]=1;queue[0]=start;const ids=new Set<number>(),contacts=new Map<number,number>();
  while(head<end){if(!b.pay(5))return {reason:'work-limit'};const i=queue[head++],x=i%w,y=Math.floor(i/w);for(const ink of fits[i]!.ids)ids.add(ink);
   for(const [dx,dy]of dirs){const r=index(x+dx,y+dy),z=r<0?undefined:fits[r];if(!z)continue;if(z.ids.length>1){if(!seen[r]){seen[r]=1;queue[end++]=r;}}else{const k=z.ids[0];if(fits[i]!.ids.includes(k))contacts.set(k,(contacts.get(k)??0)+1);}}
  }
  const inkIds=[...ids].sort((a,b)=>a-b);if(end<16||inkIds.length>3||inkIds.some(k=>(contacts.get(k)??0)<2))return {reason:'no local pure contacts'};
  // Try z order candidates. Visible contributor masks are fixed regardless
  // of ordering; hidden layer opacities are reconstructed only for diagnostics.
  const accepted:CrossingEvidence[]=[];
  for(const order of permutations(inkIds)){
   const massAt=(i:number)=>{if(i<0||!fits[i])return;let remain=1;const a=order.map(k=>weights[k][i]);for(let k=a.length-1;k>=0;k--){const visible=a[k];a[k]=remain>1e-6?clamp(visible/remain):0;remain-=visible;}return a;};
   const isolated=order.map(()=>0);let windows=0;const seenPairs=new Set<string>();
   for(let j=0;j<end;j+=3){if(!b.pay(48))return {reason:'work-limit'};const i=queue[j],x=i%w,y=Math.floor(i/w);
    for(const radius of [2,5,9]){
     // Multi-radius directional differences tolerate authored grain and
     // stepwise density bands. Require distinct, independent variations.
     for(const [dx,dy,ex,ey] of [[1,0,0,1],[1,1,1,-1]]){
      const a=massAt(index(x-radius*dx,y-radius*dy)),z=massAt(index(x+radius*dx,y+radius*dy)),c=massAt(index(x-radius*ex,y-radius*ey)),k=massAt(index(x+radius*ex,y+radius*ey));if(!a||!z||!c||!k)continue;
      const u=a.map((v,m)=>z[m]-v),v=c.map((s,m)=>k[m]-s);
      for(let m=0;m<order.length;m++){
       if(Math.abs(u[m])>.06&&u.every((d,q)=>q===m||Math.abs(d)<.035))isolated[m]++;
       if(Math.abs(v[m])>.06&&v.every((d,q)=>q===m||Math.abs(d)<.035))isolated[m]++;
       for(let q=m+1;q<order.length;q++){const un=Math.hypot(u[m],v[m]),vn=Math.hypot(u[q],v[q]);if(un>.07&&vn>.07&&Math.abs(u[m]*v[q]-u[q]*v[m])>.45*un*vn){windows++;seenPairs.add(m+':'+q);}}
      }
     }
    }
   }
   if(windows>=4&&isolated.every(x=>x>=2)&&seenPairs.size===order.length*(order.length-1)/2)accepted.push({inks:inkIds,pixels:end,isolatedVariation:isolated,independentWindows:windows,pureContacts:inkIds.map(x=>contacts.get(x)??0),order,orderAmbiguous:false});
  }
  if(!accepted.length)return {reason:'no independent mask variation'};
  accepted.sort((a,b)=>b.independentWindows-a.independentWindows);crossings.push({...accepted[0],orderAmbiguous:accepted.length>1});
 }
 const validation=validateV4Spatial(d,predicted,w,h);if(!validation.accepted)return {reason:'spatial fidelity'};
 return {reason:'accepted',proposal:{domain:mode,palette:p,anchors,predicted,visibleWeights:weights,validation,crossings,purePixels,mixedPixels,diagnosticOnly:true,physicalInkCountCertified:false}};
}
/** Source-over digital hypothesis only. No known print model, press policy,
 * Pantone book, or color-count cap is used. Physical ink count is not certified. */
export function diagnoseV5RasterOpacity(d:Pixels,w:number,h:number,{maxWork=MAX_WORK}:{maxWork?:number}={}):V5RasterOpacityResult {
 const b=new Budget(maxWork),result=(reason:V5RasterOpacityResult['reason'],anchors:Anchor[]=[],domainReasons?:V5RasterOpacityResult['domainReasons'],proposal?:V5RasterOpacityProposal):V5RasterOpacityResult=>({reason,anchors,work:b.used,domainReasons,proposal,diagnosticOnly:true});
 if(!(d instanceof Uint8Array||d instanceof Uint8ClampedArray)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>MAX||w>2048||h>2048||d.length!==4*w*h||!Number.isSafeInteger(maxWork)||maxWork<1||maxWork>MAX_WORK)return result('invalid-input');
 const anchors=discover(d,w,h,b);if(!anchors)return result('work-limit');if(anchors.length<2)return result('no-transparent-anchors',anchors);if(anchors.length>MAX_ANCHORS)return result('anchor-overflow',anchors);
 const srgb=model(d,w,h,anchors,'srgb',b),linear=model(d,w,h,anchors,'linear',b),reasons={srgb:srgb.reason,linear:linear.reason};
 if(b.exhausted)return result('work-limit',anchors,reasons);
 if(srgb.proposal&&linear.proposal)return result('ambiguous-model',anchors,reasons);
 const proposal=srgb.proposal??linear.proposal;if(proposal)return result('accepted',anchors,reasons,proposal);
 return result(srgb.reason==='straight-only'||linear.reason==='straight-only'?'straight-only':Object.values(reasons).some(x=>x==='no independent mask variation')?'no-independent-crossing':Object.values(reasons).some(x=>x.includes('mark')||x.includes('spot')||x.includes('contacts')||x.includes('local'))?'ambiguous-local-structure':'no-complete-digital-fit',anchors,reasons);
}
