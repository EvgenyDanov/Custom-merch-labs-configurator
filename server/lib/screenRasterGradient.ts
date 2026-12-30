import type { V2Rgb } from '../../shared/screenV2Regions';

type Point = [number,number];
type Field = [number,number,number];
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const unpack=(c:number):V2Rgb=>[c>>>16,(c>>>8)&255,c&255];
const pack=(r:number,g:number,b:number)=>(r<<16)|(g<<8)|b;
const decode=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const encode=(v:number)=>v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055;
const linear=Float64Array.from({length:511},(_,i)=>decode(i/510));

// Each byte defines an interval for t, shared across RGB. For slopes a,b the
// intercept must lie between max(lo-ax-by) and min(hi-ax-by). A conflicting
// pair cuts a half-plane off the feasible slope polygon. Bounded iterations
// may abstain, never accept an approximate fit.
function solve(indices: number[],w:number,h:number,lo:Float64Array,hi:Float64Array,deadline:number):Field|undefined {
  const lower=(i:number)=>lo[i]===0?-Infinity:lo[i];
  const upper=(i:number)=>hi[i]===1?Infinity:hi[i];
  for(const [a,b,c] of [[1/w,0,.5/w],[0,1/h,.5/h],[1/(w-1),0,0],[0,1/(h-1),0]]) {
    for(const s of [1,-1]){
      const z=s===1?c:1-c;
      if(indices.every(i=>{const t=s*(a*(i%w)+b*Math.floor(i/w))+z;return t>=lower(i)-1e-12&&t<=upper(i)+1e-12;}))return [a*s,b*s,z];
    }
  }
  let polygon:Point[]=[[-1,-1],[1,-1],[1,1],[-1,1]];
  // A sparse training set first, then all training pixels. The held-out
  // lattice is checked only in the independent native reconstruction.
  const stride=Math.max(1,Math.floor(indices.length/6000));
  let step=stride;
  for(let pass=0;pass<72&&polygon.length;pass++){
    if(performance.now()>=deadline)return;
    let a=0,b=0;
    for(const p of polygon){a+=p[0];b+=p[1];}
    a/=polygon.length;b/=polygon.length;
    let low=-Infinity,high=Infinity,l=-1,u=-1;
    for(let j=0;j<indices.length;j+=step){
      const i=indices[j],v=a*(i%w)+b*Math.floor(i/w);
      if(lower(i)-v>low){low=lower(i)-v;l=i;}
      if(upper(i)-v<high){high=upper(i)-v;u=i;}
    }
    if(l<0||u<0)return;
    if(low<=high+1e-12){
      if(step===1)return [a,b,(low+high)/2];
      step=1;continue;
    }
    const dx=l%w-u%w,dy=Math.floor(l/w)-Math.floor(u/w),bound=lo[l]-hi[u];
    const distance=([x,y]:Point)=>dx*x+dy*y-bound;
    const next:Point[]=[];
    let p=polygon[polygon.length-1],d=distance(p);
    for(const q of polygon){
      const e=distance(q);
      if((d<0)!==(e<0)){
        const t=d/(d-e);
        next.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);
      }
      if(e>=0)next.push(q);
      p=q;d=e;
    }
    polygon=next;
  }
}

