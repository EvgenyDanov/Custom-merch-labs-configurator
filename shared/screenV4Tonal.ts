import type {V2Regions,V2Rgb} from './screenV2Regions';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4TonalOptions {
  substrateRgb?:V2Rgb;
  maxWork?:number;
  /** Upstream photo evidence vetoes this optional diagnostic, but the
   * absence of a conflict is not itself a screen-print suitability claim. */
  photoConflict?:boolean;
}
export interface V4TonalEvidence {
  candidateIndex:number;
  anchorIndices:[number,number];
  endpointRgbs:[V2Rgb,V2Rgb];
  sourceRgb:V2Rgb;
  model:'srgb-corridor'|'linear-rgb-corridor';
  sourcePixels:number;
  witnessedPixels:number;
  connectedFields:number;
  minDensityLevels:number;
  minEndpointSamples:[number,number];
  minLocalSpan:[number,number];
  minLocalVariation:[number,number];
  gradualBoundaryFraction:number;
  maxRgbError:number;
  /** A broad connected tone progression does not prove which dark/light
   * values came from separate ink, fabric, underbase or top white. */
  physicalRoleAmbiguous:true;
  /** True when local variation is witnessed but the global connected field
   * does not contain both endpoints. Never eligible for candidate removal. */
  localOnly?:boolean;
  witnessedAll:boolean;
  alphaFringeWitnesses:number;
}
export interface V4TonalFamily {
  anchorIndices:[number,number];
  endpointRgbs:[V2Rgb,V2Rgb];
  candidateIndices:number[];
  witnessedIndices:number[];
  incompleteIndices:number[];
  hue:'neutral'|'chromatic'|'neutral-chromatic';
  substrateLikeEndpoint:boolean;
  whiteLikeEndpoint:boolean;
  sourcePixels:number;
  witnessedPixels:number;
  physicalRoleAmbiguous:true;
  localOnlyIndices:number[];
}
export interface V4TonalHypothesis {
  method:'tonal-corridor';
  retainedIndices:number[];
  removedIndices:number[];
  removed:V2Rgb[];
  regions:V2Regions;
  sourceToCandidate:Int16Array;
  evidence:V4TonalEvidence[];
  physicalInkCountCertified:false;
}
export interface V4TonalDiagnostic {
  hypotheses:V4TonalHypothesis[];
  families:V4TonalFamily[];
  preservedIndices:number[];
  complete:boolean;
  work:number;
  evaluatedFields:number;
  reason:'complete'|'work-limit'|'invalid-input'|'photo-conflict';
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,BANDS=20,DEFAULT_WORK=32_000_000,MAX_WORK=64_000_000;
const SHIFTS=[[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]] as const;
const sat=(x:number)=>Math.max(0,Math.min(1,x));
const rgb=(data:Pixels,p:number):V2Rgb=>[data[p*4],data[p*4+1],data[p*4+2]];
const maxDiff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const d2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const chroma=(c:V2Rgb)=>Math.max(...c)-Math.min(...c);
const neutral=(c:V2Rgb)=>chroma(c)<=7;
const reserved=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&chroma(c)<=5;
const validColor=(c:V2Rgb)=>c.length===3&&c.every(v=>Number.isFinite(v)&&v>=0&&v<=255);
const lin=Float64Array.from({length:256},(_,i)=>{const s=i/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;});
const encodeTable=Float64Array.from({length:8193},(_,i)=>{const x=i/8192;return 255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055);});
const encode=(x:number)=>encodeTable[Math.round(sat(x)*8192)];
const linearize=(x:number)=>lin[Math.round(x)];
/** RGB chromatic coordinates independent of intensity; only a rough hue
 * compatibility guard. It does not merge a neutral gray with cream solely
 * because they are nearby in lightness. */
