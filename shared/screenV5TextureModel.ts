import {extractV2Regions,type V2Rgb} from './screenV2Regions';
import {screenRgbToLabD50} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';
import {validateV4Spatial,type V4SpatialValidation} from './screenV4SpatialValidation';

type Pixels=Uint8Array|Uint8ClampedArray;
type Domain='srgb'|'linear';
export interface V5TextureOptions {
 /** Optional actual cloth RGB hypothesis. It is not proof of opaque knockout. */
 substrateRgb?:V2Rgb;
 /** Optional independently protected source colors. No target color count. */
 protectedColors?:readonly V2Rgb[];
 maxWork?:number;
}
export interface V5TextureEvidence {
 source:V2Rgb;parent:V2Rgb;endpoint:V2Rgb;endpointKind:'literal-retained'|'virtual-neutral'|'virtual-substrate';
 domain:Domain;supportPixels:number;components:number;separatedWindows:number;
 minParentFraction:number;minFamilyFraction:number;localParentContacts:number;
 meanDeltaE:number;maxDeltaE:number;minDensity:number;maxDensity:number;
 /** Diagnostic parameter substitution estimate, not actual compressed file size or proof of printability. */
 parameterBitsSaved:number;physicalRoleAmbiguous:true;
}
export interface V5TextureCandidate {rgb:V2Rgb;pixels:number;components:number;broad:boolean;longMark:boolean;partialAlpha:boolean;reason:string}
export interface V5TextureProposal {
 palette:V2Rgb[];removed:V2Rgb[];predicted:Uint8ClampedArray;validation:V4SpatialValidation;
 evidence:V5TextureEvidence[];virtualEndpoints:V2Rgb[];sourceToRetained:Int16Array;
 diagnosticOnly:true;physicalInkCountCertified:false;automaticPriceAllowed:false;
}
export interface V5TextureDiagnostic {
 reason:'invalid-input'|'work-limit'|'too-many-colors'|'no-texture-dependency'|'incomplete-rgb-replay'|'spatial-validation'|'digital-alternative';
 initialPalette:V2Rgb[];candidates:V5TextureCandidate[];evidence:V5TextureEvidence[];proposedPalette:V2Rgb[];
 unresolvedVisiblePixels:number;work:number;proposal?:V5TextureProposal;diagnosticOnly:true;physicalInkCountCertified:false;automaticPriceAllowed:false;
}
const MAX=262144,MAX_COLORS=32,MAX_RAW_MODES=65536,DEFAULT_WORK=48_000_000,MAX_WORK=64_000_000;
const key=(d:Pixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];
const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const rgbKey=(c:V2Rgb)=>c[0]*65536+c[1]*256+c[2];
const dist=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const sq=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const validColor=(c:unknown):c is V2Rgb=>Array.isArray(c)&&c.length===3&&c.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=255);
const neutral=(c:V2Rgb)=>Math.max(...c)-Math.min(...c)<=8;
const reserved=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&neutral(c);
const sat=(x:number)=>Math.max(0,Math.min(1,x));
const lin=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const enc=(v:number)=>v<=.0031308?v*12.92:1.055*sat(v)**(1/2.4)-.055;
const dirs=[[1,0],[-1,0],[0,1],[0,-1]] as const;
class Budget {used=0;exhausted=false;constructor(readonly max:number){} pay(n:number){if(this.used+n>this.max){this.exhausted=true;return false;}this.used+=n;return true;}}
interface Segment {parent:number;endpointIndex:number;endpoint:V2Rgb;endpointKind:V5TextureEvidence['endpointKind'];domain:Domain;start:V2Rgb;delta:V2Rgb;den:number;family:Uint8Array;error:number;density:number}
interface Fit {rgb:V2Rgb;density:number;deltaE:number}
function makeSegment(a:V2Rgb,z:V2Rgb,domain:Domain){const cv=(c:V2Rgb)=>c.map(x=>domain==='srgb'?x/255:lin(x/255)) as unknown as V2Rgb;const s=cv(z),e=cv(a),delta=e.map((v,k)=>v-s[k]) as unknown as V2Rgb;return {start:s,delta,den:delta.reduce((x,y)=>x+y*y,0)};}
function project(c:V2Rgb,axis:Pick<Segment,'start'|'delta'|'den'|'domain'>):Fit {
 const {start:s,delta:u,den,domain}=axis,raw=c.map(x=>domain==='srgb'?x/255:lin(x/255));const t=sat(raw.reduce((m,x,k)=>m+(x-s[k])*u[k],0)/den);
 const rgb=s.map((v,k)=>Math.round(sat(domain==='srgb'?v+t*u[k]:enc(v+t*u[k]))*255)) as unknown as V2Rgb;
 return {rgb,density:t,deltaE:screenDeltaE2000(screenRgbToLabD50(c),screenRgbToLabD50(rgb))};
}
/** The optional exact candidate palette is not tuned to a press cap. Small
 * authored palettes stay literal. Large palettes use positively observed
 * spatial V2 anchors snapped to actual observed colors, not centroid RGB. */