export const SMALL_GRADIENT_PIXELS=524288;
export const MAX_GRADIENT_PIXELS=9_000_000;
type GradientFit={replay:Uint8ClampedArray;pigments:{rgb:V2Rgb;coverage:number}[];multiple?:true;ambiguousResidual?:true;clampedAxis?:true;strongClampedAxis?:true};
export type GradientDiagnostics={ambiguousFit?:GradientFit};
export type GradientPlacement={pixelWidthMm:number;pixelHeightMm:number};
export function fitRasterGradient(data:Uint8Array,w:number,h:number,deadline=Infinity,diagnostics?:GradientDiagnostics,placement?:GradientPlacement):GradientFit|undefined{
  const n=w*h;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<32||h<32||w>8192||h>8192||n>MAX_GRADIENT_PIXELS||data.length!==4*n||performance.now()>=deadline)return;
  // Large sources use the bounded exact native axis model, not a resampled preview.
  if(n>SMALL_GRADIENT_PIXELS)return fitLargeAxis(data,w,h,deadline);
  const single=fitField(data,w,h,deadline,placement);
  const confirmed=(fit:GradientFit)=>{if(fit.ambiguousResidual){if(diagnostics)diagnostics.ambiguousFit=fit;return undefined;}return fit;};
  if(single)return confirmed(single);
  if(performance.now()>=deadline)return;

  // Two independent panels separated by an entirely transparent gutter.
  // No recursive subdivision, no search for a cheaper decomposition.
  const columns=new Uint8Array(w),rows=new Uint8Array(h);
  for(let i=0;i<n;i++)if(data[4*i+3])columns[i%w]=rows[Math.floor(i/w)]=1;
  const split=(lines:Uint8Array)=>{
    const gap=lines.indexOf(0);
    if(gap<32)return;
    const next=lines.indexOf(1,gap);
    if(next<gap+2||lines.length-next<32||lines.indexOf(0,next)!==-1)return;
    return [gap,next];
  };
  const vertical=split(columns),horizontal=split(rows);
  if(!!vertical===!!horizontal)return;
  const [gap,next]=(vertical??horizontal)!;
  const replay=new Uint8ClampedArray(data.length),weights=new Map<number,number>();
  let total=0,ambiguous=false;
  for(const [x,y,width,height] of vertical?[[0,0,gap,h],[next,0,w-next,h]]:[[0,0,w,gap],[0,next,w,h-next]]){
    const panel=new Uint8Array(width*height*4);
    for(let j=0;j<height;j++){
      const offset=4*((j+y)*w+x);
      panel.set(data.subarray(offset,offset+4*width),4*j*width);
    }
    const fit=fitField(panel,width,height,deadline,placement);
    if(!fit)return;ambiguous||=!!fit.ambiguousResidual;
    for(let j=0;j<height;j++)replay.set(fit.replay.subarray(4*j*width,4*(j+1)*width),4*((j+y)*w+x));
    let opacity=0;
    for(let j=3;j<panel.length;j+=4)opacity+=panel[j];
    total+=opacity;
    for(const {rgb,coverage} of fit.pigments){
      const c=pack(...rgb);
      weights.set(c,(weights.get(c)??0)+coverage*opacity);
    }
  }
  if(weights.size>8)return;
  return confirmed({replay,pigments:Array.from(weights,([c,v])=>({rgb:unpack(c),coverage:v/total})),multiple:true,...(ambiguous?{ambiguousResidual:true as const}:{})});
}