function compatibleHue(a:V2Rgb,b:V2Rgb){
  if(neutral(a)||neutral(b))return true;
  const u=a[0]-(a[1]+a[2])/2,v=(a[1]-a[2])*Math.sqrt(3)/2,x=b[0]-(b[1]+b[2])/2,y=(b[1]-b[2])*Math.sqrt(3)/2;
  return (u*x+v*y)/Math.max(Number.MIN_VALUE,Math.hypot(u,v)*Math.hypot(x,y))>=.88;
}
interface Endpoint {id:number;rgb:V2Rgb;substrate:boolean}
interface Axis {
  a:Endpoint;b:Endpoint;model:V4TonalEvidence['model'];span:number;linear:boolean;
  origin:V2Rgb;delta:V2Rgb;den:number;tolerance:number;
}
function axis(a:Endpoint,b:Endpoint,model:Axis['model']):Axis|undefined {
  if(!compatibleHue(a.rgb,b.rgb))return;
  const span=Math.sqrt(d2(a.rgb,b.rgb));if(span<38||maxDiff(a.rgb,b.rgb)<27)return;
  // Tonal explanations must have a meaningful lightness variation, not
  // just a same-lightness transition between different spot hues.
  const light=(c:V2Rgb)=>.2126*c[0]+.7152*c[1]+.0722*c[2];if(Math.abs(light(a.rgb)-light(b.rgb))<22)return;
  const linear=model==='linear-rgb-corridor',transform=(c:V2Rgb):V2Rgb=>linear?[linearize(c[0]),linearize(c[1]),linearize(c[2])]:c;
  const o=transform(a.rgb),z=transform(b.rgb),d:V2Rgb=[z[0]-o[0],z[1]-o[1],z[2]-o[2]],den=d[0]**2+d[1]**2+d[2]**2;if(den<1e-8)return;
  // Neutral-tone fields demand a particularly tight chromatic residual so
  // cream/beige is not reconstructed as a grayscale shade.
  const tolerance=neutral(a.rgb)&&neutral(b.rgb)?4.5:Math.max(5,Math.min(9,span*.033));
  return {a,b,model,span,linear,origin:o,delta:d,den,tolerance};
}
function project(c:V2Rgb,a:Axis):{t:number;error2:number} {
  const {origin:o,delta:d,linear}=a,x=linear?linearize(c[0]):c[0],y=linear?linearize(c[1]):c[1],z=linear?linearize(c[2]):c[2];
  const t=((x-o[0])*d[0]+(y-o[1])*d[1]+(z-o[2])*d[2])/a.den,q=sat(t);
  const p0=o[0]+d[0]*q,p1=o[1]+d[1]*q,p2=o[2]+d[2]*q;
  return {t,error2:(c[0]-(linear?encode(p0):p0))**2+(c[1]-(linear?encode(p1):p1))**2+(c[2]-(linear?encode(p2):p2))**2};
}
interface Budget {work:number;limit:number;complete:boolean}
function pay(b:Budget,n:number){if(b.work+n>b.limit){b.complete=false;return false;}b.work+=n;return true;}
interface Corridor {
  pixels:number;lo:number;hi:number;bands:number;endpointA:number;endpointB:number;moving:number;valid:boolean;
}
interface Field {t:Float32Array;fitError:Float32Array;owner:Int32Array;corridors:(Corridor|undefined)[];moving:Uint8Array;scale:number;global:Corridor}
/** Connected color progression using bounded *local* steps. An abrupt
 * transition cannot connect distant source anchors, even if all colors
 * happen to lie on the same global RGB line. */
