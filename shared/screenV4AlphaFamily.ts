import type {V2Rgb} from './screenV2Regions';
import {validateV4Spatial,type V4SpatialValidation} from './screenV4SpatialValidation';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4AlphaFamilyOptions {maxWork?:number}
export interface V4AlphaFamilyProposal {
  palette:V2Rgb[];
  predicted:Uint8ClampedArray;
  /** Raw pixel -> exact opaque anchor. Transparent pixels remain -1. */
  assignments:Int16Array;
  /** Virtual digital darkness (0 = straight RGB) NOT a physical ink mask. */
  density:Uint8Array;
  /** Alpha-equivalent source support in percent, each pixel counted once. */
  coverage:number[];
  straightPixels:number;
  densityPixels:number;
  validation:V4SpatialValidation;
  physicalInkCountCertified:false;
}
export interface V4AlphaFamilyDiagnostic {
  complete:boolean;
  reason:'accepted'|'invalid-input'|'work-limit'|'anchor-limit'|'no-anchors'|'unexplained-visible'|'ambiguous-visible'|'independent-structure'|'no-density-evidence'|'spatial-validation';
  proposal?:V4AlphaFamilyProposal;
  work:number;
}
const MAX_PIXELS=1_048_576,MAX_ANCHORS=16,MAX_WORK=64_000_000,DEFAULT_WORK=30_000_000,BINS=12,STRIDE=6+BINS;
const key=(d:Pixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];
const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const project=(c:V2Rgb,a:V2Rgb,den:number)=>{
  const t=(c[0]*a[0]+c[1]*a[1]+c[2]*a[2])/den;
  return {t,e2:(c[0]-t*a[0])**2+(c[1]-t*a[1])**2+(c[2]-t*a[2])**2};
};
interface Budget {work:number;limit:number}
function pay(b:Budget,n:number){if(b.work+n>b.limit)return false;b.work+=n;return true;}
interface Grid {size:number;cols:number;rows:number;values:Float64Array;cache:Float32Array}
function grid(w:number,h:number,size:number):Grid {
  const cols=Math.ceil(w/size),rows=Math.ceil(h/size);
  return {size,cols,rows,values:new Float64Array(cols*rows*STRIDE),cache:new Float32Array(cols*rows).fill(-2)};
}
function add(g:Grid,x:number,y:number,a:number,t:number,anchor:boolean){
  const i=(Math.floor(y/g.size)*g.cols+Math.floor(x/g.size))*STRIDE,s=g.values;
  if(anchor){s[i+5]++;return;}
  const u=1-a,v=1-t;
  s[i]++;s[i+1]+=u*u;s[i+2]+=u*v;s[i+3]+=v*v;s[i+4]+=a;
  s[i+6+Math.min(BINS-1,Math.floor(a*BINS))]++;
}
const failedFit=-1;
function fit(g:Grid,x:number,y:number,b:Budget):number|undefined {
  const cx=Math.floor(x/g.size),cy=Math.floor(y/g.size),k=cy*g.cols+cx;
  if(g.cache[k]!==-2)return g.cache[k];
  if(!pay(b,9*STRIDE))return;
  let n=0,suu=0,suv=0,svv=0,sa=0,anchors=0;
  let levels=0;const bins=new Uint32Array(BINS);
  for(let yy=Math.max(0,cy-1);yy<=Math.min(g.rows-1,cy+1);yy++)for(let xx=Math.max(0,cx-1);xx<=Math.min(g.cols-1,cx+1);xx++){
    const i=(yy*g.cols+xx)*STRIDE,s=g.values;
    n+=s[i];suu+=s[i+1];suv+=s[i+2];svv+=s[i+3];sa+=s[i+4];anchors+=s[i+5];
    for(let j=0;j<BINS;j++)bins[j]+=s[i+6+j];
  }
  let lo=BINS,hi=-1;for(let j=0;j<BINS;j++)if(bins[j]>=2){levels++;lo=Math.min(lo,j);hi=Math.max(hi,j);}
  if(n<12||anchors<2||levels<3||hi-lo<2||suu<.4||sa/n>.91)return g.cache[k]=failedFit;
  // Anchor at exactly opaque RGB. Fit only locally observed partial sample
  // moments, excluding straight-alpha samples, with >=3 discrete partial
  // bands in addition to raw opaque anchors (not inferred endpoints).
  const slope=suv/suu,rmse=Math.sqrt(Math.max(0,(svv-2*slope*suv+slope*slope*suu)/n));
  if(slope<.25||slope>1.10||rmse>.035)return g.cache[k]=failedFit;
  return g.cache[k]=slope;
}
function replicationScale(data:Pixels,w:number,h:number,opaque:Map<number,number>){
  const runs:number[]=[];
  // Bounded deterministic sampling of exact raw (RGB,alpha) plateaus,
  // independent of source candidate masks. Probe both orientations.
  const n=w*h,stride=Math.max(1,Math.floor(n/1024));
  for(let p=0;p<n;p+=stride){
    const a=data[p*4+3],k=key(data,p);if(!a||a>=250||opaque.has(k))continue;
    const x=p%w,y=Math.floor(p/w),same=(q:number)=>data[q*4+3]===a&&key(data,q)===k;
    let v=1,u=1;for(let d=1;d<16&&x-d>=0&&same(p-d);d++)u++;
    for(let d=1;u<16&&x+d<w&&same(p+d);d++)u++;
    for(let d=1;d<16&&y-d>=0&&same(p-d*w);d++)v++;
    for(let d=1;v<16&&y+d<h&&same(p+d*w);d++)v++;
    runs.push(Math.min(u,v));
  }
  runs.sort((a,b)=>a-b);
  return Math.max(3,Math.min(24,2*(runs[Math.floor(runs.length/2)]??2)));
}