function fitField(data:Uint8Array,w:number,h:number,deadline:number,placement?:GradientPlacement):GradientFit|undefined{
  const n=w*h;
  const colors=new Int32Array(n),square=new Uint16Array(n),flat=new Set<number>();
  const alpha=(i:number)=>data[4*i+3];
  // Large constant patches are held out of the fit, even on the color line.
  for(let i=0;i<n;i++){
    if((i&4095)===0&&performance.now()>=deadline)return;
    const c=colors[i]=pack(data[4*i],data[4*i+1],data[4*i+2]);
    if(alpha(i)!==255)continue;
    square[i]=i>=w&&i%w&&colors[i-1]===c&&colors[i-w]===c&&colors[i-w-1]===c?
      1+Math.min(square[i-1],square[i-w],square[i-w-1]):1;
    if(square[i]>=10)flat.add(c);
    if(flat.size>64)return;
  }
  const train:number[]=[],levels=new Set<number>();
  const minima=[255,255,255],maxima=[0,0,0];

  // Only coherent, changing pixels can nominate endpoints. Avoid the
  // antialiased boundary of a solid by checking three steps in each direction.
  for(let i=0;i<n;i++){
    if((i&4095)===0&&performance.now()>=deadline)return;
    if(alpha(i)!==255)continue;
    const x=i%w,y=Math.floor(i/w);
    let varying=false,smooth=true;
    for(let v=Math.max(0,y-3);v<=Math.min(h-1,y+3)&&smooth;v++){
      for(let u=Math.max(0,x-3);u<=Math.min(w-1,x+3);u++){
        const q=v*w+u;
        if(alpha(q)!==255){smooth=false;break;}
        if(colors[q]===colors[i])continue;
        if(Math.abs(u-x)+Math.abs(v-y)===1)varying=true;
        for(let k=0;k<3;k++)if(Math.abs(data[4*q+k]-data[4*i+k])>5)smooth=false;
      }
    }
    if(!varying||!smooth)continue;
    levels.add(colors[i]);
    if(levels.size>1024)return;
    for(let k=0;k<3;k++){
      minima[k]=Math.min(minima[k],data[4*i+k]);maxima[k]=Math.max(maxima[k],data[4*i+k]);
    }
    if(!flat.has(colors[i])&&(x+3*y)%7!==0)train.push(i);
  }
  if(levels.size<24||train.length<n*.12)return;
  const spans=maxima.map((v,k)=>v-minima[k]);
  const axis=spans.indexOf(Math.max(...spans));
  if(spans[axis]<16)return;
  // Resolve quantized ties on the dominant channel by the other channels.
  let start=0,end=0,best=-1;
  for(const c of levels){
    const a=unpack(c);
    if(a[axis]!==minima[axis])continue;
    for(const d of levels){
      const b=unpack(d);
      if(b[axis]!==maxima[axis])continue;
      const dist=(b[0]-a[0])**2+(b[1]-a[1])**2+(b[2]-a[2])**2;
      if(dist>best){best=dist;start=c;end=d;}
    }
  }
  const A=unpack(start),B=unpack(end);
  const lo=new Float64Array(n),hi=new Float64Array(n);
  for(const light of [false,true]){
    const f=(v:number)=>light?linear[2*v]:v;
    const a=A.map(f),delta=B.map((v,k)=>f(v)-a[k]);
    let possible=true;
    for(const i of train){
      let l=0,u=1;
      for(let k=0;k<3;k++){
        const v=data[4*i+k],d=delta[k];
        if(!d){if(v!==A[k])possible=false;continue;}
        const r=(f(Math.max(0,v-.5))-a[k])/d,s=(f(Math.min(255,v+.5))-a[k])/d;
        l=Math.max(l,Math.min(r,s));u=Math.min(u,Math.max(r,s));
      }
      if(!possible||l>u){possible=false;break;}
      lo[i]=l;hi[i]=u;
    }
    if(!possible)continue;
    const field=solve(train,w,h,lo,hi,deadline);
    if(performance.now()>=deadline)return;
    const spatial=field?((x:number,y:number)=>clamp(field[0]*x+field[1]*y+field[2])):radial();
    if(!spatial)continue;
    const result=reconstruct(spatial,light,a,delta,!field);
    if(result)return result;
  }

  // A centered elliptical ramp has a different coordinate. Fit only its
  // inverse radius; the center ink must actually be visible there.
  function radial(){
    const center=colors[Math.floor(h/2)*w+Math.floor(w/2)];
    if(center!==start&&center!==end)return;
    const reverse=center===end;
    const radius=(x:number,y:number)=>Math.hypot((x+.5)/w-.5,(y+.5)/h-.5);
    let min=0,max=Infinity;
    for(const i of train){
      const r=radius(i%w,Math.floor(i/w));
      const l=reverse?1-hi[i]:lo[i],u=reverse?1-lo[i]:hi[i];
      if(!r){if(l>0)return;continue;}
      min=Math.max(min,l/r);
      if(u<1)max=Math.min(max,u/r);
      if(min>max)return;
    }
    if(!Number.isFinite(max)||min<=0)return;
    const gain=(min+max)/2;
    return (x:number,y:number)=>clamp(reverse?1-gain*radius(x,y):gain*radius(x,y));
  }

  function reconstruct(at:(x:number,y:number)=>number,light:boolean,a:number[],delta:number[],isRadial:boolean){
    const replay=new Uint8ClampedArray(data.length);
    const mass=new Map<number,number>([[start,0],[end,0]]);
    const add=(c:number,t:number)=>mass.set(c,(mass.get(c)??0)+t);
    const support=[0,0],bins=new Uint32Array(16);
    const pixel=(k:number,t:number)=>Math.round((light?255*encode(a[k]+delta[k]*t):a[k]+delta[k]*t)+1e-10);
    const local=(i:number,predicate:(j:number)=>boolean)=>{
      for(let y=Math.max(0,Math.floor(i/w)-2);y<=Math.min(h-1,Math.floor(i/w)+2);y++)
        for(let x=Math.max(0,i%w-2);x<=Math.min(w-1,i%w+2);x++)if(predicate(y*w+x))return true;
      return false;
    };
    // A solid needs a spatial witness *outside* the predicted field.
    // Wide quantization bands of a shallow gradient are not such witnesses.
    const solids=new Set<number>();
    for(let i=0;i<n;i++){
      if((i&4095)===0&&performance.now()>=deadline)return;
      const c=colors[i],x=i%w,y=Math.floor(i/w);
      if(!flat.has(c)||c===start||c===end||alpha(i)!==255){square[i]=0;continue;}
      const t=at(x,y);
      if(c===pack(pixel(0,t),pixel(1,t),pixel(2,t))){square[i]=0;continue;}
      square[i]=y&&x&&colors[i-1]===c&&colors[i-w]===c&&colors[i-w-1]===c?
        1+Math.min(square[i-1],square[i-w],square[i-w-1]):1;
      if(square[i]>=5)solids.add(c);
    }
    // A coherent unexplained source-colored area is not established by
    // merely finding a nearby solid that could blend to the same RGB. A
    // 2x2 plateau is already ambiguous (an independently authored thin
    // strip and an antialiased edge can have identical pixel values).
    // Do not turn either hypothesis into a confirmed smaller plate count.
    const fieldColor=(i:number)=>{const t=at(i%w,Math.floor(i/w));return pack(pixel(0,t),pixel(1,t),pixel(2,t));};
    const provenEdge=new Map<number,{ink:number;cover:number}>();
    // The production feature guidance is 0.25 mm. We do not discard any
    // thinner source mark: only a complete, straight, one-pixel blend edge
    // below that width can overcome a coherent-line ambiguity. The whole
    // line must have one quantized coverage value, rather than a separate
    // freely fitted blend at each pixel. This also keeps internal short
    // stripes ambiguous even when source resolution happens to be high.
    const straightEdge=(i:number,step:number)=>{
      const vertical=step===w,thickness=vertical?placement?.pixelWidthMm:placement?.pixelHeightMm;
      if(!(thickness!==undefined&&Number.isFinite(thickness)&&thickness>0&&thickness<.25))return false;
      const edgeKey=vertical?0:n;
      if(provenEdge.has(i+edgeKey))return true;
      const cross=vertical?i%w:Math.floor(i/w),along=vertical?Math.floor(i/w):i%w;
      const crossSize=vertical?w:h,alongSize=vertical?h:w,normal=vertical?1:w;
      if(cross===0||cross===crossSize-1)return false;
      for(const sign of [-1,1]){
        const offset=sign*normal,ink=colors[i+offset];
        if(!solids.has(ink)||alpha(i+offset)!==255)continue;
        const pure=(p:number)=>alpha(p+offset)===255&&colors[p+offset]===ink;
        let lo=along,hi=along;
        while(lo>0&&pure(i+(lo-1-along)*step))lo--;
        while(hi+1<alongSize&&pure(i+(hi+1-along)*step))hi++;
        if(hi-lo+1<8)continue;
        let lower=0,upper=1,valid=true;const solid=unpack(ink);
        // Up to 1.5 byte units from quantizing the source field,
        // 8-bit coverage and the final composited sample. This is less
        // than the existing two-byte local replay error budget. The
        // entire straight edge must share a single coverage interval.
        for(let v=lo;v<=hi&&valid;v++){
          const q=i+(v-along)*step,base=fieldColor(q);
          if(alpha(q)!==255||colors[q]===base||colors[q]===ink||
             alpha(q-offset)!==255||colors[q-offset]!==fieldColor(q-offset)){valid=false;break;}
          const field=unpack(base),sample=unpack(colors[q]);
          for(let k=0;k<3;k++){const d=solid[k]-field[k];
            if(!d){if(Math.abs(sample[k]-field[k])>1){valid=false;break;}continue;}
            const a=(sample[k]-1.5-field[k])/d,b=(sample[k]+1.5-field[k])/d;
            lower=Math.max(lower,Math.min(a,b));upper=Math.min(upper,Math.max(a,b));
          }
          if(lower>upper)valid=false;
        }
        if(valid&&lower<=upper&&lower>0&&upper<1){
          const cover=(lower+upper)/2;
          for(let v=lo;v<=hi;v++)provenEdge.set(i+(v-along)*step+edgeKey,{ink,cover});
          return true;
        }
      }
      return false;
    };
    const residualPlateau=(i:number,c:number)=>{
      const x=i%w,y=Math.floor(i/w);
      const same=(j:number)=>alpha(j)===255&&colors[j]===c&&fieldColor(j)!==c;
      if(x+1<w&&y+1<h&&same(i+1)&&same(i+w)&&same(i+w+1))return true;
      // Even one pixel across can be an independently authored long,
      // uniform colored line. A mathematically possible blend is not
      // evidence that this coherent opaque line really is antialias.
      for(const [length,step] of [[w-x,1],[h-y,w]])if(length>=8){
        let run=true;for(let k=1;k<8;k++)if(!same(i+k*step)){run=false;break;}
        if(run&&!straightEdge(i,step))return true;
      }
      return false;
    };
    let fringe=0,ambiguous=false;
    // Decide the coherent edges before reconstruction so their shared
    // coverage is applied to the entire witnessed line, including pixels
    // encountered earlier than the first quantized same-color run.
    for(let i=0;i<n;i++){
      if((i&4095)===0&&performance.now()>=deadline)return;
      if(alpha(i)!==255)continue;const c=colors[i];
      if(c===fieldColor(i)||solids.has(c)&&local(i,j=>square[j]>=2&&colors[j]===c))continue;
      if(residualPlateau(i,c))ambiguous=true;
    }
    for(let i=0;i<n;i++){
      if((i&4095)===0&&performance.now()>=deadline)return;
      const opacity=alpha(i);
      if(!opacity)continue;
      const x=i%w,y=Math.floor(i/w),t=at(x,y);
      const r=pixel(0,t),g=pixel(1,t),b=pixel(2,t),c=colors[i],base=pack(r,g,b);
      const p=4*i;
      replay[p]=r;replay[p+1]=g;replay[p+2]=b;replay[p+3]=opacity;
      let cover=0;
      if(opacity!==255){
        // Only a narrow coverage edge on transparent background.
        if(++fringe>n*.04||(x>1&&x<w-2&&y>1&&y<h-2&&!local(i,j=>!alpha(j)))||!local(i,j=>alpha(j)===255))return;
        for(let k=0;k<3;k++)if(Math.abs(Math.round(data[p+k]*opacity/255)-Math.round(replay[p+k]*opacity/255))>1)return;
      }else if(c===base){
        bins[Math.min(15,Math.floor(t*16))]++;
        if(c===start||c===end){
          // A visible extremum hidden behind a cut-out isn't an endpoint.
          const s=c===start?0:1;
          const center=isRadial&&Math.abs(x+.5-w/2)<=2&&Math.abs(y+.5-h/2)<=2;
          if((s?t>=.99:t<=.01)&&(center||flat.has(c)||x===0||x===w-1||y===0||y===h-1))support[s]++;
        }
      }else if(solids.has(c)&&local(i,j=>square[j]>=2&&colors[j]===c)){
        cover=1;add(c,1);
        replay[p]=c>>>16;replay[p+1]=(c>>>8)&255;replay[p+2]=c&255;
      }else{
        // A residual must be explained by local coverage between a known
        // solid and the predicted field. No free residual RGB channel.
        if(++fringe>n*.04)return;
        let ink=-1;
        const verticalEdge=provenEdge.get(i),horizontalEdge=provenEdge.get(i+n);
        if(verticalEdge&&horizontalEdge)return;
        const edge=verticalEdge??horizontalEdge;
        if(edge){
          ink=edge.ink;cover=edge.cover;const a=unpack(ink);
          const R=Math.round(r+(a[0]-r)*cover),G=Math.round(g+(a[1]-g)*cover),B=Math.round(b+(a[2]-b)*cover);
          if(Math.max(Math.abs(R-data[p]),Math.abs(G-data[p+1]),Math.abs(B-data[p+2]))>2)return;
          replay[p]=R;replay[p+1]=G;replay[p+2]=B;
        }else local(i,j=>{
          const v=colors[j];
          if(!solids.has(v)||alpha(j)!==255)return false;
          const dr=(v>>>16)-r,dg=((v>>>8)&255)-g,db=(v&255)-b;
          const t=((data[p]-r)*dr+(data[p+1]-g)*dg+(data[p+2]-b)*db)/(dr*dr+dg*dg+db*db);
          if(!(t>0))return false;
          const R=Math.round(r+clamp(t)*dr),G=Math.round(g+clamp(t)*dg),B=Math.round(b+clamp(t)*db);
          if(Math.max(Math.abs(R-data[p]),Math.abs(G-data[p+1]),Math.abs(B-data[p+2]))>2)return false;
          ink=v;cover=clamp(t);replay[p]=R;replay[p+1]=G;replay[p+2]=B;return true;
        });
        if(ink<0||!local(i,j=>{
          const u=at(j%w,Math.floor(j/w));
          return alpha(j)===255&&colors[j]===pack(pixel(0,u),pixel(1,u),pixel(2,u));
        }))return;
        add(ink,cover);
      }
      add(start,(1-t)*(1-cover)*opacity/255);add(end,t*(1-cover)*opacity/255);
      if(mass.size>8)return;
    }
    if(support.some(v=>v<(isRadial?4:8))||bins.filter(v=>v>=16).length<14)return;
    const sum=[...mass.values()].reduce((s,v)=>s+v,0);
    const pigments=Array.from(mass,([rgb,weight])=>({rgb:unpack(rgb),coverage:weight*100/sum}));
    return {replay,pigments,...(ambiguous?{ambiguousResidual:true as const}:{})};
  }
}