function buildField(data:Pixels,w:number,h:number,a:Axis,budget:Budget,queue:Int32Array):Field|undefined {
  const n=w*h;if(!pay(budget,n*3))return;
  const t=new Float32Array(n).fill(-10),fitError=new Float32Array(n),owner=new Int32Array(n),moving=new Uint8Array(n),tol2=a.tolerance**2;
  const globalBands=new Uint32Array(BANDS);let gLo=1,gHi=0,gA=0,gB=0,gCount=0,gMoved=0;
  for(let p=0;p<n;p++)if(data[p*4+3]>=240){const c=rgb(data,p),f=project(c,a);if(f.t>=-.035&&f.t<=1.035&&f.error2<=tol2){const u=sat(f.t);t[p]=u;fitError[p]=f.error2;gLo=Math.min(gLo,u);gHi=Math.max(gHi,u);gCount++;globalBands[Math.min(BANDS-1,Math.floor(u*BANDS))]++;if(u<=.07&&maxDiff(c,a.a.rgb)<=5)gA++;if(u>=.93&&maxDiff(c,a.b.rgb)<=5)gB++;}}
  const maxStep=Math.max(.045,Math.min(.11,12/a.span)),minMove=Math.max(.003,Math.min(.018,.9/a.span));
  const corridors:(Corridor|undefined)[]=[undefined];let nextCorridor=0;
  const popcount=(v:number)=>{let n=0;while(v){v&=v-1;n++;}return n;};
  for(let p=0;p<n;p++)if(t[p]>=0&&!owner[p]){
    const id=++nextCorridor;let seenBands=0,twiceBands=0,lo=1,hi=0,ea=0,eb=0,moved=0,head=0,tail=1;queue[0]=p;owner[p]=id;
    while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w),u=t[q],c=rgb(data,q);lo=Math.min(lo,u);hi=Math.max(hi,u);const band=1<<Math.min(BANDS-1,Math.floor(u*BANDS));if(seenBands&band)twiceBands|=band;else seenBands|=band;
      if(u<=.07&&maxDiff(c,a.a.rgb)<=5)ea++;if(u>=.93&&maxDiff(c,a.b.rgb)<=5)eb++;
      const visit=(v:number)=>{if(t[v]<0||Math.abs(t[v]-u)>maxStep)return;const j=v*4;if(Math.max(Math.abs(c[0]-data[j]),Math.abs(c[1]-data[j+1]),Math.abs(c[2]-data[j+2]))>13)return;
        if(Math.abs(t[v]-u)>=minMove)moving[q]=1;
        if(!owner[v]){owner[v]=id;queue[tail++]=v;}
      };
      if(x)visit(q-1);if(x+1<w)visit(q+1);if(y)visit(q-w);if(y+1<h)visit(q+w);
      if(moving[q]){moved++;gMoved++;}
    }
    const populated=popcount(twiceBands);
    // Raw samples across a substantial ladder, with both real endpoint
    // observations and sufficient gradual variance, not simply two flat
    // swatches plus an interpolation invented by the model.
    const valid=tail>=64&&ea>=4&&eb>=4&&hi-lo>=.75&&populated>=9&&moved>=Math.max(16,tail*.06);
    if(valid)corridors[id]={pixels:tail,lo,hi,bands:populated,endpointA:ea,endpointB:eb,moving:moved,valid};
  }
  const gBands=globalBands.filter(v=>v>=2).length,global={pixels:gCount,lo:gLo,hi:gHi,bands:gBands,endpointA:gA,endpointB:gB,moving:gMoved,valid:gCount>=96&&gA>=4&&gB>=4&&gHi-gLo>=.75&&gBands>=9&&gMoved>=Math.max(24,gCount*.035)};
  return {t,fitError,owner,corridors,moving,global,scale:Math.max(3,Math.min(16,Math.ceil(Math.max(w,h)/96)*2))};
}
// cell values: opaque, fitted, individually witnessed moving pixels,
// sum(t), sum(t^2), min(t), max(t). Only validated broad corridors contribute.
const STRIDE=7;
interface Grid {width:number;height:number;size:number;values:Float64Array}
function buildGrid(data:Pixels,w:number,h:number,field:Field,budget:Budget,localOnly=false):Grid|undefined {
  if(!pay(budget,w*h))return;
  const size=field.scale,width=Math.ceil(w/size),height=Math.ceil(h/size),values=new Float64Array(width*height*STRIDE);
  for(let i=5;i<values.length;i+=STRIDE)values[i]=1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,i=(Math.floor(y/size)*width+Math.floor(x/size))*STRIDE;if(data[p*4+3]<240)continue;values[i]++;
    if(localOnly?field.t[p]<0:!field.corridors[field.owner[p]]?.valid)continue;const t=field.t[p];values[i+1]++;values[i+2]+=field.moving[p];values[i+3]+=t;values[i+4]+=t*t;values[i+5]=Math.min(values[i+5],t);values[i+6]=Math.max(values[i+6],t);
  }
  return {width,height,size,values};
}
interface Local {span:number;sd:number;variation:number}
/** Local variance and moving-neighbor support are required on two scales.
 * Thus a large flat area sitting inside a broad shade family has no local
 * witness at its interior, preserving that independently authored plateau. */