/** Raw-source alternative, independent of candidate labels and machine
 * form limits. This proves only a digital alpha-linked RGB explanation.
 * Exact opaque colors are all retained (including one-pixel anchors);
 * unaccounted visible RGB, ambiguous radial assignments and separately
 * coherent density-colored plateaus fail closed. No premultiply division. */
export function proposeV4AlphaFamily(data:Pixels,w:number,h:number,options:V4AlphaFamilyOptions={}):V4AlphaFamilyDiagnostic {
  const b:Budget={work:0,limit:options?.maxWork??DEFAULT_WORK};
  const out=(reason:V4AlphaFamilyDiagnostic['reason'],proposal?:V4AlphaFamilyProposal):V4AlphaFamilyDiagnostic=>({complete:reason!=='work-limit'&&reason!=='invalid-input',reason,proposal,work:b.work});
  if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>2048||h>2048||w*h>MAX_PIXELS||data.length!==w*h*4||!options||typeof options!=='object'||!Number.isSafeInteger(b.limit)||b.limit<1||b.limit>MAX_WORK)return out('invalid-input');
  const n=w*h,anchors=new Map<number,number>();
  if(!pay(b,n))return out('work-limit');
  for(let p=0;p<n;p++)if(data[p*4+3]===255){const k=key(data,p);if(!anchors.has(k)){if(anchors.size>=MAX_ANCHORS)return out('anchor-limit');anchors.set(k,anchors.size);}}
  if(!anchors.size)return out('no-anchors');
  const palette=Array.from(anchors.keys(),rgb),assignments=new Int16Array(n).fill(-1),density=new Uint8Array(n),predicted=new Uint8ClampedArray(data),weights=palette.map(()=>0);
  let total=0,straightPixels=0,densityPixels=0,partials=0;
  if(!pay(b,n))return out('work-limit');
  for(let p=0;p<n;p++){
    const a=data[p*4+3];if(!a)continue;total+=a/255;
    const direct=anchors.get(key(data,p));
    if(direct!==undefined){assignments[p]=direct;straightPixels++;weights[direct]+=a/255;}else partials++;
  }
  if(!partials)return out('no-density-evidence');
  const size=replicationScale(data,w,h,anchors);
  const aCount=palette.length;
  // Raw projections are scanned twice per anchor: grid fitting and
  // independent per-pixel local hypothesis checking. Never allocate an
  // N×palette matrix; one pair of grids and one sparse result buffer.
  for(let j=0;j<aCount;j++){
    const a=palette[j],den=a[0]**2+a[1]**2+a[2]**2;
    if(den<55**2)continue;
    if(!pay(b,2*n))return out('work-limit');
    const g1=grid(w,h,size),g2=grid(w,h,size*2);
    const addBoth=(p:number,alpha:number,t:number,anchor:boolean)=>{
      const x=p%w,y=Math.floor(p/w);add(g1,x,y,alpha,t,anchor);add(g2,x,y,alpha,t,anchor);
    };
    for(let p=0;p<n;p++){
      const av=data[p*4+3];if(!av)continue;
      const direct=anchors.get(key(data,p));if(direct!==undefined){if(direct===j&&av===255)addBoth(p,1,1,true);continue;}
      const alpha=av/255,{t,e2}=project(rgb(key(data,p)),a,den);
      if(alpha<.08||t<Math.max(.05,alpha-.075)||t>=.975||e2>9)continue;
      addBoth(p,alpha,t,false);
    }
    for(let p=0;p<n;p++){
      const av=data[p*4+3];if(!av||anchors.has(key(data,p)))continue;
      const alpha=av/255,c=rgb(key(data,p)),{t,e2}=project(c,a,den);
      if(alpha<.08||t<Math.max(.05,alpha-.075)||t>=.975||e2>9)continue;
      const x=p%w,y=Math.floor(p/w),s=fit(g1,x,y,b),l=fit(g2,x,y,b);
      if(s===undefined||l===undefined)return out('work-limit');
      if(s<0||l<0||Math.abs(s-l)>.07)continue;
      const ts=1-s*(1-alpha),tl=1-l*(1-alpha),err=(q:number)=>Math.max(...c.map((v,i)=>Math.abs(v-q*a[i])));
      if(err(ts)>3||err(tl)>3)continue;
      if(assignments[p]>=0)return out('ambiguous-visible');
      assignments[p]=j;const q=(ts+tl)/2;density[p]=Math.round(255*(1-q));
      predicted.set([Math.round(q*a[0]),Math.round(q*a[1]),Math.round(q*a[2])],p*4);densityPixels++;weights[j]+=alpha;
    }
  }
  if(!pay(b,n))return out('work-limit');
  for(let p=0;p<n;p++)if(data[p*4+3]&&assignments[p]<0)return out('unexplained-visible');
  if(!densityPixels)return out('no-density-evidence');
  // Independently bound stable structures of identical RGBA within the
  // density assignment. Repeated compact density texels are allowed;
  // a long single-alpha line or broad separately authored fill is not
  // explained merely by nearby correlated background.
  if(!pay(b,5*n))return out('work-limit');
  const flags=new Uint8Array(n),queue=new Int32Array(n),compactCounts=new Map<number,number>(),clipped=new Set<number>();
  for(let p=0;p<n;p++)if(density[p])flags[p]=1;
  for(let p=0;p<n;p++)if(flags[p]){
    let head=0,tail=1,x0=w,x1=-1,y0=h,y1=-1;queue[0]=p;flags[p]=0;
    const k=key(data,p),alpha=data[p*4+3];
    const visit=(q:number)=>{if(flags[q]&&data[q*4+3]===alpha&&key(data,q)===k){flags[q]=0;queue[tail++]=q;}};
    while(head<tail){
      const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
      if(x)visit(q-1);if(x+1<w)visit(q+1);if(y)visit(q-w);if(y+1<h)visit(q+w);
    }
    const cw=x1-x0+1,ch=y1-y0+1;
    // Dense texel evidence does not authorize an isolated translucent
    // swatch even when its RGB happens to lie on that same radial curve.
    // Require neighboring visible samples with the same assigned anchor
    // and a different alpha level, not hidden RGB in a transparent moat.
    let attached=false;
    for(let z=0;z<tail&&!attached;z++){
      const q=queue[z],x=q%w,y=Math.floor(q/w),j=assignments[q];
      const check=(r:number)=>assignments[r]===j&&data[r*4+3]!==alpha;
      attached=x>0&&check(q-1)||x+1<w&&check(q+1)||y>0&&check(q-w)||y+1<h&&check(q+w);
    }
    if(!attached)return out('independent-structure');
    if(Math.max(cw,ch)>size*2)return out('independent-structure');
    if(Math.max(cw,ch)>Math.min(cw,ch)*4&&tail>=5){
      // A repeated density texel clipped by the actual edge of its own
      // ink region can be a short narrow rectangle. Permit only short
      // fragments almost entirely touching a different ink or frame;
      // interior authored lines still veto regardless of alpha.
      if(Math.max(cw,ch)>size)return out('independent-structure');
      let boundary=0;
      for(let z=0;z<tail;z++){
        const q=queue[z],x=q%w,y=Math.floor(q/w),j=assignments[q];
        if(!x||!y||x+1===w||y+1===h||assignments[q-1]!==j||assignments[q+1]!==j||assignments[q-w]!==j||assignments[q+w]!==j)boundary++;
      }
      if(boundary<tail*(Math.min(cw,ch)===2?.45:.8))return out('independent-structure');
      clipped.add(k*256+alpha);
    }else if(cw>=2&&ch>=2){
      const metricKey=k*256+alpha;
      if(!compactCounts.has(metricKey)&&compactCounts.size>=8192)return out('independent-structure');
      compactCounts.set(metricKey,(compactCounts.get(metricKey)??0)+1);
    }
    if(clipped.size>=8192)return out('independent-structure');
  }
  for(const k of clipped)if((compactCounts.get(k)??0)<3)return out('independent-structure');
  const validation=validateV4Spatial(data,predicted,w,h);
  if(!validation.accepted)return out('spatial-validation');
  return out('accepted',{palette,predicted,assignments,density,coverage:weights.map(v=>v*100/total),straightPixels,densityPixels,validation,physicalInkCountCertified:false});
}