// Exact one-dimensional quantization constraints for t=clamp(a*i+b).
// A visibly constant endpoint plateau is required; this is not a general
// least-squares rescue of any line. All varying channels must admit the
// same t interval at every byte. Clamp endpoints constrain only one side of
// the unclamped field, allowing real authored constant endpoint regions.
function fitClampedAxisLine(line:Uint32Array,light:boolean,deadline:number):{field:Uint32Array;weights:Float64Array}|undefined{
  const length=line.length,start=line[0],end=line[length-1],A=unpack(start),B=unpack(end);
  if(start===end||new Set(line).size<24)return;
  let prefix=1,suffix=1;
  while(prefix<length&&line[prefix]===start)prefix++;
  while(suffix<length&&line[length-1-suffix]===end)suffix++;
  if(Math.max(prefix,suffix)<Math.max(8,Math.ceil(length*.02)))return;
  const f=(v:number)=>light?linear[2*v]:v;
  const a=A.map(f),delta=B.map((v,k)=>f(v)-a[k]);
  const lo=new Float64Array(length),hi=new Float64Array(length);
  for(let i=0;i<length;i++){
    if((i&255)===0&&performance.now()>=deadline)return;
    const value=unpack(line[i]);let lower=0,upper=1;
    for(let k=0;k<3;k++){
      const d=delta[k],v=value[k];
      if(!d){if(v!==A[k])return;continue;}
      const r=(f(Math.max(0,v-.5))-a[k])/d,q=(f(Math.min(255,v+.5))-a[k])/d;
      lower=Math.max(lower,Math.min(r,q));upper=Math.min(upper,Math.max(r,q));
    }
    if(lower>upper)return;lo[i]=lower;hi[i]=upper;
  }
  // With slope fixed, all pixel intervals intersect to an interval for b.
  // If they do not, the two extrema exclude an entire half of slope-space:
  // a*(i-j) >= lo[i]-hi[j]. Keep a bounded feasible interval, no fitting
  // tolerance can approve a source. This is the 1D analogue of solve().
  let minSlope=0,maxSlope=1;
  for(let pass=0;pass<72;pass++){
    if(performance.now()>=deadline||minSlope>maxSlope)return;
    const slope=(minSlope+maxSlope)/2;
    let low=-Infinity,high=Infinity,l=-1,u=-1;
    for(let i=0;i<length;i++){
      const off=slope*i;
      if(lo[i]>0&&lo[i]-off>low){low=lo[i]-off;l=i;}
      if(hi[i]<1&&hi[i]-off<high){high=hi[i]-off;u=i;}
    }
    if(l<0||u<0)return;
    if(low<=high){
      const offset=(low+high)/2;
      if(!(slope>0)||offset>=0&&slope*(length-1)+offset<=1)return;
      // Require a true clamped region with more than just the few endpoint
      // bytes that would round to an extreme of an ordinary full ramp.
      const plateau=Math.max(0,-offset/slope,(slope*(length-1)+offset-1)/slope);
      if(plateau<Math.max(4,length*.01))return;
      const field=new Uint32Array(length),weights=new Float64Array(length);
      for(let i=0;i<length;i++){
        const t=weights[i]=clamp(slope*i+offset);
        const rgb=a.map((v,k)=>Math.round((light?255*encode(v+delta[k]*t):v+delta[k]*t)+1e-10));
        field[i]=pack(rgb[0],rgb[1],rgb[2]);
        // The entire native candidate line is independently evaluated from
        // the model; byte-for-byte reconstruction, not residual copying.
        if(field[i]!==line[i])return;
      }
      return {field,weights};
    }
    if(l===u)return;
    const bound=(lo[l]-hi[u])/(l-u);
    if(l>u){if(!(bound>minSlope))return;minSlope=bound;}
    else{if(!(bound<maxSlope))return;maxSlope=bound;}
  }
}

