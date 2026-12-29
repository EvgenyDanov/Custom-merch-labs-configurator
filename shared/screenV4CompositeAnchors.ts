/** Offline-only V4.2 research: candidate inks from connected observed modes,
 * protected local topology and convex extremes. Encoded-RGB source-over is
 * a digital inverse, not physical color separation. Multiple latent layers
 * and a deliberately authored pre-mixed spot can be observationally identical.
 * Do not turn a low residual or this proposal into a physical form count. */
import type {V2Rgb} from './screenV2Regions';
import {validateV4Spatial,type V4SpatialValidation} from './screenV4SpatialValidation';
type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4CompositeAnchorsOptions {maxWork?:number;maxCandidateAnchors?:number;rgbTolerance?:number}
export interface V4CompositeAnchorEvidence {
 rgb:V2Rgb;pixels:number;components:number;largestExtent:number;opaquePixels:number;
 silhouetteComponents:number;opaqueComponents:number;lineComponents:number;lowAlphaComponents:number;isolatedComponents:number;abruptFlatComponents:number;
 protected:boolean;selectedBecause:'topology'|'observed-extreme'|'residual-mode';
}
export interface V4CompositeMixEvidence {inks:number[];pixels:number;connectedComponents:number;crossings:number;continuityFailures:number;endpointConnected:boolean;ordersTried:number;orderAmbiguous:true;}
export interface V4CompositeAnchorsProposal {
 palette:V2Rgb[];anchors:V4CompositeAnchorEvidence[];predicted:Uint8ClampedArray;
 /** Selected layer index and conditional premult contribution weights; up to
  * 3 layers, ordered bottom→top. Alpha is always exact original output. */
 indices:[Int16Array,Int16Array,Int16Array];weights:[Float32Array,Float32Array,Float32Array];opacities:[Float32Array,Float32Array,Float32Array];
 sourceAlpha:Uint8Array;coverage:number[];purePixels:number;mixedPixels:number;triplePixels:number;
 mixEvidence:V4CompositeMixEvidence[];validation:V4SpatialValidation;
 physicalInkCountCertified:false;orderAmbiguous:true;applicability:'not-assessed';
}
export interface V4CompositeAnchorsDiagnostic {
 complete:boolean;reason:'accepted'|'straight-only'|'invalid-input'|'work-limit'|'anchor-limit'|'no-anchors'|'unexplained-visible'|'ambiguous-visible'|'no-local-endpoint'|'independent-structure'|'no-crossing-proof'|'spatial-validation';
 candidatePalette:V2Rgb[];anchorEvidence:V4CompositeAnchorEvidence[];coherentModes:number;ambiguousPixels:number;unexplainedPixels:number;mixEvidence:V4CompositeMixEvidence[];
 diagnosticOnly:true;physicalInkCountCertified:false;proposal?:V4CompositeAnchorsProposal;work:number;
}
const MAX_N=1_048_576,MAX_MODES=4096,MAX_ANCHORS=16,MAX_WORK=64_000_000,DEFAULT_WORK=48_000_000;
const key=(d:Pixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const diff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const sub=(a:V2Rgb,b:V2Rgb):V2Rgb=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:V2Rgb,b:V2Rgb)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sat=(x:number)=>Math.max(0,Math.min(1,x));
const dirs=[[1,0],[0,1],[1,1],[1,-1],[-1,0],[0,-1],[-1,-1],[-1,1]] as const;
class Budget {work=0;exhausted=false;constructor(readonly max:number){}take(n=1){if(this.exhausted||this.work+n>this.max){this.exhausted=true;return false;}this.work+=n;return true;}}
interface Mode extends Omit<V4CompositeAnchorEvidence,'selectedBecause'|'protected'> {key:number;protected:boolean}
function connectedModes(data:Pixels,w:number,h:number,b:Budget):Map<number,Mode>|undefined {
 const n=w*h,seen=new Uint8Array(n),q=new Int32Array(n),modes=new Map<number,Mode>();
 const index=(x:number,y:number)=>x>=0&&x<w&&y>=0&&y<h?y*w+x:-1;
 for(let p=0;p<n;p++){
  if(!b.take())return;if(seen[p]||!data[4*p+3])continue;
  const k=key(data,p),color=rgb(k);q[0]=p;seen[p]=1;let head=0,end=1,x0=w,x1=0,y0=h,y1=0,lo=255,hi=0,opaque=0,trans=0,bound=0,far=0,highForeign=0,uniformForeign:V2Rgb|undefined,uniform=true;
  while(head<end){if(!b.take(4))return;const z=q[head++],x=z%w,y=Math.floor(z/w),alpha=data[4*z+3];x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);lo=Math.min(lo,alpha);hi=Math.max(hi,alpha);if(alpha===255)opaque++;
   for(const [dx,dy]of [[1,0],[-1,0],[0,1],[0,-1]]){const t=index(x+dx,y+dy);if(t<0)continue;const a=data[t*4+3];if(!a){trans++;bound++;continue;}const c=key(data,t);if(c===k){if(!seen[t]){seen[t]=1;q[end++]=t;}continue;}
    bound++;const v=rgb(c);if(diff(v,color)>=10||Math.abs(a-alpha)>=32)far++;if(a>=alpha+32)highForeign++;if(a>=247){if(uniformForeign&&diff(uniformForeign,v)>8)uniform=false;uniformForeign??=v;}else uniform=false;
   }
  }
  const cw=x1-x0+1,ch=y1-y0+1,span=Math.max(cw,ch),minor=Math.min(cw,ch),coherent=end>=4||span>=3&&end>=3;
  const isolated=end===1&&opaque===1&&(trans>=3||bound>=4&&far===bound&&uniform);
  if(!coherent&&!isolated)continue;
  // Pure-color evidence is spatial. Alpha variation alone (often generated
  // inside composite fields) does not make an anchor. Protect coherent opaque
  // source spots, real transparent silhouette continuations, independently
  // low-alpha/abrupt marks and narrow sharp source-color strokes.
  const silhouette=coherent&&trans>=3&&span>=4&&(hi-lo>=12||trans>=Math.max(4,bound*.25));
  const opaqueCore=coherent&&opaque>=Math.min(end,Math.max(3,Math.ceil(end*.7)));
  const line=coherent&&span>=6&&minor<=Math.max(2,span*.2)&&end>=span*.7&&far>=Math.max(4,bound*.5)&&hi-lo<=8;
  const lowAlpha=coherent&&hi<=64&&(highForeign>=3||trans>=3);
  // A broad flat interior mode may be a deliberate spot or a uniform
  // overprint. Record it explicitly, but don't promote from size alone.
  const abruptFlat=coherent&&end>=9&&hi-lo<=4&&far>=Math.max(5,bound*.8);
  let m=modes.get(k);if(!m){if(modes.size>=MAX_MODES){b.exhausted=true;return;}m={key:k,rgb:color,pixels:0,components:0,largestExtent:0,opaquePixels:0,silhouetteComponents:0,opaqueComponents:0,lineComponents:0,lowAlphaComponents:0,isolatedComponents:0,abruptFlatComponents:0,protected:false};modes.set(k,m);}
  m.pixels+=end;m.components++;m.largestExtent=Math.max(m.largestExtent,span);m.opaquePixels+=opaque;
  m.silhouetteComponents+=Number(silhouette);m.opaqueComponents+=Number(opaqueCore);m.lineComponents+=Number(line);m.lowAlphaComponents+=Number(lowAlpha);m.isolatedComponents+=Number(isolated);m.abruptFlatComponents+=Number(abruptFlat);
  m.protected||=silhouette||opaqueCore||line||lowAlpha||isolated;
 }
 return modes;
}
interface Mix {ids:number[];weights:number[];error:number;mask:number}
function pred(palette:readonly V2Rgb[],ids:number[],weights:number[]):V2Rgb{return [0,1,2].map(k=>ids.reduce((s,i,j)=>s+palette[i][k]*weights[j],0)) as unknown as V2Rgb;}
function pair(c:V2Rgb,a:V2Rgb,b:V2Rgb){const u=sub(b,a),d=dot(u,u),t=d?dot(sub(c,a),u)/d:0;return {t,error:diff(c,[a[0]+u[0]*t,a[1]+u[1]*t,a[2]+u[2]*t])};}
function triple(c:V2Rgb,a:V2Rgb,b:V2Rgb,d:V2Rgb){const u=sub(b,a),v=sub(d,a),p=sub(c,a),uu=dot(u,u),vv=dot(v,v),uv=dot(u,v),pu=dot(p,u),pv=dot(p,v),det=uu*vv-uv*uv;if(det<1e-8*Math.max(1,uu*vv))return;const x=(pu*vv-pv*uv)/det,y=(pv*uu-pu*uv)/det,w=[1-x-y,x,y];return {w,error:diff(c,[a[0]+u[0]*x+v[0]*y,a[1]+u[1]*x+v[1]*y,a[2]+u[2]*x+v[2]*y])};}
/** Low-order observed convex model, with direct literal anchors protected.
 * Fits are not proof: each participating color must be connected to an
 * actual pure observed endpoint in the artwork. */
