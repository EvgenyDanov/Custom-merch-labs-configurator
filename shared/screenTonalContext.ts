/** Optional analysis-only spatial context for a tonal printing estimate.
 * Separate coherent spot regions remain ink candidates; no alpha, color or
 * geometry in the actual artwork/export is changed. */
export type TonalContextSpot={rgb:readonly [number,number,number];weight:number;matte?:boolean};
export type TonalContext={rgba:Uint8ClampedArray;spots:TonalContextSpot[];opaqueDarkMatte:boolean;overflow:boolean};
export function prepareTonalContext(d:Uint8Array|Uint8ClampedArray,w:number,h:number):TonalContext|undefined {
  const n=w*h;if(w<12||h<12)return;
  const queue=new Int32Array(n),visited=new Uint8Array(n),reserved=new Uint8Array(n);
  const spots=new Map<number,TonalContextSpot>();
  const maxSpots=32;let overflow=false;
  const key=(p:number)=>{const i=p*4;return d[i]*65536+d[i+1]*256+d[i+2];};
  const add=(rgb:number,weight:number,matte=false)=>{
    const prior=spots.get(rgb);
    if(prior){prior.weight+=weight;prior.matte ||= matte;}
    else if(spots.size>=maxSpots)overflow=true;
    else spots.set(rgb,{rgb:[rgb>>16,(rgb>>8)&255,rgb&255],weight,...(matte?{matte:true}:{})});
  };
  // An opaque, frame-connected, near-black matte is not photographic tone
  // evidence. It may still be intentionally printed, so retain its actual
  // dominant source color and area as a counted spot. This avoids treating
  // millions of uniform background pixels as a flat interior of the active
  // grayscale raster. Never infer transparency or a knockout from the matte.
  const nearBlack=(p:number)=>d[p*4+3]>=248&&Math.max(d[p*4],d[p*4+1],d[p*4+2])<=12;
  const frame:number[]=[];
  for(let x=0;x<w;x++){frame.push(x,(h-1)*w+x);}
  for(let y=1;y<h-1;y++){frame.push(y*w,y*w+w-1);}
  let opaqueDarkMatte=false;
  const seeds=frame.filter(nearBlack);
  if(seeds.length>=frame.length*.6){
    let head=0,tail=0,weight=0;
    const counts=new Map<number,number>();
    for(const p of seeds)if(!visited[p]){visited[p]=1;queue[tail++]=p;}
    const visit=(p:number)=>{if(!visited[p]&&nearBlack(p)){visited[p]=1;queue[tail++]=p;}};
    while(head<tail){const p=queue[head++],x=p%w,a=d[p*4+3]/255,k=key(p);weight+=a;counts.set(k,(counts.get(k)??0)+a);
      if(x>0)visit(p-1);if(x<w-1)visit(p+1);if(p>=w)visit(p-w);if(p<n-w)visit(p+w);
    }
    if(weight>=n*.12&&weight<n*.98){
      let best=0,mass=0;for(const [k,v] of counts)if(v>mass){best=k;mass=v;}
      for(let j=0;j<tail;j++)reserved[queue[j]]=1;
      add(best,weight,true);opaqueDarkMatte=true;
    }
  }
  visited.fill(0);
  // Identify independent local flat swatches BEFORE RGB histogram binning.
  // A standalone exact-white shape can share a coarse bin with thousands of
  // tinted photo pixels; its global core/weight would otherwise be diluted.
  // Exact opaque connected components with a substantial flat interior and
  // contrast at their boundary are counted as spot candidates. A gradual
  // highlight plateau surrounded by similar tones stays in the tonal model.
  const flatCore=(p:number,k:number)=>{
    const x=p%w,y=Math.floor(p/w);if(x<2||x>=w-2||y<2||y>=h-2||d[p*4+3]<248)return false;
    for(const q of [p-1,p+1,p-2,p+2,p-w,p+w,p-2*w,p+2*w])if(reserved[q]||d[q*4+3]<248||key(q)!==k)return false;
    return true;
  };
  for(let p=0;p<n;p++){
    if(visited[p]||reserved[p]||!flatCore(p,key(p)))continue;
    const k=key(p),r=k>>16,g=(k>>8)&255,b=k&255;
    let head=0,tail=0,core=0,boundary=0,contrasting=0,weight=0;
    visited[p]=1;queue[tail++]=p;
    const visit=(q:number)=>{
      const i=q*4;
      if(!reserved[q]&&d[i+3]>=240&&key(q)===k){if(!visited[q]){visited[q]=1;queue[tail++]=q;}return;}
      boundary++;if(d[i+3]<24||(d[i]-r)**2+(d[i+1]-g)**2+(d[i+2]-b)**2>=24**2)contrasting++;
    };
    while(head<tail){const q=queue[head++],x=q%w;weight+=d[q*4+3]/255;if(flatCore(q,k))core++;
      if(x>0)visit(q-1);if(x<w-1)visit(q+1);if(q>=w)visit(q-w);if(q<n-w)visit(q+w);
    }
    if(core>=9&&tail>=25&&boundary>0&&contrasting>=boundary*.65){
      // Preserve actual source RGB; distinct independent spots are not
      // averaged into the nearby hue family or into each other.
      for(let j=0;j<tail;j++)reserved[queue[j]]=1;
      add(k,weight);
      if(overflow)break;
    }
  }
  if(!spots.size)return;
  const rgba=new Uint8ClampedArray(d);for(let p=0;p<n;p++)if(reserved[p])rgba[p*4+3]=0;
  return {rgba,spots:[...spots.values()],opaqueDarkMatte,overflow};
}