// A bounded exact proposal for large native sources. Find a complete
// observed axis line; never infer invisible endpoints or reinterpret
// downsampled colors. Every original pixel must be an exact field sample,
// transparent, or a separately witnessed opaque solid.
function fitLargeAxis(data:Uint8Array,w:number,h:number,deadline:number):GradientFit|undefined{
  let x0=w,x1=-1,y0=h,y1=-1,visible=0;
  for(let y=0;y<h;y++){
    if(performance.now()>=deadline)return;
    for(let x=0;x<w;x++){
      const a=data[4*(y*w+x)+3];if(!a)continue;if(a!==255)return;
      x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);visible++;
    }
  }
  if(visible<4096||x1-x0<31||y1-y0<31)return;
  const rgb=(i:number)=>pack(data[4*i],data[4*i+1],data[4*i+2]);
  const candidates=new Map<string,{horizontal:boolean;length:number;start:number;end:number;field:Uint32Array;centered:boolean;weights?:Float64Array}>();
  // Keep the existing full-span proposal/search ordering verbatim. Only if
  // neither axis had a complete full-span line, try the new plateau model.
  for(const clamped of [false,true]){
  for(const horizontal of [true,false]){
    const length=horizontal?x1-x0+1:y1-y0+1;
    const cross=horizontal?y1-y0+1:x1-x0+1;
    for(let k=0;k<9;k++){
      if(performance.now()>=deadline)return;
      const j=Math.round(k*(cross-1)/8);
      const index=(i:number)=>horizontal?(y0+j)*w+x0+i:(y0+i)*w+x0+j;
      if(data[4*index(0)+3]!==255||data[4*index(length-1)+3]!==255)continue;
      const start=rgb(index(0)),end=rgb(index(length-1)),A=unpack(start),B=unpack(end);
      if(Math.max(...A.map((v,i)=>Math.abs(v-B[i])))<16)continue;
      if(clamped){
        const line=new Uint32Array(length);let opaque=true;
        for(let i=0;i<length;i++){
          const j=index(i);if(data[4*j+3]!==255){opaque=false;break;}line[i]=rgb(j);
        }
        if(!opaque)continue;
        for(const light of [false,true]){
          const fit=fitClampedAxisLine(line,light,deadline);
          if(fit){
            const key=(horizontal?'h:':'v:')+start+':'+end+':'+Array.from(fit.field).join(',');
            candidates.set(key,{horizontal,length,start,end,centered:false,...fit});
          }
        }
      }else for(const light of [false,true])for(const centered of [false,true]){
        const field=new Uint32Array(length),levels=new Set<number>();let match=true;
        const a=A.map(v=>light?linear[2*v]:v),b=B.map(v=>light?linear[2*v]:v);
        for(let i=0;i<length;i++){
          const t=centered?(i+.5)/length:i/(length-1);
          const values=a.map((v,j)=>Math.round((light?255*encode(v+(b[j]-v)*t):v+(b[j]-v)*t)+1e-10));
          const color=pack(values[0],values[1],values[2]);
          if(data[4*index(i)+3]!==255||rgb(index(i))!==color){match=false;break;}
          field[i]=color;levels.add(color);
        }
        if(match&&levels.size>=24){
          // Different interpolation conventions can be byte-identical;
          // collapse those rather than treating a tie as a second recipe.
          const key=(horizontal?'h:':'v:')+start+':'+end+':'+Array.from(field).join(',');
          candidates.set(key,{horizontal,length,start,end,field,centered});
        }
      }
      // A matching complete line is sufficient to nominate a proposal.
      // Do not try multiple different models until one gives fewer inks.
      if(candidates.size)break;
    }
    if(candidates.size)break;
  }
  if(candidates.size)break;
  }
  if(candidates.size!==1||performance.now()>=deadline)return;
  const {horizontal,length,start,end,field,centered,weights}=candidates.values().next().value!;
  const residuals=new Map<number,{count:number;square:number}>();
  let left=0,right=0;const bins=new Uint32Array(16),support=[0,0],endpointSquares=[0,0];
  let prev=new Uint16Array(w),cur=new Uint16Array(w);
  for(let y=0;y<h;y++){
    if(performance.now()>=deadline)return;
    cur.fill(0);
    for(let x=0;x<w;x++){
      const i=y*w+x,a=data[4*i+3];if(!a)continue;
      const coord=horizontal?x-x0:y-y0,c=rgb(i);
      if(c===field[coord]){
        const t=weights?weights[coord]:centered?(coord+.5)/length:coord/(length-1);
        left+=1-t;right+=t;bins[Math.min(15,Math.floor(t*16))]++;
        const endpoint=c===start?0:c===end?1:-1;
        if(endpoint>=0){
          support[endpoint]++;
          if(weights){
            cur[x]=x&&y&&rgb(i-1)===c&&rgb(i-w)===c&&rgb(i-w-1)===c?1+Math.min(cur[x-1],prev[x],prev[x-1]):1;
            endpointSquares[endpoint]=Math.max(endpointSquares[endpoint],cur[x]);
          }
        }
        continue;
      }
      // A true additional ink needs a native two-dimensional plateau of
      // its own, outside the proposed field. No small residual is dropped.
      let r=residuals.get(c);
      if(!r){if(residuals.size>=6||c===start||c===end)return;r={count:0,square:0};residuals.set(c,r);}
      r.count++;
      cur[x]=x&&y&&rgb(i-1)===c&&rgb(i-w)===c&&rgb(i-w-1)===c?1+Math.min(cur[x-1],prev[x],prev[x-1]):1;
      r.square=Math.max(r.square,cur[x]);
    }
    [prev,cur]=[cur,prev];
  }
  if(support.some(v=>v<8)||bins.filter(v=>v>=16).length<14)return;
  if([...residuals.values()].some(r=>r.square<10))return;
  if(performance.now()>=deadline)return;
  const replay=new Uint8ClampedArray(data.length);
  // Reconstruct from the accepted field and the exact supported solid roles.
  for(let y=0;y<h;y++){
    if(performance.now()>=deadline)return;
    for(let x=0;x<w;x++){
      const i=y*w+x;if(!data[4*i+3])continue;
      const c=rgb(i),base=field[horizontal?x-x0:y-y0];
      const selected=c===base?base:residuals.has(c)?c:undefined;if(selected===undefined)return;
      replay[4*i]=selected>>>16;replay[4*i+1]=(selected>>>8)&255;replay[4*i+2]=selected&255;replay[4*i+3]=255;
    }
  }
  const pigments=[{rgb:unpack(start),coverage:100*left/visible},{rgb:unpack(end),coverage:100*right/visible},
    ...Array.from(residuals,([c,r])=>({rgb:unpack(c),coverage:100*r.count/visible}))];
  return {replay,pigments,...(weights?{clampedAxis:true as const,...(endpointSquares.every(v=>v>=10)?{strongClampedAxis:true as const}:{})}:{})};
}

