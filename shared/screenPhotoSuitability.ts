/**
 * A limited spot-ink palette is not a proof of photographic separability.
 *
 * White/black shading and ordinary tinting of a source pigment leave its
 * direction in the achromatic-orthogonal plane approximately invariant. A
 * photograph can have a narrow hue histogram, yet continuously vary in a
 * second color direction (different illuminated materials, reflected color,
 * etc.). Count such regions as evidence against an automatic spot quote,
 * not as an invented number of extra plates.
 *
 * Test both the primary and shadow anchors, use only visible, nearly constant-alpha local interiors,
 * require coherent smooth tonal variation AND many actual unsupported color
 * levels. Edge antialiasing, tiny isolated accents and random/distressed
 * texture by themselves do not establish this evidence. Tiles keep a small
 * photo surrounded by a large flat logo from being averaged out.
 */
type SourceInk = {sourceHex:string;tonalRole?:'neutral'|'black'|'main'|'shadow'};
const INV_SQRT_2=1/Math.sqrt(2),INV_SQRT_6=1/Math.sqrt(6);
const TILE=32;
const MAX_PIXELS=1_048_576;
export const SCREEN_PHOTOGRAPHIC_REASON='В изображении непрерывные полноцветные переходы, не воспроизводимые уверенно выявленными смесевыми красками. Рекомендуем ДТФ; для шелкографии требуется проверка полноцветного цветоделения технологом.';
type Tile={n:number;off:number;softOff:number;flat:number;edge:number;colors:Set<number>;light:Set<number>};
const tile=():Tile=>({n:0,off:0,softOff:0,flat:0,edge:0,colors:new Set(),light:new Set()});
const sourceRgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
function axes(inks:readonly SourceInk[]):[number,number][] {
  const out:[number,number][]=[];
  for(const ink of inks){
    if(ink.tonalRole==='neutral'||ink.tonalRole==='black'||!/^#[0-9a-f]{6}$/i.test(ink.sourceHex))continue;
    const [r,g,b]=sourceRgb(ink.sourceHex);
    const u=(r-g)*INV_SQRT_2,v=(r+g-2*b)*INV_SQRT_6,m=Math.hypot(u,v);
    // Near-neutral swatches cannot explain a distinctly chromatic axis.
    if(m<9)continue;
    const a:[number,number]=[u/m,v/m];
    if(!out.some(([x,y])=>x*a[0]+y*a[1]>.9999))out.push(a);
  }
  return out;
}
/** A few exact visible RGBs, or a provably achromatic/single-axis image,
 * cannot have a continuously independent chromatic surface. Check all moderately visible
 * pixels, not a histogram majority: large flat logos must not hide a small
 * photo. A bounded handful of isolated exceptions cannot form even one
 * qualifying photographic region. */
function demonstrablyLimited(rgba:Uint8Array|Uint8ClampedArray):boolean {
  const values=new Set<number>();
  let au=0,av=0,longest=0;
  for(let i=0;i<rgba.length;i+=4){
    if(rgba[i+3]<96)continue;
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
    if(values.size<=12)values.add(r*65536+g*256+b);
    const u=(r-g)*INV_SQRT_2,v=(r+g-2*b)*INV_SQRT_6,mag=u*u+v*v;
    if(mag>longest){au=u;av=v;longest=mag;}
  }
  if(values.size<=12||longest<=1)return true;
  const length=Math.sqrt(longest);au/=length;av/=length;
  let exceptions=0;
  for(let i=0;i<rgba.length;i+=4){
    if(rgba[i+3]<96)continue;
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2],u=(r-g)*INV_SQRT_2,v=(r+g-2*b)*INV_SQRT_6;
    if(Math.abs(u*av-v*au)>1&&++exceptions>=16)return false;
  }
  return true;
}
/** Positive evidence only. False means not detected, not a proof of production
 * suitability; the existing spot count/complexity checks still apply. */