function local(grid:Grid,cx:number,cy:number,radius:number,span:number):Local|undefined {
  const {width,height,values}=grid;let vis=0,n=0,moving=0,sum=0,sq=0,lo=1,hi=0;
  for(let y=Math.max(0,cy-radius);y<=Math.min(height-1,cy+radius);y++)for(let x=Math.max(0,cx-radius);x<=Math.min(width-1,cx+radius);x++){
    const i=(y*width+x)*STRIDE;vis+=values[i];n+=values[i+1];moving+=values[i+2];sum+=values[i+3];sq+=values[i+4];lo=Math.min(lo,values[i+5]);hi=Math.max(hi,values[i+6]);
  }
  if(n<24||n<vis*.84)return;
  const sd=Math.sqrt(Math.max(0,sq/n-(sum/n)**2)),widthT=hi-lo,variation=moving/n;
  // Thresholds expressed relative to actual color span and native sampling,
  // not global pixel-area percentages or the press's color capacity.
  const minSpan=radius===1?Math.max(.038,6/span):Math.max(.075,10/span),minSd=radius===1?Math.max(.010,1.6/span):Math.max(.018,2.4/span);
  if(widthT<minSpan||sd<minSd||variation<(radius===1?.09:.075))return;
  return {span:widthT,sd,variation};
}
interface Support {points:number[];partial:number[]}
function sourceSupport(data:Pixels,w:number,h:number,regions:V2Regions,id:number,budget:Budget,mask:Uint8Array):Support|undefined {
  const n=w*h;if(!pay(budget,n))return;
  const c=regions.candidates[id].rgb,points:number[]=[],partial:number[]=[];mask.fill(0);
  for(let p=0;p<n;p++)if(data[p*4+3]>0&&(regions.labels[p]===id||maxDiff(rgb(data,p),c)<=2)){points.push(p);mask[p]=1;if(data[p*4+3]<240)partial.push(p);}
  if(points.length<12)return;
  return {points,partial};
}
/** An antialiased edge may keep the SAME straight RGB as its opaque
 * neighboring tone. Accept only an actually observed short monotone alpha
 * ladder, from a witnessed opaque pixel to transparent background, in
 * opposing directions. An independently translucent stroke or density-
 * darkened alpha color has no such certificate and remains separately
 * protected. */