function fits(c:V2Rgb,p:readonly V2Rgb[],tol:number,b:Budget,all=true):Mix[]|undefined {
 const exact=p.findIndex(v=>diff(c,v)===0);if(exact>=0)return [{ids:[exact],weights:[1],error:0,mask:1<<exact}];
 const direct=p.flatMap((v,i)=>diff(c,v)<=1?[i]:[]);if(direct.length===1)return [{ids:direct,weights:[1],error:diff(c,p[direct[0]]),mask:1<<direct[0]}];
 if(direct.length>1)return direct.map(i=>({ids:[i],weights:[1],error:diff(c,p[i]),mask:1<<i}));
 const pairs:Mix[]=[];for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++){
  if(!b.take())return;const f=pair(c,p[i],p[j]);if(f.t>.008&&f.t<.992&&f.error<=tol){pairs.push({ids:[i,j],weights:[1-f.t,f.t],error:f.error,mask:(1<<i)|(1<<j)});if(!all)return pairs;}
 }
 // An authored color exactly on an observed chord has a sparse two-ink
 // hypothesis even if an arbitrary third endpoint could fit it as well.
 // Multiple distinct pair explanations remain explicit ambiguity.
 if(pairs.length)return pairs;
 const triples:Mix[]=[];for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++)for(let k=j+1;k<p.length;k++){
  if(!b.take())return;const f=triple(c,p[i],p[j],p[k]);if(f&&f.w.every(v=>v>.008)&&f.error<=tol){triples.push({ids:[i,j,k],weights:f.w,error:f.error,mask:(1<<i)|(1<<j)|(1<<k)});if(!all)return triples;}
 }return triples;
}
const modesOrder=(a:Mode,b:Mode)=>b.pixels-a.pixels||a.key-b.key;
/** Favor supported actual extrema over numerous interior blend plateaus.
 * Directions are only proposal generators, never source ink certificates. */
