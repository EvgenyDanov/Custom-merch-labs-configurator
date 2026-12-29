import type {V2Rgb} from './screenV2Regions';
import {validateV4Spatial,v4SpatialPartition,type V4SpatialValidation} from './screenV4SpatialValidation';
type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4AlphaCompositeOptions {maxWork?:number}
export interface V4AlphaCompositePairEvidence {
  lower:number;upper:number;pixels:number;components:number;crossingsSmall:number;crossingsLarge:number;
  pureLowerContacts:number;pureUpperContacts:number;crossingFolds:number[];heldoutAnchorSupport:boolean;orderAmbiguous:boolean;
}
export interface V4AlphaCompositeProposal {
  palette:V2Rgb[];predicted:Uint8ClampedArray;lower:Int16Array;upper:Int16Array;
  lowerAlpha:Float32Array;upperAlpha:Float32Array;
  /** Independent layer opacity mass over visible output alpha; overlaps may exceed 100% in total. */
  coverage:number[];mixedPixels:number;straightPixels:number;pairs:V4AlphaCompositePairEvidence[];
  validation:V4SpatialValidation;physicalInkCountCertified:false;applicability:'not-assessed';
}
export interface V4AlphaCompositeDiagnostic {
  complete:boolean;reason:'accepted'|'straight-only'|'invalid-input'|'work-limit'|'anchor-limit'|'no-anchors'|'unexplained-visible'|'ambiguous-visible'|'independent-structure'|'no-crossing-proof'|'spatial-validation';
  proposal?:V4AlphaCompositeProposal;work:number;
}
const MAX_N=1_048_576,MAX_ANCHORS=8,MAX_WORK=64_000_000,DEFAULT_WORK=48_000_000;
const rawKey=(d:Pixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];
const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const diff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const dot=(a:V2Rgb,b:V2Rgb)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
interface Budget{work:number;limit:number;exhausted:boolean}
function pay(b:Budget,n:number){if(b.work+n>b.limit){b.exhausted=true;return false;}b.work+=n;return true;}
interface AnchorStat{key:number;n:number;core:number;wideCore:number;opaque:number;lo:number;hi:number;bins:number}
function segment(c:V2Rgb,a:V2Rgb,b:V2Rgb){const delta:V2Rgb=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],den=dot(delta,delta);
 if(den<625)return {t:-1,error:Infinity};
 const t=dot([c[0]-a[0],c[1]-a[1],c[2]-a[2]],delta)/den;
 return {t,error:Math.max(...c.map((v,i)=>Math.abs(v-a[i]-t*delta[i])))};
}
const bits=(x:number)=>{let n=0;for(;x;x&=x-1)n++;return n;};
interface Pair {i:number;j:number;id:number;pixels:number[]}
interface OrderProof {lower:number;upper:number;small:number;large:number;contactsA:number;contactsB:number;folds:Set<number>;components:number}
/** The two weights are conditional on *visible output*. Solve source-over
 * exactly rather than dividing alpha into an inferred ink shade. */
