/** Optional analysis-only spatial context for a tonal printing estimate.
 * Separate coherent spot regions remain ink candidates; no alpha, color or
 * geometry in the actual artwork/export is changed. */
export type TonalContextSpot={rgb:readonly [number,number,number];weight:number;matte?:boolean;approximate?:boolean};
export type TonalContext={rgba:Uint8ClampedArray;spots:TonalContextSpot[];opaqueDarkMatte:boolean;overflow:boolean};
export function prepareTonalContext(d:Uint8Array|Uint8ClampedArray,w:number,h:number,adaptive=false,sourceFrame?:readonly number[]):TonalContext|undefined {
  const n=w*h;if(w<12||h<12)return;
  const queue=new Int32Array(n),visited=new Uint8Array(n),reserved=new Uint8Array(n);
  const spots=new Map<number,TonalContextSpot>();
  const maxSpots=32;let overflow=false;
  const key=(p:number)=>{const i=p*4;return d[i]*65536+d[i+1]*256+d[i+2];};
  const add=(rgb:number,weight:number,matte=false,approximate=false)=>{
    const spotKey=matte?rgb+0x1000000:rgb;
    const prior=spots.get(spotKey);
    if(prior){prior.weight+=weight;prior.matte ||= matte;}
    else if(spots.size>=maxSpots)overflow=true;
    else spots.set(spotKey,{rgb:[rgb>>16,(rgb>>8)&255,rgb&255],weight,...(matte?{matte:true}:{}),...(approximate?{approximate:true}:{})});
  };
  // An opaque, frame-connected, near-black matte is not photographic tone
  // evidence. It may still be intentionally printed, so retain its actual
  // dominant source color and area as a counted spot. This avoids treating
  // millions of uniform background pixels as a flat interior of the active
  // grayscale raster. Never infer transparency or a knockout from the matte.
  const nearBlack=(p:number)=>d[p*4+3]>=248&&Math.max(d[p*4],d[p*4+1],d[p*4+2])<=12;
  const frame:number[]=[];
  let matteSupport=n;
  if(Array.isArray(sourceFrame)&&sourceFrame.length>=Math.min(w,h)&&sourceFrame.length<=8*(w+h)&&
    new Set(sourceFrame).size===sourceFrame.length&&sourceFrame.every(p=>{
      if(!Number.isSafeInteger(p)||p<0||p>=n||d[p*4+3]<248)return false;
      const x=p%w,y=Math.floor(p/w);
      return x===0||x===w-1||y===0||y===h-1||d[(p-1)*4+3]<248||d[(p+1)*4+3]<248||d[(p-w)*4+3]<248||d[(p+w)*4+3]<248;
    })){
   frame.push(...sourceFrame);
   // Worker verified that the opaque support is the full original image,
   // so use its area rather than transparent rotation padding.
   matteSupport=0;for(let p=0;p<n;p++)if(d[p*4+3]>=248)matteSupport++;
  }else{
   for(let x=0;x<w;x++){frame.push(x,(h-1)*w+x);}
   for(let y=1;y<h-1;y++){frame.push(y*w,y*w+w-1);}
  }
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
    if(weight>=matteSupport*.12&&weight<matteSupport*.98){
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
    const visit=(q:number,from:number)=>{
      const i=q*4;
      if(!reserved[q]&&d[i+3]>=240&&key(q)===k){if(!visited[q]){visited[q]=1;queue[tail++]=q;}return;}
      boundary++;if(d[i+3]<24||(d[i]-r)**2+(d[i+1]-g)**2+(d[i+2]-b)**2>=24**2){contrasting++;return;}
      // A sharp flat glyph may meet anti-aliased *coverage*, not an
      // immediate RGB edge. Look one/two pixels further along the outward
      // ray for a transparent boundary; do not extend a purely tonal
      // plateau based on color difference alone.
      if(adaptive&&d[i+3]<240){const dx=q%w-from%w,dy=Math.floor(q/w)-Math.floor(from/w);for(let n=1;n<=2;n++){
        const x=q%w+dx*n,y=Math.floor(q/w)+dy*n;if(x<0||x>=w||y<0||y>=h||d[(y*w+x)*4+3]<24){contrasting++;break;}
      }}
    };
    while(head<tail){const q=queue[head++],x=q%w;weight+=d[q*4+3]/255;if(flatCore(q,k))core++;
      if(x>0)visit(q-1,q);if(x<w-1)visit(q+1,q);if(q>=w)visit(q-w,q);if(q<n-w)visit(q+w,q);
    }
    if(core>=9&&tail>=25&&boundary>0&&contrasting>=boundary*.65){
      // Preserve actual source RGB; distinct independent spots are not
      // averaged into the nearby hue family or into each other.
      for(let j=0;j<tail;j++)reserved[queue[j]]=1;
      add(k,weight);
      if(overflow)break;
    }
  }
  // A small compression/quantization jitter must not invalidate an otherwise
  // solid bounded shape. Identify locally steady interiors by a fixed
  // RGB radius around a modal swatch, then validate connected components.
  // The radius is anchored to the swatch (not neighbor-to-neighbor), so a
  // smooth gradient cannot be flooded by a chain of small differences.
  if(adaptive&&!overflow){
    const near=(p:number,r:number,g:number,b:number,tolerance:number)=>{
      const i=p*4;return !reserved[p]&&d[i+3]>=240&&Math.abs(d[i]-r)<=tolerance&&Math.abs(d[i+1]-g)<=tolerance&&Math.abs(d[i+2]-b)<=tolerance;
    };
    const localCore=(p:number,r:number,g:number,b:number,tolerance:number)=>{
      const x=p%w,y=Math.floor(p/w);if(x<2||x>=w-2||y<2||y>=h-2||!near(p,r,g,b,tolerance))return false;
      return near(p-1,r,g,b,tolerance)&&near(p+1,r,g,b,tolerance)&&near(p-2,r,g,b,tolerance)&&near(p+2,r,g,b,tolerance)&&near(p-w,r,g,b,tolerance)&&near(p+w,r,g,b,tolerance)&&near(p-2*w,r,g,b,tolerance)&&near(p+2*w,r,g,b,tolerance);
    };
    const modes=new Map<number,{weight:number;r:number;g:number;b:number;seeds:number[]}>();
    for(let p=0;p<n;p++){
      const i=p*4,r=d[i],g=d[i+1],b=d[i+2];if(reserved[p]||!localCore(p,r,g,b,7))continue;
      const k=(r>>3)*1024+(g>>3)*32+(b>>3),prior=modes.get(k);
      if(prior){prior.weight++;prior.r+=r;prior.g+=g;prior.b+=b;prior.seeds.push(p);}
      else modes.set(k,{weight:1,r,g,b,seeds:[p]});
    }
    const peaks=[...modes.values()].filter(m=>m.weight>=Math.max(12,n*.0004)).sort((a,b)=>b.weight-a.weight).slice(0,20);
    for(const peak of peaks){
      const r=Math.round(peak.r/peak.weight),g=Math.round(peak.g/peak.weight),b=Math.round(peak.b/peak.weight);
      if([...spots.values()].some(s=>Math.max(Math.abs(s.rgb[0]-r),Math.abs(s.rgb[1]-g),Math.abs(s.rgb[2]-b))<=10))continue;
      visited.fill(0);
      for(const p of peak.seeds){
        if(visited[p]||reserved[p]||!localCore(p,r,g,b,9))continue;
        let head=0,tail=0,core=0,boundary=0,contrasting=0,weight=0;
        const counts=new Map<number,number>();
        visited[p]=1;queue[tail++]=p;
        const visit=(q:number,from:number)=>{
          if(near(q,r,g,b,10)){if(!visited[q]){visited[q]=1;queue[tail++]=q;}return;}
          const i=q*4;boundary++;
          if(d[i+3]<24||(d[i]-r)**2+(d[i+1]-g)**2+(d[i+2]-b)**2>=32**2){contrasting++;return;}
          // Edge may be antialiased; short directional contrast evidence is
          // much stronger than a large histogram spread. Limit this to
          // short ramps, never traverse arbitrary shaded regions.
          const dx=q%w-from%w,dy=Math.floor(q/w)-Math.floor(from/w);
          for(let t=1;t<=2;t++){
            const x=q%w+dx*t,y=Math.floor(q/w)+dy*t;
            if(x<0||x>=w||y<0||y>=h){contrasting++;break;}
            const j=(y*w+x)*4;
            if(d[j+3]<24||(d[j]-r)**2+(d[j+1]-g)**2+(d[j+2]-b)**2>=42**2){contrasting++;break;}
          }
        };
        while(head<tail){const q=queue[head++],x=q%w,a=d[q*4+3]/255,k=key(q);weight+=a;counts.set(k,(counts.get(k)??0)+a);if(localCore(q,r,g,b,9))core++;
          if(x>0)visit(q-1,q);if(x<w-1)visit(q+1,q);if(q>=w)visit(q-w,q);if(q<n-w)visit(q+w,q);
        }
        if(core>=12&&tail>=36&&core>=tail*.3&&boundary>0&&contrasting>=boundary*.65){
          let best=0,mass=0;for(const [k,v] of counts)if(v>mass){best=k;mass=v;}
          // Similar independently extracted noisy components can share the
          // same genuine pigment; don't reserve extra shade bins as spots.
          const prior=[...spots.entries()].find(([,s])=>!s.matte&&Math.max(Math.abs(s.rgb[0]-(best>>16)),Math.abs(s.rgb[1]-((best>>8)&255)),Math.abs(s.rgb[2]-(best&255)))<=8);
          for(let j=0;j<tail;j++)reserved[queue[j]]=1;
          add(prior?.[0]??best,weight,false,true);
          if(overflow)break;
        }
      }
      if(overflow)break;
    }
  }
  if(!spots.size)return;
  const rgba=new Uint8ClampedArray(d);for(let p=0;p<n;p++)if(reserved[p])rgba[p*4+3]=0;
  return {rgba,spots:[...spots.values()],opaqueDarkMatte,overflow};
}