export function screenPhotographicRisk(
  rgba:Uint8Array|Uint8ClampedArray,width:number,height:number,inks:readonly SourceInk[]
):boolean {
  if(width<32||height<32||width*height>MAX_PIXELS||width*height*4!==rgba.length||!inks.length)return false;
  if(demonstrablyLimited(rgba))return false;
  const basis=axes(inks);
  // The actual analyzer proxy is already bounded to one megapixel. Keep
  // neighboring pixels at native proxy resolution: decimating without
  // averaging would manufacture high-frequency edges in fine photo texture.
  const stride=1;
  const w=Math.ceil(width/stride),h=Math.ceil(height/stride);
  const nx=Math.ceil(w/TILE)+1,ny=Math.ceil(h/TILE)+1;
  const n=nx*ny,grids=[Array.from({length:n},tile),Array.from({length:n},tile)];
  const row=width*4*stride,pixel=4*stride;
  // The classification is a pure function of exact RGB and this call's
  // fixed ink basis. Bounded direct-mapped cache never shares a decision
  // between distinct colors, and collisions merely recompute the witness.
  const colorCacheSize=4096,colorKeys=new Int32Array(colorCacheSize).fill(-1),colorStates=new Uint8Array(colorCacheSize);
  const colorState=(r:number,g:number,b:number)=>{
    const key=r*65536+g*256+b,slot=(Math.imul(key^(key>>>12),0x9e3779b1)>>>0)&(colorCacheSize-1);
    if(colorKeys[slot]===key)return colorStates[slot];
    const cu=(r-g)*INV_SQRT_2,cv=(r+g-2*b)*INV_SQRT_6,mag2=cu*cu+cv*cv;
    let state=0;
    if(mag2>=100){
      state=1;
      for(const [au,av] of basis)if(cu*au+cv*av>=0&&Math.abs(cu*av-cv*au)<10){state=0;break;}
    }
    colorKeys[slot]=key;colorStates[slot]=state;
    return state;
  };
  let unsupported=0;
  for(let sy=1;sy<h-1;sy++){
    const y=sy*stride;
    if(y+stride>=height)break;
    const ta=Math.floor(sy/TILE)*nx,tb=Math.floor((sy+TILE/2)/TILE)*nx;
    for(let sx=1;sx<w-1;sx++){
      const x=sx*stride;
      if(x+stride>=width)break;
      const i=(y*width+x)*4;
      // A color hidden by a transparency fringe or a halftone hole is not a
      // solid photographic interior. Ignore nearly transparent RGB garbage.
      const al=rgba[i+3],ar1=rgba[i-pixel+3],ar2=rgba[i+pixel+3],ar3=rgba[i-row+3],ar4=rgba[i+row+3];
      const alo=Math.min(al,ar1,ar2,ar3,ar4),ahi=Math.max(al,ar1,ar2,ar3,ar4);
      if(alo<96||alo<224&&ahi-alo>12)continue;
      const a=grids[0][ta+Math.floor(sx/TILE)];
      const b=grids[1][tb+Math.floor((sx+TILE/2)/TILE)];
      a.n++;b.n++;
      const r=rgba[i],g=rgba[i+1],bb=rgba[i+2];
      const delta=(j:number)=>Math.max(Math.abs(r-rgba[j]),Math.abs(g-rgba[j+1]),Math.abs(bb-rgba[j+2]));
      const l=delta(i-pixel),rr=delta(i+pixel),u=delta(i-row),d=delta(i+row);
      const maximum=Math.max(l,rr,u,d),minimum=Math.min(l,rr,u,d);
      const gradual=maximum<=32&&maximum>=4&&minimum>=1;
      if(maximum<=3){a.flat++;b.flat++;}
      if(maximum>32){a.edge++;b.edge++;}
      // Distance to the nearest positive chromatic ray; cache only exact
      // RGB witness, never change the spatial tile statistics or predicate.
      if(!colorState(r,g,bb))continue;
      a.off++;b.off++;
      if(!gradual)continue;
      a.softOff++;b.softOff++;unsupported++;
      const q=(r>>3)*1024+(g>>3)*32+(bb>>3),light=(r+g+bb)>>4;
      a.colors.add(q);a.light.add(light);b.colors.add(q);b.light.add(light);
    }
  }
  if(unsupported<160)return independentSurfaceColor(rgba,width,height);
  // A qualifying region has sustained unsupported color throughout a
  // smooth-textured interior, not a single hue shift along a high-contrast
  // edge. Require multiple substantial regions in one grid, or one region
  // with exceptionally strong local evidence. The two grids never count
  // overlapping tiles as independent corroboration.
  for(const grid of grids){
    let corroborating=0;
    for(const t of grid){
      if(t.n<256||t.softOff<64||t.flat>t.n*.45||t.edge>t.n*.35||t.colors.size<20||t.light.size<6)continue;
      if(t.softOff>=t.n*.46&&t.softOff>=160&&t.off>=t.n*.55)return true;
      if(t.softOff>=t.n*.24&&t.off>=t.n*.35)corroborating++;
    }
    if(corroborating>=2)return true;
  }
  return independentSurfaceColor(rgba,width,height);
}