function selectModes(modes:Map<number,Mode>,limit:number,tol:number,b:Budget):V4CompositeAnchorEvidence[]|undefined {
 const list=[...modes.values()].sort(modesOrder),chosen:V4CompositeAnchorEvidence[]=[];
 const add=(m:Mode,because:V4CompositeAnchorEvidence['selectedBecause'])=>{const {key:_,...e}=m;chosen.push({...e,selectedBecause:because});};
 for(const m of list)if(m.protected){add(m,'topology');if(chosen.length>limit)return;}
 if(!list.length)return [];
 const extremes=new Set<Mode>();for(let x=-2;x<=2;x++)for(let y=-2;y<=2;y++)for(let z=-2;z<=2;z++)if(x||y||z){let best=list[0],score=-Infinity;for(const m of list){if(!b.take())return;const s=x*m.rgb[0]+y*m.rgb[1]+z*m.rgb[2];if(s>score){score=s;best=m;}}extremes.add(best);}
 if(!chosen.length)add([...extremes].sort(modesOrder)[0]??list[0],'observed-extreme');
 const ext=[...extremes].sort(modesOrder),all=[...ext,...list.filter(m=>!extremes.has(m))];
 for(const m of all){if(chosen.some(x=>diff(x.rgb,m.rgb)<=1))continue;const f=fits(m.rgb,chosen.map(x=>x.rgb),tol,b,false);if(!f)return;if(f.length)continue;
  // Even an unmodeled coherent RGB is only an observed candidate, not an
  // automatic new physical spot. Selection is bounded, never capped by press.
  add(m,extremes.has(m)?'observed-extreme':'residual-mode');if(chosen.length>limit)return;
 }return chosen;
}
function opacity(m:Mix,a:number,order:number[]):number[]{
 const q=order.map(i=>{const j=m.ids.indexOf(i);return j<0?0:a*m.weights[j];});let remain=1;
 for(let j=q.length-1;j>=0;j--){const v=q[j];q[j]=remain>1e-8?sat(v/remain):0;remain-=v;}
 return q;
}
function permutations(xs:number[]):number[][]{if(xs.length<2)return [xs];return xs.flatMap((x,i)=>permutations(xs.filter((_,j)=>j!==i)).map(p=>[x,...p]));}
function neighbor(p:number,dx:number,dy:number,w:number,h:number):number{const x=p%w+dx,y=Math.floor(p/w)+dy;return x>=0&&x<w&&y>=0&&y<h?y*w+x:-1;}
export function diagnoseV4CompositeAnchors(data:Pixels,w:number,h:number,options:V4CompositeAnchorsOptions={}):V4CompositeAnchorsDiagnostic {
 const maxWork=options.maxWork??DEFAULT_WORK,limit=options.maxCandidateAnchors??MAX_ANCHORS,tol=options.rgbTolerance??1.8,b=new Budget(Math.min(MAX_WORK,maxWork));
 const d:V4CompositeAnchorsDiagnostic={complete:true,reason:'invalid-input',candidatePalette:[],anchorEvidence:[],coherentModes:0,ambiguousPixels:0,unexplainedPixels:0,mixEvidence:[],diagnosticOnly:true,physicalInkCountCertified:false,work:0};
 const done=(reason:V4CompositeAnchorsDiagnostic['reason'],complete=true)=>{d.reason=reason;d.complete=complete;d.work=b.work;return d;};
 if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAX_N||data.length!==w*h*4||!Number.isInteger(limit)||limit<2||limit>MAX_ANCHORS||!Number.isFinite(tol)||tol<1||tol>3||!Number.isInteger(maxWork)||maxWork<1||maxWork>MAX_WORK)return done('invalid-input');
 const n=w*h,modes=connectedModes(data,w,h,b);if(!modes)return done('work-limit',false);d.coherentModes=modes.size;
 const anchors=selectModes(modes,limit,tol,b);if(!anchors)return done(b.exhausted?'work-limit':'anchor-limit',false);
 const p=anchors.map(x=>x.rgb);d.candidatePalette=p;d.anchorEvidence=anchors;if(!p.length)return done('no-anchors');
 const cache=new Map<number,Mix[]>(),choices:(Mix[]|undefined)[]=new Array(n),allowed=new Uint32Array(n),reached=new Uint32Array(n),q=new Int32Array(n);
 for(let i=0;i<n;i++){if(!b.take())return done('work-limit',false);if(!data[i*4+3])continue;
  const k=key(data,i);let f=cache.get(k);if(!f){const fs=fits(rgb(k),p,tol,b);if(!fs)return done('work-limit',false);f=fs;if(cache.size<65536)cache.set(k,f);}
  if(!f.length){d.unexplainedPixels++;continue;}choices[i]=f;for(const m of f)allowed[i]|=m.mask;
 }
 if(d.unexplainedPixels)return done('unexplained-visible');
 for(let ink=0;ink<p.length;ink++){
  const bit=1<<ink;let head=0,end=0;
  if(!b.take(n))return done('work-limit',false);
  for(let i=0;i<n;i++){const f=choices[i];if(f?.length===1&&f[0].ids.length===1&&f[0].mask===bit){reached[i]|=bit;q[end++]=i;}}
  while(head<end){if(!b.take(8))return done('work-limit',false);
   const i=q[head++];for(const [dx,dy]of dirs){const j=neighbor(i,dx,dy,w,h);if(j>=0&&(allowed[j]&bit)&&!(reached[j]&bit)){reached[j]|=bit;q[end++]=j;}}
  }
 }
 const chosen:(Mix|undefined)[]=new Array(n),sets=new Uint32Array(n);let purePixels=0,mixedPixels=0,triplePixels=0;
 for(let i=0;i<n;i++){if(!b.take())return done('work-limit',false);const f=choices[i];if(!f)continue;const local=f.filter(m=>(reached[i]&m.mask)===m.mask);
  if(!local.length){d.unexplainedPixels++;continue;}if(local.length!==1){d.ambiguousPixels++;continue;}const m=local[0];chosen[i]=m;sets[i]=m.mask;if(m.ids.length===1)purePixels++;else{mixedPixels++;if(m.ids.length===3)triplePixels++;}}
 if(d.unexplainedPixels)return done('no-local-endpoint');if(d.ambiguousPixels)return done('ambiguous-visible');if(!mixedPixels)return done('straight-only');
 // An exact abrupt coherent pre-mixed flat is indistinguishable from an
 // independently authored spot. Never absorb it merely because it fits.
 for(const m of modes.values())if(m.abruptFlatComponents&&!anchors.some(a=>diff(a.rgb,m.rgb)<=1))return done('independent-structure');
 const seen=new Uint8Array(n),orderFor:(number[]|undefined)[]=new Array(n);
 for(let start=0;start<n;start++){
  const m=chosen[start];if(seen[start]||!m||m.ids.length<2)continue;
  q[0]=start;seen[start]=1;let head=0,end=1;
  while(head<end){if(!b.take(8))return done('work-limit',false);const i=q[head++];for(const [dx,dy]of dirs){const j=neighbor(i,dx,dy,w,h);if(j>=0&&!seen[j]&&sets[j]===m.mask){seen[j]=1;q[end++]=j;}}}
  const ev:V4CompositeMixEvidence={inks:m.ids,pixels:end,connectedComponents:1,crossings:0,continuityFailures:end,endpointConnected:true,ordersTried:0,orderAmbiguous:true};d.mixEvidence.push(ev);let verified:number[]|undefined;
  for(const order of permutations(m.ids)){
   ev.ordersTried++;let bad=0;const pairs=new Set<string>();let crosses=0;
   const field=(i:number)=>i<0||!chosen[i]?undefined:opacity(chosen[i]!,data[i*4+3]/255,order);
   for(let z=0;z<end;z++){
    if(!b.take(16))return done('work-limit',false);
    const i=q[z],v=field(i)!;let smoothAxes=0;
    for(const [dx,dy]of dirs.slice(0,4)){let ok=false;for(const s of [-1,1]){const u=field(neighbor(i,dx*s,dy*s,w,h));if(u&&u.every((x,j)=>Math.abs(x-v[j])<=.18))ok=true;}if(ok)smoothAxes++;}
    if(smoothAxes<2)bad++;
    if(z%4!==0)continue;
    for(const r of [2,4,8]){
     const l=field(neighbor(i,-r,0,w,h)),rr=field(neighbor(i,r,0,w,h)),t=field(neighbor(i,0,-r,w,h)),bb=field(neighbor(i,0,r,w,h));if(!l||!rr||!t||!bb)continue;
     for(let j=0;j<v.length;j++)for(let k=j+1;k<v.length;k++){
      const ax=rr[j]-l[j],ay=bb[j]-t[j],bx=rr[k]-l[k],by=bb[k]-t[k],a=Math.hypot(ax,ay),bbn=Math.hypot(bx,by);
      if(a>=.025&&bbn>=.025&&Math.abs(ax*by-ay*bx)>=.3*a*bbn){pairs.add(j+':'+k);crosses++;}
     }
    }
   }
   ev.continuityFailures=Math.min(ev.continuityFailures,bad);ev.crossings=Math.max(ev.crossings,crosses);
   if(bad===0&&crosses>=2&&pairs.size===order.length*(order.length-1)/2){verified=order;break;}
  }
  if(!verified)return done(ev.continuityFailures?'independent-structure':'no-crossing-proof');
  for(let z=0;z<end;z++)orderFor[q[z]]=verified;
 }
 const predicted=new Uint8ClampedArray(data),indices=[new Int16Array(n).fill(-1),new Int16Array(n).fill(-1),new Int16Array(n).fill(-1)] as V4CompositeAnchorsProposal['indices'],weights=[new Float32Array(n),new Float32Array(n),new Float32Array(n)] as V4CompositeAnchorsProposal['weights'],opacities=[new Float32Array(n),new Float32Array(n),new Float32Array(n)] as V4CompositeAnchorsProposal['opacities'],sourceAlpha=new Uint8Array(n),coverage=p.map(()=>0);
 for(let i=0;i<n;i++){if(!b.take())return done('work-limit',false);sourceAlpha[i]=data[i*4+3];const m=chosen[i];if(!m)continue;const order=orderFor[i]??m.ids,a=opacity(m,sourceAlpha[i]/255,order);
  for(let j=0;j<order.length;j++){indices[j][i]=order[j];weights[j][i]=m.weights[m.ids.indexOf(order[j])];opacities[j][i]=a[j];coverage[order[j]]+=a[j];}const c=pred(p,m.ids,m.weights);for(let j=0;j<3;j++)predicted[i*4+j]=c[j];
 }
 const validation=validateV4Spatial(data,predicted,w,h);if(!validation.accepted)return done('spatial-validation');
 d.proposal={palette:p,anchors,predicted,indices,weights,opacities,sourceAlpha,coverage,purePixels,mixedPixels,triplePixels,mixEvidence:d.mixEvidence,validation,physicalInkCountCertified:false,orderAmbiguous:true,applicability:'not-assessed'};return done('accepted');
}