// Advisory only for compressed full-frame ramps. Fit one spatial direction
// to the strongest channel, then test all channels on every decoded pixel.
// A failed exact proof still cannot remove an ink or enable a price.
export function hasCompressedRamp(data:Uint8Array,w:number,h:number):boolean {
  if(w<64||h<64||w*h>524288||data.length!==4*w*h)return false;
  const midX=(w-1)/2,midY=(h-1)/2,n=w*h;
  const mean=[0,0,0],gx=[0,0,0],gy=[0,0,0];
  for(let i=0;i<n;i++){
    if(data[i*4+3]!==255)return false;
    const x=i%w-midX,y=Math.floor(i/w)-midY;
    for(let k=0;k<3;k++){
      const v=data[i*4+k];mean[k]+=v;gx[k]+=x*v;gy[k]+=y*v;
    }
  }
  for(let k=0;k<3;k++){
    mean[k]/=n;gx[k]*=12/(n*(w*w-1));gy[k]*=12/(n*(h*h-1));
  }
  const spans=gx.map((v,k)=>Math.abs(v)*w+Math.abs(gy[k])*h);
  const s=spans.indexOf(Math.max(...spans));
  if(spans[s]<48)return false;
  const ratios=gx.map((v,k)=>(v*gx[s]+gy[k]*gy[s])/(gx[s]**2+gy[s]**2));
  const levels=new Set<number>();
  for(let i=0;i<n;i++){
    const t=gx[s]*(i%w-midX)+gy[s]*(Math.floor(i/w)-midY);
    levels.add(data[i*4+s]);
    for(let k=0;k<3;k++)if(Math.abs(mean[k]+ratios[k]*t-data[i*4+k])>5)return false;
  }
  return levels.size>=40;
}