/** Independently varying chromatic components of a continuous-tone region.
 * A uniform white/black tint of any single ink stays a line in this plane;
 * so does interpolation directly between two spot colors. Real material
 * colors can vary in two independent chromatic directions even after overall
 * color grading and even if their hue rays are close to existing anchors.
 *
 * Measure low-frequency color, not RGB histogram size: only average compact,
 * visible, nearly constant-alpha, internally coherent 4×4 patches, then inspect locally connected
 * patches. Separate solid swatches cannot be combined merely because they
 * are present in the same tile. Block means suppress JPEG/raster grain,
 * while an explicit gradient edge/alpha hole breaks connectivity.
 */
function independentSurfaceColor(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number):boolean {
  const B=4,w=Math.floor(width/B),h=Math.floor(height/B);
  if(w<8||h<8)return false;
  const count=w*h,valid=new Uint8Array(count),rgb=new Float32Array(count*3);
  let usable=0;
  for(let y=0;y<h;y++)block:for(let x=0;x<w;x++){
    let r=0,g=0,b=0,rlo=255,glo=255,blo=255,rhi=0,ghi=0,bhi=0,alo=255,ahi=0;
    for(let dy=0;dy<B;dy++)for(let dx=0;dx<B;dx++){
      const i=((y*B+dy)*width+x*B+dx)*4;
      // One sub-threshold alpha makes the entire block invalid, regardless
      // of every later sample. Skip its unused sums, not any valid block.
      if(rgba[i+3]<96)continue block;
      alo=Math.min(alo,rgba[i+3]);ahi=Math.max(ahi,rgba[i+3]);
      const rr=rgba[i],gg=rgba[i+1],bb=rgba[i+2];
      r+=rr;g+=gg;b+=bb;
      rlo=Math.min(rlo,rr);glo=Math.min(glo,gg);blo=Math.min(blo,bb);
      rhi=Math.max(rhi,rr);ghi=Math.max(ghi,gg);bhi=Math.max(bhi,bb);
    }
    if(alo<96||alo<224&&ahi-alo>12||Math.max(rhi-rlo,ghi-glo,bhi-blo)>50)continue;
    const i=y*w+x,j=i*3;
    valid[i]=1;rgb[j]=r/16;rgb[j+1]=g/16;rgb[j+2]=b/16;usable++;
  }
  if(usable<40)return false;
  const seen=new Int32Array(count),stack=new Int32Array(256);
  let generation=0;
  const adjacent=(i:number,j:number):boolean=>valid[j]!==0&&
    Math.max(Math.abs(rgb[i*3]-rgb[j*3]),Math.abs(rgb[i*3+1]-rgb[j*3+1]),Math.abs(rgb[i*3+2]-rgb[j*3+2]))<=22;
  // Fixed small and larger windows; overlap offsets avoid making
  // eligibility depend on whether a natural region straddles a tile edge.
  for(const size of [8,16])for(const offset of [0,size/2]){
    let qualified=0,qualifiedMass=0;
    for(let y0=-offset;y0<h;y0+=size)for(let x0=-offset;x0<w;x0+=size){
      const x1=Math.max(0,x0),x2=Math.min(w,x0+size),y1=Math.max(0,y0),y2=Math.min(h,y0+size);
      if(x2-x1<4||y2-y1<4)continue;
      // A component's quantized color set is a subset of its entire tile.
      // When even the complete valid tile cannot reach the existing color
      // threshold, no traversal or covariance calculation could qualify.
      const minColors=size===8?12:20,wholeColors=new Set<number>();
      tileColors:for(let y=y1;y<y2;y++)for(let x=x1;x<x2;x++){
        const i=y*w+x;if(!valid[i])continue;const j=i*3;
        wholeColors.add((rgb[j]>>2)*4096+(rgb[j+1]>>2)*64+(rgb[j+2]>>2));
        if(wholeColors.size>=minColors)break tileColors;
      }
      if(wholeColors.size<minColors)continue;
      generation++;
      for(let y=y1;y<y2;y++)for(let x=x1;x<x2;x++){
        const start=y*w+x;
        if(!valid[start]||seen[start]===generation)continue;
        let length=1,mass=0,su=0,sv=0,sl=0,suu=0,svv=0,suv=0,sll=0;
        let xmin=x,xmax=x,ymin=y,ymax=y;
        const colors=new Set<number>();
        stack[0]=start;seen[start]=generation;
        while(length){
          const i=stack[--length],xx=i%w,yy=Math.floor(i/w),j=i*3,r=rgb[j],g=rgb[j+1],b=rgb[j+2];
          const u=(r-g)*INV_SQRT_2,v=(r+g-2*b)*INV_SQRT_6,l=(r+g+b)/Math.sqrt(3);
          mass++;su+=u;sv+=v;sl+=l;suu+=u*u;svv+=v*v;suv+=u*v;sll+=l*l;
          colors.add((r>>2)*4096+(g>>2)*64+(b>>2));xmin=Math.min(xmin,xx);xmax=Math.max(xmax,xx);ymin=Math.min(ymin,yy);ymax=Math.max(ymax,yy);
          // Validate actual smooth adjacency, not disconnected color
          // histogram bins. Visit each patch exactly once per window.
          const push=(q:number)=>{if(seen[q]!==generation&&adjacent(i,q)){seen[q]=generation;stack[length++]=q;}};
          if(xx>x1)push(i-1);if(xx<x2-1)push(i+1);if(yy>y1)push(i-w);if(yy<y2-1)push(i+w);
        }
        if(mass<(size===8?22:54)||xmax-xmin<3||ymax-ymin<3||colors.size<(size===8?12:20))continue;
        const cuu=suu/mass-(su/mass)**2,cvv=svv/mass-(sv/mass)**2,cuv=suv/mass-su*sv/(mass*mass);
        const dl=Math.sqrt(Math.max(0,sll/mass-(sl/mass)**2));
        // Two eigenvalues of centered chromatic covariance (analytic; no
        // matrix library). Independent variation must exceed averaged
        // quantization noise as an absolute and a relative contribution.
        const rad=Math.hypot(cuu-cvv,2*cuv),major=Math.sqrt(Math.max(0,(cuu+cvv+rad)/2)),minor=Math.sqrt(Math.max(0,(cuu+cvv-rad)/2));
        if(dl<5||major<4)continue;
        if(minor>=1.25&&minor>=major*.055){
          qualified++;qualifiedMass+=mass;
          if(minor>=3&&mass>=40&&colors.size>=20)return true;
        }

      }
    }
    if(qualified>=2&&qualifiedMass>=60)return true;
  }
  return false;
}
