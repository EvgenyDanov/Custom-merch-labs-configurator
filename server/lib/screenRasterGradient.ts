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
function solve(indices: number[],w:number,h:number,lo:Float64Array,hi:Float64Array):Field|undefined {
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

export function fitRasterGradient(data:Uint8Array,w:number,h:number){
  const n=w*h;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<32||h<32||n>524288||data.length!==4*n)return;
  const single=fitField(data,w,h);
  if(single)return single;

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
  let total=0;
  for(const [x,y,width,height] of vertical?[[0,0,gap,h],[next,0,w-next,h]]:[[0,0,w,gap],[0,next,w,h-next]]){
    const panel=new Uint8Array(width*height*4);
    for(let j=0;j<height;j++){
      const offset=4*((j+y)*w+x);
      panel.set(data.subarray(offset,offset+4*width),4*j*width);
    }
    const fit=fitField(panel,width,height);
    if(!fit)return;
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
  return {replay,pigments:Array.from(weights,([c,v])=>({rgb:unpack(c),coverage:v/total})),multiple:true};
}

function fitField(data:Uint8Array,w:number,h:number){
  const n=w*h;
  const colors=new Int32Array(n),square=new Uint16Array(n),flat=new Set<number>();
  const alpha=(i:number)=>data[4*i+3];
  // Large constant patches are held out of the fit, even on the color line.
  for(let i=0;i<n;i++){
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
    const field=solve(train,w,h,lo,hi);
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
      const c=colors[i],x=i%w,y=Math.floor(i/w);
      if(!flat.has(c)||c===start||c===end||alpha(i)!==255){square[i]=0;continue;}
      const t=at(x,y);
      if(c===pack(pixel(0,t),pixel(1,t),pixel(2,t))){square[i]=0;continue;}
      square[i]=y&&x&&colors[i-1]===c&&colors[i-w]===c&&colors[i-w-1]===c?
        1+Math.min(square[i-1],square[i-w],square[i-w-1]):1;
      if(square[i]>=5)solids.add(c);
    }
    let fringe=0;
    for(let i=0;i<n;i++){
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
        local(i,j=>{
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
    return {replay,pigments};
  }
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