function getPalette(d:Pixels,w:number,h:number,b:Budget):V2Rgb[]|undefined {
 const histogram=new Map<number,number>();for(let i=0;i<w*h;i++){if(!b.pay(1))return;if(!d[4*i+3])continue;const k=key(d,i);histogram.set(k,(histogram.get(k)??0)+1);if(histogram.size>MAX_RAW_MODES)return;}
 if(histogram.size<=MAX_COLORS)return [...histogram.keys()].sort((a,b)=>a-b).map(rgb);
 // Bound the expensive spatial extraction separately; it never creates
 // a source color from hidden RGB or undocumented press settings.
 if(!b.pay(w*h*16))return;const regions=extractV2Regions(d,w,h);if(regions.overflow||!regions.candidates.length)return;
 const modes=[...histogram.entries()].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);const colors=new Map<number,V2Rgb>();
 for(const c of regions.candidates){if(!b.pay(modes.length))return;let best=Infinity,chosen=-1,amount=-1;for(const [k,count] of modes){const q=rgb(k),v=sq(c.rgb,q);if(v<best||v===best&&count>amount){best=v;chosen=k;amount=count;}}
  if(chosen>=0)colors.set(chosen,rgb(chosen));}
 // Preserve exact coherent features that differ visibly from all detected
 // candidates. Tiny isolated detached opaque points are also protected.
 const palette=[...colors.values()],seen=new Uint8Array(w*h),queue=new Int32Array(w*h),n=w*h;
 for(let start=0;start<n;start++){
  if(!b.pay(1))return;if(seen[start]||!d[4*start+3])continue;const k=key(d,start),c=rgb(k);let head=0,end=1,x0=w,x1=-1,y0=h,y1=-1,clear=0,opaque=0;seen[start]=1;queue[0]=start;
  while(head<end){if(!b.pay(5))return;const i=queue[head++],x=i%w,y=Math.floor(i/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);opaque+=Number(d[4*i+3]===255);for(const [dx,dy] of dirs){const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h)continue;const j=yy*w+xx;if(!d[4*j+3]){clear++;continue;}if(!seen[j]&&key(d,j)===k){seen[j]=1;queue[end++]=j;}}}
  const span=Math.max(x1-x0+1,y1-y0+1),minor=Math.min(x1-x0+1,y1-y0+1);
  if((end>=8&&span>=5&&minor<=2&&end>=span*.7||end>=16&&minor>=3&&end>=span*minor*.55||end>=2&&clear>=end&&opaque===end)
     &&palette.every(p=>screenDeltaE2000(screenRgbToLabD50(c),screenRgbToLabD50(p))>3)){
    palette.push(c);if(palette.length>MAX_COLORS)return;
  }
 }
 return palette.sort((a,b)=>rgbKey(a)-rgbKey(b));
}
interface Component {pixels:number[];bbox:[number,number,number,number]}
interface CandidateInternal {components:Component[];pixels:number;opaque:number;partial:boolean;large:boolean;long:boolean;rgbaModes:Set<number>}
function classify(d:Pixels,w:number,h:number,p:V2Rgb[],b:Budget){
 const n=w*h,labels=new Int16Array(n).fill(-1),cache=new Map<number,number>(),labs=p.map(screenRgbToLabD50),raw=new Map<number,number>();
 p.forEach((v,i)=>raw.set(rgbKey(v),i));let unresolved=0;
 for(let i=0;i<n;i++){if(!b.pay(1))return;if(!d[4*i+3])continue;const k=key(d,i);let id=raw.get(k);if(id===undefined)id=cache.get(k);if(id===undefined){if(!b.pay(p.length))return;const c=screenRgbToLabD50(rgb(k));let best=3.0;id=-1;for(let j=0;j<p.length;j++){const v=screenDeltaE2000(c,labs[j]);if(v<best){best=v;id=j;}}if(cache.size<MAX_RAW_MODES)cache.set(k,id);}labels[i]=id;if(id<0)unresolved++;}
 const cc=p.map(()=>({components:[],pixels:0,opaque:0,partial:false,large:false,long:false,rgbaModes:new Set<number>()}) as CandidateInternal),seen=new Uint8Array(n),queue=new Int32Array(n),limit=Math.max(5,Math.min(18,Math.ceil(Math.max(w,h)/40)));
 for(let i=0;i<n;i++){
  if(!b.pay(1))return;const id=labels[i];if(id<0||seen[i])continue;let head=0,end=1,x0=w,x1=-1,y0=h,y1=-1;seen[i]=1;queue[0]=i;const st=cc[id];
  while(head<end){if(!b.pay(5))return;const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);st.partial||=d[4*q+3]<240;st.opaque+=Number(d[4*q+3]>=240);st.rgbaModes.add(key(d,q));
   for(const [dx,dy]of dirs){const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=w||yy>=h)continue;const r=yy*w+xx;if(!seen[r]&&labels[r]===id){seen[r]=1;queue[end++]=r;}}
  }
  const span=Math.max(x1-x0+1,y1-y0+1),minor=Math.min(x1-x0+1,y1-y0+1);st.pixels+=end;st.large||=span>limit||end>limit*limit;st.long||=span>=6&&span>3*minor&&end>=span*.7;
  // Only compact candidate pixels are retained; broad or long source
  // shapes cannot be proposed away and need no expensive ring audits.
  if(!st.large&&!st.long)st.components.push({pixels:Array.from(queue.subarray(0,end)),bbox:[x0,y0,x1,y1]});else st.components.length=0;
 }
 return {labels,cc,unresolved,limit};
}
function contextFor(comp:Component,id:number,parent:number,family:Uint8Array,labels:Int16Array,d:Pixels,w:number,h:number,radius:number,b:Budget){
 const [x0,y0,x1,y1]=comp.bbox;let opposite=0,parentCount=0,familyCount=0,visible=0,all=0,parentSides=0;
 // A surrounding annulus, not the component itself. Distinct directional
 // contacts ensure a separately authored object sitting beside one pigment
 // is not automatically considered part of that pigment's texture.
 for(let y=Math.max(0,y0-radius);y<=Math.min(h-1,y1+radius);y++)for(let x=Math.max(0,x0-radius);x<=Math.min(w-1,x1+radius);x++){
  if(!b.pay(1))return;if(x>=x0&&x<=x1&&y>=y0&&y<=y1)continue;const i=y*w+x,l=labels[i];all++;if(!d[4*i+3])continue;visible++;if(l===id)continue;
  if(l>=0&&family[l])familyCount++;if(l===parent){parentCount++;if(x<x0)parentSides|=1;if(x>x1)parentSides|=2;if(y<y0)parentSides|=4;if(y>y1)parentSides|=8;}
 }
 opposite=Number((parentSides&3)===3)+Number((parentSides&12)===12);
 return {parentCount,familyFraction:familyCount/Math.max(1,visible),parentFraction:parentCount/Math.max(1,visible),visible,all,opposite};
}
/** Offline-only inference of repeated same-family texture plateaus. Model
 * selection is driven by source component geometry, local color-context
 * and reconstruction, never by maximizing presses or target color count. */