function fringeWitness(data:Pixels,w:number,h:number,p:number,c:V2Rgb,proved:Set<number>):boolean {
  const x=p%w,y=Math.floor(p/w),alpha=data[p*4+3];if(!alpha||alpha>=240||maxDiff(rgb(data,p),c)>5)return false;
  for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]] as const){
    let opaque=false,last=alpha;
    for(let d=1;d<=3;d++){
      const xx=x+dx*d,yy=y+dy*d;if(xx<0||xx>=w||yy<0||yy>=h)break;
      const q=yy*w+xx,a=data[q*4+3];if(a<last-10||!a||maxDiff(rgb(data,q),c)>5)break;
      if(a>=240){opaque=proved.has(q);break;}last=Math.max(last,a);
    }
    if(!opaque)continue;
    let transparent=false;last=alpha;
    for(let d=1;d<=3;d++){
      const xx=x-dx*d,yy=y-dy*d;if(xx<0||xx>=w||yy<0||yy>=h)break;
      const q=yy*w+xx,a=data[q*4+3];if(a>last+10)break;
      if(a<=16){transparent=true;break;}if(maxDiff(rgb(data,q),c)>5)break;last=Math.min(last,a);
    }
    if(transparent)return true;
  }
  return false;
}
function evaluate(data:Pixels,w:number,h:number,regions:V2Regions,id:number,a:Axis,field:Field,grid:Grid,support:Support,mask:Uint8Array,budget:Budget,localOnly=false):V4TonalEvidence|undefined {
  if(!pay(budget,support.points.length*2+support.partial.length*24))return;
  const c=regions.candidates[id].rgb,target=project(c,a),smallCache=new Map<number,Local|null>(),largeCache=new Map<number,Local|null>(),seenFields=new Set<number>();
  function get(cache:Map<number,Local|null>,x:number,y:number,r:number){const k=y*grid.width+x;if(!cache.has(k))cache.set(k,local(grid,x,y,r,a.span)??null);return cache.get(k);}
  const proved=support.partial.length?new Set<number>():undefined;
  let count=0,minLevels=Infinity,minA=Infinity,minB=Infinity,smallSpan=Infinity,largeSpan=Infinity,smallVariation=Infinity,largeVariation=Infinity,maxError2=0,gradual=0,boundary=0;
  for(const p of support.points){
    const owner=field.owner[p],f=localOnly?field.global:field.corridors[owner],t=field.t[p];if(!f?.valid||t<0||Math.abs(t-target.t)>.11||data[p*4+3]<240)continue;
    const x=p%w,y=Math.floor(p/w),cx=Math.floor(x/grid.size),cy=Math.floor(y/grid.size);let s:Local|undefined,l:Local|undefined;
    for(const [dx,dy] of SHIFTS){const xx=cx+dx,yy=cy+dy;if(xx<0||xx>=grid.width||yy<0||yy>=grid.height)continue;
      const v=get(smallCache,xx,yy,1);if(!v)continue;const q=get(largeCache,xx,yy,2);if(!q)continue;s=v;l=q;break;
    }
    if(!s||!l)continue;
    // Positively protect an opaque locally uniform block even when a
    // shifted neighborhood sees some remote gradient. The center must
    // have real neighboring variation or a very nearby gentle transition.
    if(!field.moving[p]){
      let localMoving=false;const radius=Math.max(2,Math.ceil(grid.size/2));
      for(let j=Math.max(0,y-radius);j<=Math.min(h-1,y+radius)&&!localMoving;j++)for(let i=Math.max(0,x-radius);i<=Math.min(w-1,x+radius);i++){
        const v=j*w+i;if(field.owner[v]===owner&&field.moving[v]&&Math.abs(field.t[v]-t)<=.09){localMoving=true;break;}
      }
      if(!localMoving)continue;
    }
    count++;proved?.add(p);seenFields.add(owner);minLevels=Math.min(minLevels,f.bands);minA=Math.min(minA,f.endpointA);minB=Math.min(minB,f.endpointB);smallSpan=Math.min(smallSpan,s.span);largeSpan=Math.min(largeSpan,l.span);smallVariation=Math.min(smallVariation,s.variation);largeVariation=Math.min(largeVariation,l.variation);maxError2=Math.max(maxError2,field.fitError[p]);
    const check=(q:number)=>{if(mask[q])return;boundary++;if(field.owner[q]===owner&&Math.abs(field.t[q]-t)<=Math.max(.025,6/a.span)&&maxDiff(rgb(data,p),rgb(data,q))<=7)gradual++;};
    if(x)check(p-1);if(x+1<w)check(p+1);if(y)check(p-w);if(y+1<h)check(p+w);
  }
  if(!count)return;
  let fringe=0;if(!localOnly&&proved)for(const p of support.partial)if(fringeWitness(data,w,h,p,c,proved))fringe++;
  count+=fringe;
  const fraction=boundary?gradual/boundary:0;
  const all=!localOnly&&count===support.points.length&&fraction>=.55;
  return {candidateIndex:id,anchorIndices:[a.a.id,a.b.id],endpointRgbs:[a.a.rgb,a.b.rgb],sourceRgb:c,model:a.model,sourcePixels:support.points.length,witnessedPixels:count,connectedFields:seenFields.size,minDensityLevels:minLevels,minEndpointSamples:[minA,minB],minLocalSpan:[smallSpan,largeSpan],minLocalVariation:[smallVariation,largeVariation],gradualBoundaryFraction:fraction,maxRgbError:Math.sqrt(maxError2),physicalRoleAmbiguous:true,localOnly,witnessedAll:all,alphaFringeWitnesses:fringe};
}
function contained(a:Axis,b:Axis){return [a.a.rgb,a.b.rgb].every(c=>{const f=project(c,b);return f.t>=-.035&&f.t<=1.035&&f.error2<=Math.min(5,b.tolerance)**2;});}
function makeAlternative(data:Pixels,regions:V2Regions,evidence:V4TonalEvidence[]):V4TonalHypothesis|undefined {
  // Do not remove a surviving anchor used to witness another tone. Keep
  // incompatible hypotheses out instead of shrinking by a desired count.
  const anchors=new Set(evidence.flatMap(e=>e.anchorIndices).filter(v=>v>=0)),kept=evidence.filter(e=>e.witnessedAll&&!anchors.has(e.candidateIndex));if(!kept.length)return;
  const removedIndices=kept.map(e=>e.candidateIndex).sort((a,b)=>a-b),removedSet=new Set(removedIndices),retainedIndices=regions.candidates.flatMap((c,i)=>c.protected&&!removedSet.has(i)?[i]:[]);if(!retainedIndices.length)return;
  const labels=regions.labels.slice();let stableWeight=regions.stableWeight;
  for(let p=0;p<labels.length;p++)if(removedSet.has(labels[p])){labels[p]=-1;stableWeight-=data[p*4+3]/255;}
  const dest={...regions,candidates:regions.candidates.map((c,i)=>removedSet.has(i)?{...c,protected:false}:c),labels,stableWeight:Math.max(0,stableWeight)};
  return {method:'tonal-corridor',retainedIndices,removedIndices,removed:removedIndices.map(i=>regions.candidates[i].rgb),regions:dest,sourceToCandidate:Int16Array.from({length:regions.candidates.length},(_,i)=>removedSet.has(i)?-1:i),evidence:kept.sort((a,b)=>a.candidateIndex-b.candidateIndex),physicalInkCountCertified:false};
}
/** Research-only broad shade-field alternatives. No inferred cloth knockout,
 * no assumed top white/underbase and no physical ink count from RGB alone.
 * The result separates fully witnessed local tonal explanations from partial
 * families instead of treating every hue/lightness bin as its own ink. */
