/** Global native-density hypothesis for large textures in which local tiles
 * have opacity ladders but no locally opaque endpoints. All opaque anchors
 * are literal source RGB. Fitting is independent of equipment capacity.
 * Cross-spatial folds + local repeated alpha levels protect separate shades.
 * This only explains digital RGB+alpha, never measured ink or price. */
import type {V2Rgb} from './screenV2Regions';
type Pixels=Uint8Array|Uint8ClampedArray;
const MAX_PIXELS=8_388_608,MAX_ANCHORS=16,MAX_WORK=512_000_000;
const unpack=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const key=(d:Pixels,p:number)=>d[4*p]*65536+d[4*p+1]*256+d[4*p+2];
const ray=(c:V2Rgb,a:V2Rgb,den:number)=>{const t=(c[0]*a[0]+c[1]*a[1]+c[2]*a[2])/den;return {t,e2:(c[0]-t*a[0])**2+(c[1]-t*a[1])**2+(c[2]-t*a[2])**2};};
type Stats={n:number;uu:number;uv:number;vv:number;bands:number};
const empty=():Stats=>({n:0,uu:0,uv:0,vv:0,bands:0});
function add(s:Stats,a:number,t:number){const u=1-a,v=1-t;s.n++;s.uu+=u*u;s.uv+=u*v;s.vv+=v*v;s.bands|=1<<Math.min(11,Math.floor(a*12));}
const count=(n:number)=>{let r=0;while(n){n&=n-1;r++;}return r;};
function fit(s:Stats,min=12){
 if(s.n<min||count(s.bands)<3||s.uu<.4)return;
 const q=s.uv/s.uu,rmse=Math.sqrt(Math.max(0,(s.vv-2*q*s.uv+q*q*s.uu)/s.n));if(q<.25||q>1.10||rmse>.035)return;
 return q;
}
type Grid={cell:number;cols:number;rows:number;values:Map<number,Stats>;cache:Map<number,number>};
const grid=(w:number,h:number,cell:number):Grid=>({cell,cols:Math.ceil(w/cell),rows:Math.ceil(h/cell),values:new Map(),cache:new Map()});
const gid=(g:Grid,x:number,y:number,j:number)=>j*g.cols*g.rows+Math.floor(y/g.cell)*g.cols+Math.floor(x/g.cell);
function addGrid(g:Grid,x:number,y:number,j:number,a:number,t:number){const k=gid(g,x,y,j);let s=g.values.get(k);if(!s){s=empty();g.values.set(k,s);}add(s,a,t);}
const distinct=(s:Stats,t:Stats)=>{s.n+=t.n;s.uu+=t.uu;s.uv+=t.uv;s.vv+=t.vv;s.bands|=t.bands;};
function local(g:Grid,x:number,y:number,j:number){const k=gid(g,x,y,j),known=g.cache.get(k);if(known!==undefined)return known;
 const cx=Math.floor(x/g.cell),cy=Math.floor(y/g.cell),s=empty(),off=j*g.cols*g.rows;
 for(let yy=Math.max(0,cy-1);yy<=Math.min(g.rows-1,cy+1);yy++)for(let xx=Math.max(0,cx-1);xx<=Math.min(g.cols-1,cx+1);xx++){const a=g.values.get(off+yy*g.cols+xx);if(a)distinct(s,a);}
 const q=fit(s)??-1;g.cache.set(k,q);return q;
}
export interface V5GlobalDensityProposal {
 palette:V2Rgb[];coverage:number[];assignments:Int8Array;predicted:Uint8ClampedArray;densityPixels:number;maxPremultipliedError:number;meanPremultipliedError:number;foldSlopes:(number[]|null)[];physicalInkCountCertified:false;
}
export interface V5GlobalDensityDiagnostic {
 diagnosticOnly:true;canPrice:false;reason:'accepted'|'invalid-input'|'work-limit'|'anchor-limit'|'no-anchors'|'unexplained-visible'|'ambiguous-visible'|'no-density-evidence'|'fold-conflict'|'local-conflict'|'independent-structure';work:number;proposal?:V5GlobalDensityProposal;
}
export function diagnoseScreenV5GlobalDensity(d:Pixels,w:number,h:number,options:{maxWork?:number}={}):V5GlobalDensityDiagnostic{
 let work=0;const limit=options?.maxWork??180_000_000,pay=(n:number)=>{work+=n;return work<=limit;},finish=(reason:V5GlobalDensityDiagnostic['reason'],proposal?:V5GlobalDensityProposal):V5GlobalDensityDiagnostic=>({diagnosticOnly:true,canPrice:false,reason,work,...(proposal?{proposal}:{})});
 if(!options||typeof options!=='object'||!Number.isSafeInteger(limit)||limit<1||limit>MAX_WORK||!(d instanceof Uint8Array||d instanceof Uint8ClampedArray)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>8192||h>8192||w*h>MAX_PIXELS||d.length!==w*h*4)return finish('invalid-input');
 const n=w*h,anchors=new Map<number,number>();if(!pay(n))return finish('work-limit');
 for(let p=0;p<n;p++)if(d[4*p+3]===255){const k=key(d,p);if(!anchors.has(k)){if(anchors.size>=MAX_ANCHORS)return finish('anchor-limit');anchors.set(k,anchors.size);}}
 if(!anchors.size)return finish('no-anchors');
 const palette=[...anchors.keys()].map(unpack),den=palette.map(p=>p.reduce((s,c)=>s+c*c,0)),assignments=new Int8Array(n).fill(-1),density=new Uint8Array(n),weights=palette.map(()=>0),
  folds=palette.map(()=>[empty(),empty(),empty(),empty()]),small=grid(w,h,16),large=grid(w,h,32);
 let total=0,densityPixels=0;
 const fold=(x:number,y:number)=>(Math.floor(x/32)%2)+2*(Math.floor(y/32)%2);
 if(!pay(n))return finish('work-limit');
 for(let p=0;p<n;p++){
  const a=d[4*p+3]/255;if(!a)continue;const k=key(d,p),known=anchors.get(k);
  if(known!==undefined){assignments[p]=known;weights[known]+=a;total+=a;continue;}
  if(a<.08)return finish('unexplained-visible');
  if(!pay(palette.length+4))return finish('work-limit');
  const c=unpack(k);let owner=-1,t=0;
  for(let j=0;j<palette.length;j++){if(den[j]<55**2)continue;const q=ray(c,palette[j],den[j]);if(q.t>=Math.max(.05,a-.075)&&q.t<.975&&q.e2<=9){if(owner>=0)return finish('ambiguous-visible');owner=j;t=q.t;}}
  if(owner<0)return finish('unexplained-visible');
  assignments[p]=owner;density[p]=1;densityPixels++;weights[owner]+=a;total+=a;
  const x=p%w,y=Math.floor(p/w);add(folds[owner][fold(x,y)],a,t);addGrid(small,x,y,owner,a,t);addGrid(large,x,y,owner,a,t);
 }
 if(!densityPixels)return finish('no-density-evidence');
 const slopes=folds.map(f=>{
  if(!f.some(s=>s.n))return null;
  // Each checkerboard spatial fold must independently support the same
  // slope. A dense region cannot train the model and validate itself.
  const values=f.map(s=>fit(s));return values.every(v=>v!==undefined)&&Math.max(...values as number[])-Math.min(...values as number[])<=.07?values as number[]:[];
 });
 if(slopes.some(s=>s&&s.length===0))return finish('fold-conflict');
 const predicted=new Uint8ClampedArray(d);let maxError=0,totalError=0;
 if(!pay(n+small.values.size*60+large.values.size*60))return finish('work-limit');
 for(let p=0;p<n;p++)if(density[p]){
  const j=assignments[p],x=p%w,y=Math.floor(p/w),a=d[4*p+3]/255,sl=slopes[j]!,k=fold(x,y),q=sl.filter((_,i)=>i!==k).reduce((sum,v)=>sum+v,0)/3;
  const r1=local(small,x,y,j),r2=local(large,x,y,j);
  if(r1<0||r2<0||Math.abs(r1-r2)>.07||Math.abs(r1-q)>.07||Math.abs(r2-q)>.07)return finish('local-conflict');
  const tone=1-q*(1-a),rgb=palette[j];
  let e=0;for(let c=0;c<3;c++){const v=Math.round(tone*rgb[c]),diff=Math.abs(v-d[4*p+c]);if(diff>3)return finish('local-conflict');predicted[4*p+c]=v;e=Math.max(e,diff*a);}
  maxError=Math.max(maxError,e);totalError+=e;
 }
 // Reject a connected coherent constant density-colored patch or line.
 // Components are exact RGBA, capped to 64×64 support. Every component
 // must attach to a different opacity sample of its own candidate pigment.
 // Thus an authored thin detached accent doesn't disappear merely because
 // its color happens to lie on the same global radial ray.
 if(!pay(5*n))return finish('work-limit');
 const visited=new Uint8Array(n),queue=new Int32Array(4096);
 for(let p=0;p<n;p++)if(density[p]&&!visited[p]){
  let head=0,tail=1,x0=w,x1=-1,y0=h,y1=-1,attached=false,overflow=false;visited[p]=1;queue[0]=p;
  const j=assignments[p],c=key(d,p),alpha=d[4*p+3];
  const visit=(v:number)=>{if(assignments[v]===j&&d[4*v+3]!==alpha)attached=true;
   if(density[v]&&!visited[v]&&assignments[v]===j&&d[4*v+3]===alpha&&key(d,v)===c){if(tail>=queue.length){overflow=true;return;}visited[v]=1;queue[tail++]=v;}};
  while(head<tail&&!overflow){const v=queue[head++],x=v%w,y=Math.floor(v/w);x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);if(x)visit(v-1);if(x+1<w)visit(v+1);if(y)visit(v-w);if(y+1<h)visit(v+w);}
  const dx=x1-x0+1,dy=y1-y0+1;
  if(overflow||!attached||Math.max(dx,dy)>32||Math.max(dx,dy)>4*Math.min(dx,dy)&&tail>=5)return finish('independent-structure');
 }
 // A detached density family cannot borrow an opaque anchor from a
 // different disconnected artwork element. Every density-bearing native
 // connected component must physically reach a literal opaque endpoint.
 if(!pay(5*n))return finish('work-limit');
 visited.fill(0);const connected=new Int32Array(n);
 for(let p=0;p<n;p++)if(assignments[p]>=0&&!visited[p]){
  const j=assignments[p];let h0=0,t0=1,hasDensity=false,hasOpaque=false;visited[p]=1;connected[0]=p;
  const visit=(v:number)=>{if(!visited[v]&&assignments[v]===j){visited[v]=1;connected[t0++]=v;}};
  while(h0<t0){const v=connected[h0++],x=v%w,y=Math.floor(v/w);hasDensity||=!!density[v];hasOpaque||=d[4*v+3]===255;
   if(x)visit(v-1);if(x+1<w)visit(v+1);if(y)visit(v-w);if(y+1<h)visit(v+w);
  }
  if(hasDensity&&!hasOpaque)return finish('independent-structure');
 }
 return finish('accepted',{palette,coverage:weights.map(v=>v*100/total),assignments,predicted,densityPixels,maxPremultipliedError:maxError,meanPremultipliedError:totalError/densityPixels,foldSlopes:slopes,physicalInkCountCertified:false});
}