function density(alpha:number,t:number):[number,number]{
 const b=alpha*t,a=b>=1-1e-8?0:alpha*(1-t)/(1-b);
 return [a,b];
}
export function proposeV4AlphaComposite(data:Pixels,w:number,h:number,options:V4AlphaCompositeOptions={}):V4AlphaCompositeDiagnostic{
 const b:Budget={work:0,limit:options?.maxWork??DEFAULT_WORK,exhausted:false},out=(reason:V4AlphaCompositeDiagnostic['reason'],proposal?:V4AlphaCompositeProposal):V4AlphaCompositeDiagnostic=>({complete:reason!=='work-limit'&&reason!=='invalid-input',reason,proposal,work:b.work});
 if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>2048||h>2048||w*h>MAX_N||data.length!==w*h*4||!options||typeof options!=='object'||!Number.isSafeInteger(b.limit)||b.limit<1||b.limit>MAX_WORK)return out('invalid-input');
 const n=w*h,stats=new Map<number,AnchorStat>();
 if(!pay(b,8*n))return out('work-limit');
 // Pure endpoints must be observed in a raw-RGB spatial core, not guessed
 // by inverse alpha or selected from a global histogram alone. Varying
 // source alpha at stable RGB is particularly strong straight-color evidence.
 for(let p=0;p<n;p++){
  const alpha=data[4*p+3];if(!alpha)continue;const k=rawKey(data,p),x=p%w,y=Math.floor(p/w);
  let s=stats.get(k);if(!s){if(stats.size>=65536)return out('anchor-limit');s={key:k,n:0,core:0,wideCore:0,opaque:0,lo:255,hi:0,bins:0};stats.set(k,s);}
  s.n++;s.lo=Math.min(s.lo,alpha);s.hi=Math.max(s.hi,alpha);s.bins|=1<<(alpha>>4);if(alpha===255)s.opaque++;
  const same=(q:number)=>data[4*q+3]>0&&rawKey(data,q)===k;
  if(x>0&&x+1<w&&y>0&&y+1<h&&same(p-1)&&same(p+1)&&same(p-w)&&same(p+w)){
   s.core++;
   if(x>=2&&x+2<w&&y>=2&&y+2<h){
    let wide=true;for(let dy=-2;dy<=2&&wide;dy++)for(let dx=-2;dx<=2;dx++)if(!same(p+dy*w+dx)){wide=false;break;}
    if(wide)s.wideCore++;
   }
  }
 }
 const anchors:AnchorStat[]=[];
 const list=Array.from(stats.values()).filter(s=>s.n>=25&&s.wideCore>=3).sort((a,b)=>b.core-a.core||a.key-b.key);
 for(const s of list)if(s.hi-s.lo>=24&&bits(s.bins)>=3){anchors.push(s);if(anchors.length>MAX_ANCHORS)return out('anchor-limit');}
 const already=(k:number)=>anchors.some(s=>s.key===k);
 // Retain broad observed opaque/partial flat anchors off every measured
 // chord. A same-chord flat patch is not silently discarded: it remains a
 // mixture hypothesis and must pass independent crossing and topology tests.
 for(const s of list)if(!already(s.key)){
  const c=rgb(s.key);let onChord=false;
  for(let i=0;i<anchors.length;i++)for(let j=i+1;j<anchors.length;j++){const v=segment(c,rgb(anchors[i].key),rgb(anchors[j].key));if(v.t>=.01&&v.t<=.99&&v.error<=2)onChord=true;}
  if(!onChord&&!anchors.some(a=>diff(c,rgb(a.key))<=2)){anchors.push(s);if(anchors.length>MAX_ANCHORS)return out('anchor-limit');}
 }
 if(!anchors.length)return out('no-anchors');
 const palette=anchors.map(s=>rgb(s.key));const direct=new Map(anchors.map((s,i)=>[s.key,i])),pure=new Int16Array(n).fill(-1),pairAt=new Int16Array(n).fill(-1),mix=new Float32Array(n),pairs:Pair[]=[];
 for(let i=0;i<palette.length;i++)for(let j=i+1;j<palette.length;j++)pairs.push({i,j,id:pairs.length,pixels:[]});
 if(!pay(b,n*Math.max(1,pairs.length)))return out('work-limit');
 let mixedPixels=0,straightPixels=0,total=0;
 const pureFolds=palette.map(()=>new Set<number>());
 for(let p=0;p<n;p++){
  const a=data[4*p+3]/255;if(!a)continue;total+=a;const c=rgb(rawKey(data,p));let directIndex=direct.get(rawKey(data,p));
  if(directIndex===undefined){const near=palette.flatMap((v,i)=>diff(c,v)<=1?[i]:[]);if(near.length===1)directIndex=near[0];}
  if(directIndex!==undefined){pure[p]=directIndex;straightPixels++;pureFolds[directIndex].add(v4SpatialPartition(p%w,Math.floor(p/w),w,h));continue;}
  let match:Pair|undefined,t0=0;
  for(const z of pairs){const v=segment(c,palette[z.i],palette[z.j]);if(v.t<.01||v.t>.99||v.error>1.8)continue;if(match)return out('ambiguous-visible');match=z;t0=v.t;}
  if(!match)return out('unexplained-visible');
  pairAt[p]=match.id;mix[p]=t0;match.pixels.push(p);mixedPixels++;
 }
 const lower=new Int16Array(n).fill(-1),upper=new Int16Array(n).fill(-1),lowerAlpha=new Float32Array(n),upperAlpha=new Float32Array(n);
 const weights=palette.map(()=>0),predicted=new Uint8ClampedArray(data),pairEvidence:V4AlphaCompositePairEvidence[]=[];
 const index=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?y*w+x:-1;
 for(let p=0;p<n;p++)if(pure[p]>=0){lower[p]=pure[p];lowerAlpha[p]=data[p*4+3]/255;weights[pure[p]]+=lowerAlpha[p];predicted.set(palette[pure[p]],p*4);}
 for(const z of pairs)if(z.pixels.length){
  // Separate same-RGBA authored plateaus/lines from smooth crossing fields.
  // Opaque exact mixtures are not silently folded simply because on chord.
  if(!pay(b,2*n+z.pixels.length*8))return out('work-limit');
  const flag=new Uint8Array(n),queue=new Int32Array(n);for(const p of z.pixels)flag[p]=1;
  for(const p of z.pixels)if(flag[p]){
   const k=rawKey(data,p),a=data[p*4+3];flag[p]=0;queue[0]=p;let head=0,end=1,x0=w,x1=-1,y0=h,y1=-1;
   while(head<end){const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
    const visit=(r:number)=>{if(r>=0&&flag[r]&&rawKey(data,r)===k&&data[r*4+3]===a){flag[r]=0;queue[end++]=r;}};
    visit(index(x-1,y));visit(index(x+1,y));visit(index(x,y-1));visit(index(x,y+1));
   }
   const cw=x1-x0+1,ch=y1-y0+1;
   if(Math.max(cw,ch)>24||end>=6&&Math.max(cw,ch)>Math.min(cw,ch)*5)return out('independent-structure');
  }
  const checkOrder=(reverse:boolean):OrderProof|undefined=>{
   const i=reverse?z.j:z.i,j=reverse?z.i:z.j;
   if(!pay(b,5*n+z.pixels.length*72))return;
   const a0=new Float32Array(n),b0=new Float32Array(n),cross=new Uint8Array(n),visited=new Uint8Array(n);
   for(const p of z.pixels){const d=density(data[p*4+3]/255,reverse?1-mix[p]:mix[p]);a0[p]=d[0];b0[p]=d[1];}
   const at=(p:number):[number,number]|undefined=>p<0?undefined:pairAt[p]===z.id?[a0[p],b0[p]]:pure[p]===i?[data[p*4+3]/255,0]:pure[p]===j?[0,data[p*4+3]/255]:undefined;
   let small=0,large=0,contactsA=0,contactsB=0;
   const folds=new Set<number>(),smallSteps=[2,4],largeSteps=[8,12];
   for(const p of z.pixels){
    const x=p%w,y=Math.floor(p/w),a=a0[p],bb=b0[p],axis=(dx:number,dy:number,step:number)=>{
      const left=at(index(x-dx*step,y-dy*step)),right=at(index(x+dx*step,y+dy*step));
      if(!left||!right)return;return [right[0]-left[0],right[1]-left[1]] as const;
    };
    const crossed=(steps:number[])=>steps.some(s=>{
      const one=(r:readonly [number,number],q:readonly [number,number])=>Math.abs(r[0])>=.035&&Math.abs(q[1])>=.035&&Math.abs(r[1])<=Math.max(.018,Math.abs(r[0])*.25)&&Math.abs(q[0])<=Math.max(.018,Math.abs(q[1])*.25);
      return ([[1,0,0,1],[1,1,1,-1]] as const).some(([ux,uy,vx,vy])=>{
        const u=axis(ux,uy,s),v=axis(vx,vy,s);return !!u&&!!v&&(one(u,v)||one(v,u));
      });
    });
    if(crossed(smallSteps)){small++;cross[p]|=1;}
    if(crossed(largeSteps)){large++;cross[p]|=2;}
    if(cross[p])folds.add(v4SpatialPartition(x,y,w,h));
    // Abrupt isolated composite pixels cannot borrow crossing from the
    // rest of a large mixed field. At least two neighboring same-family
    // values must support local continuity of both solved alpha densities.
    let smoothX=false,smoothY=false;
    for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){
      const q=index(x+dx,y+dy),d=at(q);if(!d)continue;
      if(Math.abs(d[0]-a)<=.15&&Math.abs(d[1]-bb)<=.15){if(dx)smoothX=true;else smoothY=true;}
      if(q>=0&&pure[q]===i&&Math.abs(d[0]-a)<=.15)cross[p]|=4;
      if(q>=0&&pure[q]===j&&Math.abs(d[1]-bb)<=.15)cross[p]|=8;
    }
    if(!smoothX||!smoothY)return;
   }
   // Every connected mixed field must meet both pure colors on its actual
   // boundary, include witnesses at both radii, and cannot use one remote
   // crossing elsewhere in the artwork to explain a detached third color.
   let components=0;
   for(const p of z.pixels)if(!visited[p]){
    let head=0,end=1,sa=0,sb=0,sc=0,lc=0;queue[0]=p;visited[p]=1;
    while(head<end){
     const q=queue[head++],x=q%w,y=Math.floor(q/w);if(cross[q]&1)sc++;if(cross[q]&2)lc++;if(cross[q]&4)sa++;if(cross[q]&8)sb++;
     for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){const r=index(x+dx,y+dy);if(r>=0&&!visited[r]&&pairAt[r]===z.id){visited[r]=1;queue[end++]=r;}}
    }
    if(end<16||sa<2||sb<2||sc<2||lc<2)return;
    contactsA+=sa;contactsB+=sb;components++;
    // Distance from local crossing witness, bounded independently of
    // artwork size. A broad region only locally explained at one edge
    // does not inherit that proof across an unrelated spot.
    let start=0,tail=0; // queue reuse with full-image mark below
    const seeds:number[]=[];for(let t=0;t<end;t++)if(cross[queue[t]]&3)seeds.push(queue[t]);
    const depth=new Map<number,number>();for(const q of seeds){depth.set(q,0);queue[tail++]=q;}
    while(start<tail){const q=queue[start++],d=depth.get(q)!;if(d>=32)continue;const x=q%w,y=Math.floor(q/w);
     for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){const r=index(x+dx,y+dy);if(r>=0&&pairAt[r]===z.id&&!depth.has(r)){depth.set(r,d+1);queue[tail++]=r;}}
    }
    if(tail!==end)return;
   }
   if(folds.size<2||pureFolds[i].size<2||pureFolds[j].size<2)return;
   return {lower:i,upper:j,small,large,contactsA,contactsB,folds,components};
  };
  const f=checkOrder(false),r=checkOrder(true);
  if(b.exhausted)return out('work-limit');
  if(!f&&!r)return out('no-crossing-proof');
  const proof=!r?f!:!f?r:(f.small+f.large>=r.small+r.large?f:r);
  pairEvidence.push({lower:proof.lower,upper:proof.upper,pixels:z.pixels.length,components:proof.components,crossingsSmall:proof.small,crossingsLarge:proof.large,pureLowerContacts:proof.contactsA,pureUpperContacts:proof.contactsB,crossingFolds:[...proof.folds],heldoutAnchorSupport:true,orderAmbiguous:!!f&&!!r});
  for(const p of z.pixels){
   const alpha=data[4*p+3]/255,t=proof.lower===z.i?mix[p]:1-mix[p],d=density(alpha,t);
   lower[p]=proof.lower;upper[p]=proof.upper;lowerAlpha[p]=d[0];upperAlpha[p]=d[1];weights[proof.lower]+=d[0];weights[proof.upper]+=d[1];
   const va=d[0]*(1-d[1]),vb=d[1],c=palette[proof.lower],e=palette[proof.upper],forward=va+vb;
   if(Math.abs(forward-alpha)>1e-6)return out('spatial-validation');
   predicted.set(c.map((v,k)=>Math.round((va*v+vb*e[k])/forward)),p*4);
  }
 }
 const validation=validateV4Spatial(data,predicted,w,h);
 if(!validation.accepted)return out('spatial-validation');
 return out(mixedPixels?'accepted':'straight-only',{palette,predicted,lower,upper,lowerAlpha,upperAlpha,coverage:weights.map(v=>v*100/total),mixedPixels,straightPixels,pairs:pairEvidence,validation,physicalInkCountCertified:false,applicability:'not-assessed'});
}