export function diagnoseV5TextureModel(d:Pixels,w:number,h:number,options:V5TextureOptions={}):V5TextureDiagnostic {
 const b=new Budget(options?.maxWork??DEFAULT_WORK);const out:V5TextureDiagnostic={reason:'invalid-input',initialPalette:[],candidates:[],evidence:[],proposedPalette:[],unresolvedVisiblePixels:0,work:0,diagnosticOnly:true,physicalInkCountCertified:false,automaticPriceAllowed:false};
 const done=(reason:V5TextureDiagnostic['reason'])=>({...out,work:b.used,reason});
 if(!(d instanceof Uint8Array||d instanceof Uint8ClampedArray)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>MAX||w>2048||h>2048||d.length!==w*h*4||!options||typeof options!=='object'||!Number.isSafeInteger(b.max)||b.max<1||b.max>MAX_WORK||options.substrateRgb!==undefined&&!validColor(options.substrateRgb)||options.protectedColors!==undefined&&(!Array.isArray(options.protectedColors)||options.protectedColors.length>MAX_COLORS||!options.protectedColors.every(validColor)))return done('invalid-input');
 const p=getPalette(d,w,h,b);if(!p)return done(b.exhausted?'work-limit':'too-many-colors');out.initialPalette=p;out.proposedPalette=p;if(p.length<2)return done('no-texture-dependency');
 const r=classify(d,w,h,p,b);if(!r)return done('work-limit');const {cc,labels,limit}=r;out.unresolvedVisiblePixels=r.unresolved;
 const protectedAt=(c:V2Rgb)=>options.protectedColors?.some(q=>dist(c,q)<=1)??false;
 const anchors=cc.flatMap((v,i)=>v.large&&v.opaque>=32?[i]:[]);
 const decisions=new Map<number,Segment>(),localEvidence=new Map<number,V5TextureEvidence>();
 for(let id=0;id<p.length;id++){
  const st=cc[id],source=p[id],summary:V5TextureCandidate={rgb:source,pixels:st.pixels,components:st.components.length,broad:st.large,longMark:st.long,partialAlpha:st.partial,reason:'independent source'};out.candidates.push(summary);
  if(protectedAt(source)||reserved(source)||st.large||st.long||st.partial||st.components.length<4||st.pixels<8){summary.reason=reserved(source)?'retained literal extreme neutral':st.large?'broad coherent region':st.long?'coherent long mark':st.partial?'partial-alpha route':st.components.length<4?'non-repeated texture / rare mark':'protected or insufficient support';continue;}
  const feasible:{segment:Segment;evidence:V5TextureEvidence}[]=[];
  for(const parent of anchors){if(parent===id||cc[parent].pixels<st.pixels*1.3)continue;
   const endpointCandidates:{rgb:V2Rgb;index:number;kind:Segment['endpointKind']}[]=p.flatMap((c,j)=>neutral(c)&&(reserved(c)||cc[j].large)&&j!==id&&j!==parent?[{rgb:c,index:j,kind:'literal-retained' as const}]:[]);
   for(const q of [[0,0,0],[255,255,255]] as const)if(!endpointCandidates.some(x=>dist(x.rgb,q)<=1))endpointCandidates.push({rgb:q,index:-1,kind:'virtual-neutral'});
   if(options.substrateRgb&&!endpointCandidates.some(x=>dist(x.rgb,options.substrateRgb!)<=1))endpointCandidates.push({rgb:options.substrateRgb,index:-1,kind:'virtual-substrate'});
   for(const endpoint of endpointCandidates)for(const domain of ['srgb','linear'] as const){
    if(!b.pay(1))return done('work-limit');if(dist(p[parent],endpoint.rgb)<32)continue;const base={...makeSegment(p[parent],endpoint.rgb,domain),domain};
    const modal=project(source,base);if(modal.density<.08||modal.density>.94||modal.deltaE>1.8)continue;
    const family=Uint8Array.from(p.map((c,j)=>Number(j===parent||j===endpoint.index||project(c,base).deltaE<=1.8)));
    // Avoid a virtual endpoint claiming an actually different literal color
    // (e.g. beige and amber near lightness) without a sufficient Lab fit.
    let minParent=1,minFamily=1,contacts=0,valid=true,sum=0,max=0,minDensity=1,maxDensity=0,seenWindows=new Set<number>(),errCount=0;
    for(const comp of st.components){
     const small=contextFor(comp,id,parent,family,labels,d,w,h,Math.max(2,Math.min(5,Math.ceil(limit/3))),b),large=contextFor(comp,id,parent,family,labels,d,w,h,Math.max(4,Math.min(10,Math.ceil(limit/1.5))),b);
     if(!small||!large)return done('work-limit');
     if(small.visible<8||large.visible<16||small.parentFraction<.25||large.parentFraction<.25||small.familyFraction<.72||large.familyFraction<.65||small.opposite<1||large.opposite<1){valid=false;break;}
     minParent=Math.min(minParent,small.parentFraction,large.parentFraction);minFamily=Math.min(minFamily,small.familyFraction,large.familyFraction);contacts+=small.parentCount;
     const [x0,y0,x1,y1]=comp.bbox;const windowSize=Math.max(8,limit*2),windowCols=Math.ceil(w/windowSize);seenWindows.add(Math.floor((y0+y1)/2/windowSize)*windowCols+Math.floor((x0+x1)/2/windowSize));
     for(const i of comp.pixels){if(!b.pay(1))return done('work-limit');const c=rgb(key(d,i)),fit=project(c,base);if(fit.deltaE>2.5||fit.density<.05||fit.density>.96){valid=false;break;}sum+=fit.deltaE;max=Math.max(max,fit.deltaE);minDensity=Math.min(minDensity,fit.density);maxDensity=Math.max(maxDensity,fit.density);errCount++;}
     if(!valid)break;
    }
    if(!valid||errCount!==st.pixels||seenWindows.size<3)continue;
    const mean=sum/errCount;
    // Source RGB costs 24 bits; substituting the parent index, observer
    // domain, endpoint identifier and 8-bit density costs at most 18 bits.
    // Reserve remaining gain against residual bias; this is only a simple
    // parameter description surrogate, not a physical palette objective.
    const saved=24-(5+1+3+8+Math.ceil(mean*4));if(saved<=0)continue;
    const evidence:V5TextureEvidence={source,parent:p[parent],endpoint:endpoint.rgb,endpointKind:endpoint.kind,domain,supportPixels:st.pixels,components:st.components.length,separatedWindows:seenWindows.size,minParentFraction:minParent,minFamilyFraction:minFamily,localParentContacts:contacts,meanDeltaE:mean,maxDeltaE:max,minDensity,maxDensity,parameterBitsSaved:saved,physicalRoleAmbiguous:true};
    feasible.push({segment:{...base,parent,endpointIndex:endpoint.index,endpoint:endpoint.rgb,endpointKind:endpoint.kind,family,error:mean,density:modal.density},evidence});
   }
  }
  if(!feasible.length){summary.reason='no complete local texture witness';continue;}
  const parents=new Set(feasible.map(x=>x.segment.parent));if(parents.size!==1){summary.reason='ambiguous parent fields';continue;}
  // Prefer a literal retained endpoint if its error is comparable; virtual
  // alternatives never unconditionally imply a missing pigment count.
  feasible.sort((a,b)=>a.segment.error-b.segment.error||Number(b.evidence.endpointKind==='literal-retained')-Number(a.evidence.endpointKind==='literal-retained')||a.evidence.domain.localeCompare(b.evidence.domain));
  const best=feasible[0];decisions.set(id,best.segment);localEvidence.set(id,best.evidence);summary.reason='complete repeated texture witness';
 }
 if(!decisions.size)return done('no-texture-dependency');
 // All parents have a broad retained source region; literal neutral
 // endpoints are retained. The dependency graph cannot silently erase a
 // parent or endpoint via chained minimum-count reductions.
 const retained=p.map((_,i)=>i).filter(i=>!decisions.has(i));out.proposedPalette=retained.map(i=>p[i]);out.evidence=[...localEvidence.values()];
 const n=w*h,predicted=new Uint8ClampedArray(d),map=new Int16Array(n).fill(-1);let unresolved=0;const retainedMap=new Map(retained.map((v,i)=>[v,i]));
 for(let i=0;i<n;i++){
  if(!b.pay(1))return done('work-limit');if(!d[4*i+3])continue;const id=labels[i],c=rgb(key(d,i));if(id<0){unresolved++;continue;}const axis=decisions.get(id);
  if(axis){const f=project(c,axis);if(f.deltaE>2.5){unresolved++;continue;}predicted.set(f.rgb,4*i);map[i]=retainedMap.get(axis.parent)!;}
  else{predicted.set(p[id],4*i);map[i]=retainedMap.get(id)!;}
 }
 out.unresolvedVisiblePixels=unresolved;if(unresolved)return done('incomplete-rgb-replay');
 const validation=validateV4Spatial(d,predicted,w,h);if(!validation.accepted)return done('spatial-validation');
 out.proposal={palette:out.proposedPalette,removed:[...decisions.keys()].map(i=>p[i]),predicted,validation,evidence:out.evidence,virtualEndpoints:[...new Map(out.evidence.filter(e=>e.endpointKind!=='literal-retained').map(e=>[rgbKey(e.endpoint),e.endpoint])).values()],sourceToRetained:map,diagnosticOnly:true,physicalInkCountCertified:false,automaticPriceAllowed:false};return done('digital-alternative');
}