export function diagnoseV4Tonal(data:Pixels,w:number,h:number,regions:V2Regions,options:V4TonalOptions={}):V4TonalDiagnostic {
  const n=w*h,K=regions.candidates.length,limit=options.maxWork??DEFAULT_WORK;
  const out:V4TonalDiagnostic={hypotheses:[],families:[],preservedIndices:regions.candidates.flatMap((c,i)=>c.protected?[i]:[]),complete:true,work:0,evaluatedFields:0,reason:'complete'};
  if(options.photoConflict)return {...out,reason:'photo-conflict'};
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>2048||h>2048||n>MAX_PIXELS||data.length!==n*4||regions.labels.length!==n||K>MAX_PALETTE||regions.overflow||!regions.candidates.every(c=>validColor(c.rgb))||!Number.isFinite(limit)||limit<0||options.substrateRgb&&!validColor(options.substrateRgb))return {...out,complete:false,reason:'invalid-input'};
  for(const label of regions.labels)if(label< -1||label>=K)return {...out,complete:false,reason:'invalid-input'};
  const budget:Budget={work:0,limit:Math.min(MAX_WORK,Math.floor(limit)),complete:true};
  const endpoints:Endpoint[]=regions.candidates.flatMap((c,i)=>c.protected?[{id:i,rgb:c.rgb,substrate:!!options.substrateRgb&&maxDiff(c.rgb,options.substrateRgb)<=4}]:[]);
  if(options.substrateRgb&&!endpoints.some(q=>q.substrate))endpoints.push({id:-1,rgb:options.substrateRgb,substrate:true});
  const axes:Axis[]=[];for(let i=0;i<endpoints.length;i++)for(let j=i+1;j<endpoints.length;j++)for(const type of ['srgb-corridor','linear-rgb-corridor'] as const){if(type==='linear-rgb-corridor'&&neutral(endpoints[i].rgb)&&neutral(endpoints[j].rgb))continue;const s=axis(endpoints[i],endpoints[j],type);if(s)axes.push(s);}
  const targets=regions.candidates.flatMap((c,i)=>c.protected&&c.kind==='region'&&!reserved(c.rgb)&&!(options.substrateRgb&&maxDiff(c.rgb,options.substrateRgb)<=4)?[i]:[]);
  const fitByAxis=new Map<Axis,{id:number;error:number}[]>();
  for(const id of targets){const c=regions.candidates[id].rgb;for(const a of axes){if(a.a.id===id||a.b.id===id)continue;const f=project(c,a);if(f.t<.075||f.t>.925||f.error2>a.tolerance**2)continue;
      const list=fitByAxis.get(a)??[];list.push({id,error:f.error2});fitByAxis.set(a,list);}}
  // Evaluate the largest actually observed span first. Each axis is built
  // once and reused for all potential intermediate modes, bounded by work.
  const work=[...fitByAxis.entries()].sort((a,b)=>b[1].length-a[1].length||b[0].span-a[0].span||a[1].reduce((z,x)=>z+x.error,0)-b[1].reduce((z,x)=>z+x.error,0));
  const queue=new Int32Array(n),mask=new Uint8Array(n),supports=new Map<number,Support|null>(),strict=new Map<number,{a:Axis;e:V4TonalEvidence}>(),ambiguous=new Set<number>(),all=new Map<string,V4TonalFamily>();
  for(const [a,ids] of work){if(!budget.complete)break;
    const relevant=ids.filter(x=>!ambiguous.has(x.id)&&(!strict.has(x.id)||!contained(a,strict.get(x.id)!.a)));
    if(!relevant.length)continue;
    const field=buildField(data,w,h,a,budget,queue);if(!field)break;out.evaluatedFields++;
    const hasConnected=field.corridors.some(c=>c?.valid);if(!hasConnected&&!field.global.valid)continue;
    const grid=hasConnected?buildGrid(data,w,h,field,budget):undefined;if(hasConnected&&!grid)break;
    let localGrid:Grid|undefined;
    const key=`${a.a.id}/${a.b.id}`,family=all.get(key)??{anchorIndices:[a.a.id,a.b.id] as [number,number],endpointRgbs:[a.a.rgb,a.b.rgb] as [V2Rgb,V2Rgb],candidateIndices:[],witnessedIndices:[],incompleteIndices:[],hue:neutral(a.a.rgb)&&neutral(a.b.rgb)?'neutral':neutral(a.a.rgb)||neutral(a.b.rgb)?'neutral-chromatic':'chromatic',substrateLikeEndpoint:a.a.substrate||a.b.substrate,whiteLikeEndpoint:[a.a,a.b].some(q=>Math.min(...q.rgb)>=235&&neutral(q.rgb)),sourcePixels:0,witnessedPixels:0,localOnlyIndices:[],physicalRoleAmbiguous:true as const};
    for(const {id} of relevant){
      let support=supports.get(id);if(support===undefined){support=sourceSupport(data,w,h,regions,id,budget,mask)??null;supports.set(id,support);}else if(support){if(!pay(budget,support.points.length))break;mask.fill(0);for(const p of support.points)mask[p]=1;}
      if(!budget.complete)break;if(!support)continue;
      let e=grid?evaluate(data,w,h,regions,id,a,field,grid,support,mask,budget):undefined;if(!budget.complete)break;
      if(!e?.witnessedAll&&field.global.valid){localGrid??=buildGrid(data,w,h,field,budget,true);if(!localGrid)break;const alternative=evaluate(data,w,h,regions,id,a,field,localGrid,support,mask,budget,true);if(alternative&&(!e||alternative.witnessedPixels>e.witnessedPixels))e=alternative;}
      if(!budget.complete)break;if(!e||e.witnessedPixels<Math.max(8,e.sourcePixels*.15))continue;
      // A repeated attempt using a different gamma model of the same axis
      // may improve the diagnostic; do not double count its source pixels.
      if(!family.candidateIndices.includes(id)){family.candidateIndices.push(id);family.sourcePixels+=e.sourcePixels;family.witnessedPixels+=e.witnessedPixels;}
      if(e.witnessedAll){if(!family.witnessedIndices.includes(id))family.witnessedIndices.push(id);family.incompleteIndices=family.incompleteIndices.filter(x=>x!==id);const prev=strict.get(id);if(!prev)strict.set(id,{a,e});else if(contained(prev.a,a))strict.set(id,{a,e});else if(!contained(a,prev.a)){strict.delete(id);ambiguous.add(id);}}
      else if(!family.witnessedIndices.includes(id)&&!family.incompleteIndices.includes(id))family.incompleteIndices.push(id);
      if(e.localOnly&&!family.localOnlyIndices.includes(id))family.localOnlyIndices.push(id);
    }
    if(family.candidateIndices.length)all.set(key,family);
  }
  const proposed=makeAlternative(data,regions,[...strict.values()].map(q=>q.e));if(proposed){out.hypotheses.push(proposed);out.preservedIndices=proposed.retainedIndices;}
  out.families=[...all.values()].sort((a,b)=>b.witnessedPixels-a.witnessedPixels||a.anchorIndices[0]-b.anchorIndices[0]);out.complete=budget.complete;out.work=budget.work;out.reason=budget.complete?'complete':'work-limit';return out;
}
