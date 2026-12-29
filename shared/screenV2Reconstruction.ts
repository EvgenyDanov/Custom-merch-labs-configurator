import {screenRgbToLabD50} from './screenColorLab';
import type {ScreenAnalysisOptions} from './screenAnalysis';
import type {V2Rgb,V2Candidate,V2Regions} from './screenV2Regions';

/** A digital, analysis-only coverage model; not a calibrated ink mixture,
 * halftone dot generator or production separation. Alpha remains in the source.
 * secondary=-1: solid primary. secondary=-2: substrate or white underbase
 * (see background). secondary=-3: density-correlated darkening endpoint,
 * RGB black only for the digital proof of partially premultiplied-like art.
 * mix is the secondary coverage fraction, 0..255.
 * primary=-1 marks a transparent or unresolved pixel (never counted as ink). */
export interface V2Masks {
  primary:Int16Array;
  secondary:Int16Array;
  mix:Uint8Array;
  background:V2Rgb;
}
export interface V2Reconstruction {
  palette:{rgb:V2Rgb;weight:number;protected:boolean}[];
  modeledCoverage:number;
  p95Error:number;
  maxError:number;
  residualWeight:number;
  /** Largest incoherent/non-edge residual component in pixels. */
  residualLargest:number;
  /** All residuals, including verified narrow edge-fringing. */
  residualLargestAny:number;
  edgeResidualWeight:number;
  residualComponents:number;
  unexplainedAccent:boolean;
  tonalCoverage:number;
  /** Portion explained by positively supported alpha-linked pigment density. */
  densityCoverage?:number;
  accepted:boolean;
  reason:string;
  masks?:V2Masks;
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32;
const MAX_COLORS=65536,LOCAL_RADIUS=5;
const round=(v:number)=>Math.round(v*100)/100;
const clamp=(v:number,min=0,max=1)=>Math.max(min,Math.min(max,v));
const keyOf=(r:number,g:number,b:number)=>r*65536+g*256+b;
const dist2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
type Lab=readonly [number,number,number];
/** Symmetric chroma-scaled Lab error (approximate Delta E94). It gives
 * chromatically distinct details weight without treating 1 RGB unit of
 * compression noise in a saturated region as a new physical pigment. */
function labError(a:Lab,b:Lab,c1=Math.hypot(a[1],a[2]),c2=Math.hypot(b[1],b[2])):number {
  const cm=(c1+c2)/2;
  const dc=c1-c2,dh2=Math.max(0,(a[1]-b[1])**2+(a[2]-b[2])**2-dc*dc);
  return Math.sqrt((a[0]-b[0])**2+(dc/(1+.045*cm))**2+dh2/(1+.015*cm)**2);
}
const rgbOk=(x:V2Rgb)=>Array.isArray(x)&&x.length===3&&x.every(n=>Number.isFinite(n)&&n>=0&&n<=255);
const sourceRgb=(rgba:Uint8Array|Uint8ClampedArray,i:number):V2Rgb=>[rgba[i],rgba[i+1],rgba[i+2]];
const failure=(reason:string):V2Reconstruction=>({palette:[],modeledCoverage:0,p95Error:100,maxError:100,residualWeight:0,residualLargest:0,residualLargestAny:0,edgeResidualWeight:0,residualComponents:0,unexplainedAccent:false,tonalCoverage:0,densityCoverage:0,accepted:false,reason});

/** Dilate only actual seeds in the identical fixed-radius rectangle.
 * Prefix/suffix ORs over blocks one window wide avoid revisiting eleven
 * neighbors per pixel. Each full window spans at most two blocks and
 * a clipped edge uses one or two of the same block prefix/suffix values. */
export function v2LocalSeedMasks(seeds:Uint32Array,w:number,h:number):Uint32Array {
  const horizontal=new Uint32Array(seeds.length),out=new Uint32Array(seeds.length);
  const window=2*LOCAL_RADIUS+1,prefix=new Uint32Array(Math.max(w,h)),suffix=new Uint32Array(prefix.length);
  function line(src:Uint32Array,dst:Uint32Array,start:number,stride:number,len:number){
    for(let begin=0;begin<len;begin+=window){
      const end=Math.min(len,begin+window);
      let bits=0;
      for(let j=begin;j<end;j++){bits|=src[start+j*stride];prefix[j]=bits;}
      bits=0;
      for(let j=end-1;j>=begin;j--){bits|=src[start+j*stride];suffix[j]=bits;}
    }
    const lastBlock=Math.floor((len-1)/window)*window;
    for(let j=0;j<len;j++){
      const lo=j-LOCAL_RADIUS,hi=j+LOCAL_RADIUS;
      dst[start+j*stride]=lo<0?prefix[Math.min(len-1,hi)]:hi>=len?(lo>=lastBlock?suffix[lo]:suffix[lo]|prefix[len-1]):suffix[lo]|prefix[hi];
    }
  }
  for(let y=0;y<h;y++)line(seeds,horizontal,y*w,1,w);
  for(let x=0;x<w;x++)line(horizontal,out,x,w,h);
  return out;
}
interface PaletteCandidate extends V2Candidate {originalIndex:number;lab:Lab;chroma:number}
interface ColorModel {rgb:V2Rgb;lab:Lab;nearest:number;error:number;top:number[];errors:number[]}
interface Fit {primary:number;secondary:number;mix:number;error:number}
/** t is calculated in sRGB for an analysis preview, not ink reflectance. */
function project(p:V2Rgb,a:V2Rgb,b:V2Rgb):{t:number;rgb:V2Rgb}|undefined {
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],d=x*x+y*y+z*z;if(d<4)return;
  const t=clamp(((p[0]-a[0])*x+(p[1]-a[1])*y+(p[2]-a[2])*z)/d);
  const mix=Math.round(t*255)/255;
  return {t:mix,rgb:[Math.round(a[0]+x*mix),Math.round(a[1]+y*mix),Math.round(a[2]+z*mix)]};
}
function nearestModel(rgb:V2Rgb,lab:Lab,palette:readonly PaletteCandidate[]):ColorModel {
  // Four closest colors, rather than all pairs per pixel. Local geometry
  // further constrains pair hypotheses. The bounded cache is exact RGB.
  // Cache exact errors with each source-color model. The same distances
  // are subsequently used for labelled pixels and local endpoint sorting.
  const top:number[]=[],errors:number[]=[],chroma=Math.hypot(lab[1],lab[2]);
  for(let i=0;i<palette.length;i++){
    const error=labError(lab,palette[i].lab,chroma,palette[i].chroma);errors.push(error);
    if(top.length>=4&&error>=errors[top[3]])continue;
    let j=top.length;
    while(j>0&&error<errors[top[j-1]])j--;
    top.splice(j,0,i);
    if(top.length>4)top.pop();
  }
  return {rgb,lab,nearest:top[0],error:errors[top[0]],top,errors};
}
/** Source-local variation: do not infer a third flat region as a mixture
 * merely because its RGB lies on the display chord between existing inks.
 * A gradient/ringing candidate needs multiple neighboring color levels,
 * and an edge blend needs adjacent real endpoints. */
function context(rgba:Uint8Array|Uint8ClampedArray,p:number,w:number,h:number,rgb:V2Rgb,boundaryTransparent=false){
  const x=p%w,y=Math.floor(p/w),alpha=rgba[p*4+3];
  let outer=boundaryTransparent&&(x<2||y<2||x>=w-2||y>=h-2),transparent=outer,variable=0,levels=0,first=-1,second=-1,third=-1;
  let close=0,opaque=0,uniformNeighbour=true,firstNeighbour=-1;
  const r=rgb[0],g=rgb[1],b=rgb[2];
  // 3px radius is enough to confirm a variation without detecting a far
  // independent region as a gradient. Pixel-space tolerance is bounded.
  for(let yy=Math.max(0,y-2);yy<=Math.min(h-1,y+2);yy++)for(let xx=Math.max(0,x-2);xx<=Math.min(w-1,x+2);xx++){
    if(xx===x&&yy===y)continue;
    const j=(yy*w+xx)*4,a=rgba[j+3];
    if(a<24){transparent=true;outer=true;continue;}
    if(Math.abs(a-alpha)>40)transparent=true;
    if(a<128)continue;opaque++;
    const cr=rgba[j],cg=rgba[j+1],cb=rgba[j+2],d=(r-cr)**2+(g-cg)**2+(b-cb)**2;
    if(d<=6**2)close++;
    else if(d>=9**2){
      variable++;
      const k=(cr>>>3)*1024+(cg>>>3)*32+(cb>>>3);
      if(k!==first&&k!==second&&k!==third){if(first<0)first=k;else if(second<0)second=k;else if(third<0)third=k;levels=Math.min(3,levels+1);}
    }
    if(firstNeighbour<0)firstNeighbour=j;
    else if(uniformNeighbour&&(rgba[firstNeighbour]-cr)**2+(rgba[firstNeighbour+1]-cg)**2+(rgba[firstNeighbour+2]-cb)**2>12**2)uniformNeighbour=false;
  }
  return {transparent,outer,gradient:variable>=4&&levels>=2,flat:opaque>=4&&close>=Math.max(3,opaque*.8),isolated:opaque>=8&&close===0&&uniformNeighbour};
}

/** Unlike a histogram/chord, opposing endpoint evidence distinguishes a
 * narrow transition from a color that happens to lie between remote inks. */
function directionalSupport(rgba:Uint8Array|Uint8ClampedArray,seeds:Uint32Array,p:number,w:number,h:number,a:number,b:number,boundaryTransparent:boolean){
  const x=p%w,y=Math.floor(p/w),test=(xx:number,yy:number,id:number)=>{
    if(xx<0||xx>=w||yy<0||yy>=h)return id===-2&&boundaryTransparent;
    const q=yy*w+xx;
    return id===-2?rgba[q*4+3]<24:(seeds[q]&(1<<id))!==0;
  };
  for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
    let ap=false,an=false,bp=false,bn=false;
    for(let d=1;d<=LOCAL_RADIUS;d++){
      ap ||= test(x+dx*d,y+dy*d,a);an ||= test(x-dx*d,y-dy*d,a);
      bp ||= test(x+dx*d,y+dy*d,b);bn ||= test(x-dx*d,y-dy*d,b);
      if(ap&&bn||an&&bp)return true;
    }
  }
  return false;
}
const ycc=([r,g,b]:V2Rgb)=>[.299*r+.587*g+.114*b,-.168736*r-.331264*g+.5*b,.5*r-.418688*g-.081312*b] as const;
/** JPEG-like edge artifacts can separate luma and chroma. Permit a limited
 * chroma shift only where actual opposing endpoint colors were observed.
 * This is not a reconstruction of another ink: measured RGB error remains. */
function edgeColorCompatible(p:V2Rgb,a:V2Rgb,b:V2Rgb){
  const [l,u,v]=ycc(p),[la,ua,va]=ycc(a),[lb,ub,vb]=ycc(b);
  if(l<Math.min(la,lb)-12||l>Math.max(la,lb)+12)return false;
  const du=ub-ua,dv=vb-va,denom=du*du+dv*dv;
  const t=denom>0?clamp(((u-ua)*du+(v-va)*dv)/denom):0;
  const err=Math.hypot(u-ua-du*t,v-va-dv*t);
  // 11 Cb/Cr units permits mild bleed but not saturated foreign colors.
  return err<=11;
}

/** Independent high-chroma residual must not disappear as a small global
 * percentage, even at an alpha boundary. This is a conservative safety
 * check: a dark neutral color cast (weak chroma) is not evidence itself. */
function unsupportedChroma(rgb:V2Rgb,palette:readonly PaletteCandidate[]){
  const [,u,v]=ycc(rgb),mag=Math.hypot(u,v);
  // A mildly shifted chroma vector within a close real swatch's RGB halo
  // can be source compression. Require an actual large color separation
  // before treating even one unmodelled boundary pixel as foreign pigment.
  if(mag<18||palette.some(c=>dist2(rgb,c.rgb)<34**2))return false;
  return !palette.some(c=>{
    const [,a,b]=ycc(c.rgb),len=Math.hypot(a,b);if(len<8)return false;
    const projected=(u*a+v*b)/len,perp=Math.abs(u*b-v*a)/len;
    return projected>0&&mag<=len*1.25+9&&perp<=Math.max(9,mag*.35);
  });
}

/** A premultiplied-looking raster sample C*t with alpha A can be introduced
 * by opacity, antialiasing and partial premultiplication of the source ink.
 * t must be at least A (within quantization tolerance), not simply a darker
 * RGB on the same hue. This is a reconstruction model, not an instruction to
 * manufacture a black screen or derive production dot density. */
function raySample(rgb:V2Rgb,alpha:number,ink:V2Rgb){
  const norm=ink[0]*ink[0]+ink[1]*ink[1]+ink[2]*ink[2];if(norm<25**2)return;
  const t=(rgb[0]*ink[0]+rgb[1]*ink[1]+rgb[2]*ink[2])/norm;
  const tolerance=Math.min(19,10+2/Math.max(.05,alpha));
  if(t<Math.max(0,alpha-.10)||t>1.035)return;
  const projected:V2Rgb=[Math.round(ink[0]*clamp(t)),Math.round(ink[1]*clamp(t)),Math.round(ink[2]*clamp(t))];
  if(dist2(rgb,projected)>tolerance*tolerance)return;
  return {t,projected};
}
function significantlyDarkerOpaque(rgb:V2Rgb,palette:readonly PaletteCandidate[]){
  // In an opacity-textured design an actual fully opaque dark mark cannot
  // be excused as a partially premultiplied pixel (opaque A is ~1). Test
  // markedly darker on-axis residuals even inside the noisy texture.
  return palette.some(c=>{
    const norm=c.rgb.reduce((sum,n)=>sum+n*n,0);if(norm<25**2)return false;
    const t=c.rgb.reduce((sum,n,j)=>sum+n*rgb[j],0)/norm;
    return t<.7&&dist2(rgb,[c.rgb[0]*t,c.rgb[1]*t,c.rgb[2]*t])<=14**2;
  });
}
function densitySupport(rgba:Uint8Array|Uint8ClampedArray,p:number,w:number,h:number,ink:V2Rgb,t:number,alpha:number){
  const x=p%w,y=Math.floor(p/w),radius=3;let related=0,stronger=0,weaker=0,opposed=0,samples=0,a0=alpha,a1=alpha,t0=t,t1=t;
  for(let yy=Math.max(0,y-radius);yy<=Math.min(h-1,y+radius);yy++)for(let xx=Math.max(0,x-radius);xx<=Math.min(w-1,x+radius);xx++){
    if(xx===x&&yy===y)continue;
    const j=(yy*w+xx)*4,a=rgba[j+3]/255;if(a<.10)continue;
    const ray=raySample(sourceRgb(rgba,j),a,ink);if(!ray)continue;
    samples++;a0=Math.min(a0,a);a1=Math.max(a1,a);t0=Math.min(t0,ray.t);t1=Math.max(t1,ray.t);
    const da=a-alpha,dt=ray.t-t;
    if(Math.abs(da)<.055||Math.abs(dt)<.025)continue;
    if(da*dt>0){related++;if(da>0)stronger++;else weaker++;}else opposed++;
  }
  // Require a population, not one accidental neighbor; both opacity and
  // color vary in the same direction. Near-opaque correction may use lower
  // density samples, but only when the sample is close to the physical ink.
  return samples>=6&&related>=3&&related>opposed*1.5&&a1-a0>=.13&&t1-t0>=.075&&(stronger>=1||alpha>=.82&&t>=.82&&weaker>=3);
}

/** Reconstruct every visible pixel from evidence-grounded ink anchors. A weak
 * unprotected candidate does not become an ink solely because a bin exists;
 * any resulting nonlocal or coherent unexplained residual forces review.
 * Inputs, including alpha, are not modified; returned masks are temporary. */
export function verifyV2Palette(
  rgba:Uint8Array|Uint8ClampedArray,w:number,h:number,regions:V2Regions,fabricHex:string,technology:ScreenAnalysisOptions['technology']='plastisol'
):V2Reconstruction {
  const n=w*h;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>MAX_PIXELS||!Number.isSafeInteger(n)||rgba.length!==n*4||regions.labels.length!==n||!Array.isArray(regions.candidates)||regions.candidates.length>MAX_PALETTE||!/^#[0-9a-f]{6}$/i.test(fabricHex)||!['plastisol','water','discharge'].includes(technology))return failure('Некорректные данные для пробного восстановления.');
  if(!regions.candidates.every(c=>rgbOk(c.rgb)))return failure('Некорректные опорные оттенки.');
  // Independently supported flat regions, lines and tiny accents are never
  // dropped to fit an arbitrary press capacity. Weak candidates are tested
  // by reconstructing without them, not by their percentage of image area.
  const withLab=(c:V2Candidate,originalIndex:number):PaletteCandidate=>{
    const lab=screenRgbToLabD50(c.rgb);
    return {...c,originalIndex,lab,chroma:Math.hypot(lab[1],lab[2])};
  };
  let palette:PaletteCandidate[]=regions.candidates.flatMap((c,i)=>c.protected?[withLab(c,i)]:[]);
  const noProtected=!palette.length;
  if(noProtected){
    const strongest=regions.candidates.map((c,i)=>({...c,originalIndex:i})).sort((a,b)=>b.corePixels-a.corePixels||b.weight-a.weight)[0];
    if(!strongest)return failure('Нет устойчивых цветовых областей для пробного восстановления.');
    palette=[withLab(strongest,strongest.originalIndex)];
  }
  const background:V2Rgb=[parseInt(fabricHex.slice(1,3),16),parseInt(fabricHex.slice(3,5),16),parseInt(fabricHex.slice(5,7),16)];
  // Only dark plastisol has a virtual white underbase endpoint. Retain the
  // existing bright-substrate proof and the dark-plastisol edge proof.
  // Discharge and water have no implicit white form: their transparent
  // edge may blend with the known substrate, never a fictional white base.
  // Opaque flat white still needs an independent source anchor in all cases.
  const brightBackground=Math.min(...background)>=235;
  const mixBackground:V2Rgb=brightBackground||technology!=='plastisol'?background:[255,255,255];
  const mapping=new Int16Array(regions.candidates.length).fill(-1);
  palette.forEach((v,i)=>mapping[v.originalIndex]=i);
  const primary=new Int16Array(n).fill(-1),secondary=new Int16Array(n).fill(-1),mix=new Uint8Array(n),residual=new Uint8Array(n),seeds=new Uint32Array(n);
  const weights=new Float64Array(palette.length),errorHist=new Float64Array(201);
  const models=new Map<number,ColorModel>();
  const labCache=new Map<number,Lab>();
  // The main caches remain bounded. After saturation, a small exact-key
  // direct-mapped cache captures local color recurrence without growing
  // to the enormous number of distinct colors in photographic input.
  const overflowSize=8192,overflowMask=overflowSize-1;
  const overflowModelKeys=new Int32Array(overflowSize).fill(-1),overflowLabKeys=new Int32Array(overflowSize).fill(-1);
  const overflowModels:ColorModel[]=[],overflowLabs:Lab[]=[];
  const overflowIndex=(k:number)=>(Math.imul(k^(k>>>13),0x9e3779b1)>>>0)&overflowMask;
  let boundaryTransparent=false,visibleMass=0,partialMass=0,opaqueCompact=0,opaqueMass=0;
  for(let p=0;p<n;p++){
    const a=rgba[p*4+3]/255;visibleMass+=a;if(a>0&&a<.94)partialMass+=a;
    if(a<.10&&(p%w===0||p%w===w-1||p<w||p>=n-w))boundaryTransparent=true;
  }
  const labFor=(rgb:V2Rgb)=>{
    const k=keyOf(rgb[0],rgb[1],rgb[2]),cached=labCache.get(k);if(cached)return cached;
    if(labCache.size<MAX_COLORS){const v=screenRgbToLabD50(rgb);labCache.set(k,v);return v;}
    const idx=overflowIndex(k);if(overflowLabKeys[idx]===k)return overflowLabs[idx];
    const v=screenRgbToLabD50(rgb);overflowLabKeys[idx]=k;overflowLabs[idx]=v;return v;
  };
  const modelAt=(i:number)=>{
    const k=keyOf(rgba[i],rgba[i+1],rgba[i+2]),cached=models.get(k);if(cached)return cached;
    if(models.size<MAX_COLORS){const rgb=sourceRgb(rgba,i),v=nearestModel(rgb,labFor(rgb),palette);models.set(k,v);return v;}
    const idx=overflowIndex(k);if(overflowModelKeys[idx]===k)return overflowModels[idx];
    const rgb=sourceRgb(rgba,i),v=nearestModel(rgb,labFor(rgb),palette);overflowModelKeys[idx]=k;overflowModels[idx]=v;return v;
  };
  // Reliable seeds come from segmentation. A source pixel which is nearly
  // exactly the same color as a retained ink supplies additional endpoint
  // evidence, not a new ink. This restores thin line / tiny accent support
  // when a connected-component core was eroded by the extraction stage.
  for(let p=0;p<n;p++){
    const i=p*4;if(rgba[i+3]<128)continue;
    const id=regions.labels[p],mapped=id>=0&&id<mapping.length?mapping[id]:-1;
    const model=modelAt(i),a=rgba[i+3]/255;
    if(a>=.90){opaqueMass+=a;if(model.error<=7)opaqueCompact+=a;}
    if(mapped>=0&&model.errors[mapped]<=6){seeds[p]=1<<mapped;continue;}
    if(model.error<=2.25)seeds[p]=1<<model.nearest;
  }
  // Only enable density reconstruction for an actually opacity-textured
  // source with strong, compact opaque anchors. An ordinary opaque photo
  // with a transparent cutout perimeter is not evidence for this model.
  const densityEligible=partialMass>=visibleMass*.15&&opaqueMass>=visibleMass*.12&&opaqueCompact>=opaqueMass*.88;
  const nearby=v2LocalSeedMasks(seeds,w,h);
  let visible=0,modeled=0,tonal=0,density=0,residualWeight=0,edgeResidualWeight=0,maxError=0,unexplainedAccent=false;
  const fitPair=(model:ColorModel,a:number,b:number,alpha:number):Fit|undefined=>{
    const blend=project(model.rgb,palette[a].rgb,b>=0?palette[b].rgb:mixBackground);if(!blend||blend.t<=.025||blend.t>=.975)return;
    const error=labError(model.lab,labFor(blend.rgb))*alpha;
    return {primary:a,secondary:b,mix:Math.round(blend.t*255),error};
  };
  for(let p=0;p<n;p++){
    const i=p*4,alpha=rgba[i+3]/255;if(!alpha)continue;
    visible+=alpha;
    const model=modelAt(i),bits=nearby[p];
    const id=regions.labels[p],label=id>=0&&id<mapping.length?mapping[id]:-1;
    // Prefer a labelled independent swatch over a similar other region;
    // it must itself pass the error threshold. Two very close genuine colors
    // must not lose their masks through ordinary nearest-neighbour ties.
    let nearest=model.nearest,distance=model.error;
    if(label>=0){const e=model.errors[label];if(e<=6&&e<=distance+2){nearest=label;distance=e;}}
    let fit:Fit={primary:nearest,secondary:-1,mix:0,error:distance*alpha};
    const near=(a:number)=>(bits&(1<<a))!==0;
    let accepted=fit.error<=4.2||(near(nearest)&&fit.error<=6.5);
    let local:ReturnType<typeof context>|undefined;
    let edgeProof=0;
    if(!accepted||fit.error>3.5){
      local=context(rgba,p,w,h,model.rgb,boundaryTransparent);
      // A low-alpha edge is judged by the error actually visible on the
      // substrate; it can only relax color matching if a real ink is nearby.
      if(alpha<.35&&near(nearest)&&local.transparent&&fit.error<=8)accepted=true;
      // A solid independent regional seed cannot be reassigned to a pair.
      if(!accepted&&label<0&&(!local.flat||local.transparent)){
        const endpoints=model.top.filter(near);
        // Include locally evidenced darkest/lightest neutrals. A gray
        // anti-aliased edge often is closer in Lab to a dark green area than
        // its true black endpoint, so neither nearest-four nor arbitrary
        // source ordering may represent that pair.
        const localIds:number[]=[];
        let darkest=-1,lightest=-1;
        // Ascending bit indices preserve the original stable-sort tie order:
        // the first neutral wins darkest ties, the last wins lightest ties.
        for(let mask=bits>>>0;mask;mask=(mask&(mask-1))>>>0){
          const j=31-Math.clz32(mask&-mask);localIds.push(j);
          if(palette[j].chroma<12){
            if(darkest<0||palette[j].lab[0]<palette[darkest].lab[0])darkest=j;
            if(lightest<0||palette[j].lab[0]>=palette[lightest].lab[0])lightest=j;
          }
        }
        for(const j of [darkest,lightest])if(j>=0&&!endpoints.includes(j))endpoints.push(j);
        if(endpoints.length<8){
          const others=localIds.filter(j=>!endpoints.includes(j)).sort((a,b)=>model.errors[a]-model.errors[b]);
          for(const j of others){if(endpoints.length>=8)break;endpoints.push(j);}
        }
        let edgeFit:Fit|undefined;
        let outerFit:Fit|undefined;
        const consider=(a:number,b:number)=>{
          const proposal=fitPair(model,a,b,alpha);if(!proposal)return;
          if(proposal.error<fit.error)fit=proposal;
          // A proof of edge-only uncertainty uses positive, opposing local
          // endpoints and independent luma/chroma compatibility. It cannot
          // consume an arbitrary tiny saturated accent or flat island.
          if(proposal.error>6.5&&proposal.error<=18&&edgeColorCompatible(model.rgb,palette[a].rgb,b>=0?palette[b].rgb:mixBackground)){
            if(proposal.error<=14&&directionalSupport(rgba,seeds,p,w,h,a,b,boundaryTransparent)){
              if(!edgeFit||proposal.error<edgeFit.error)edgeFit=proposal;
            }else if(local!.outer&&local!.gradient&&b===-2){
              // A pre-rendered alpha cutout may contain opaque antialiasing
              // burned into its perimeter. The true outline pigment is not
              // guaranteed to form an exact endpoint on every normal ray.
              // Accept only as provisional EDGE evidence, to be checked as
              // a narrow heterogeneous component below.
              if(!outerFit||proposal.error<outerFit.error)outerFit=proposal;
            }
          }
        };
        if(local.gradient||local.transparent){
          for(let a=0;a<endpoints.length;a++)for(let b=a+1;b<endpoints.length;b++)consider(endpoints[a],endpoints[b]);
        }
        // The substrate/technology-appropriate virtual endpoint requires
        // a real alpha boundary or bright-substrate coherent tonal ramp.
        // On dark fabric neither endpoint can explain arbitrary flat white.
        if(local.transparent||brightBackground&&local.gradient&&near(nearest))for(const j of endpoints)consider(j,-2);
        if(fit.secondary!==-1&&fit.error<=6.5)accepted=true;
        if(!accepted&&edgeFit){
          // Mild color-cast error at a confirmed edge is safe to model as a
          // display approximation, but still contributes to the p95 error.
          if(edgeFit.error<=9){fit=edgeFit;accepted=true;}
          else edgeProof=1;
        }
        if(!accepted&&!edgeProof&&outerFit)edgeProof=2;
      }
    }
    if(!accepted&&densityEligible&&label<0&&alpha>=.08&&alpha<.985){
      let bestDensity:Fit|undefined;
      for(let j=0;j<palette.length;j++){
        const ray=raySample(model.rgb,alpha,palette[j].rgb);if(!ray||ray.t>=.975||ray.t<.05)continue;
        // At very high alpha only a mild shade is plausible; otherwise this
        // is an independent opaque/dark pigment, not alpha corruption.
        if(alpha>=.94&&ray.t<.88)continue;
        const error=labError(model.lab,labFor(ray.projected))*alpha;
        if(error>6.5||error>=fit.error||bestDensity&&error>=bestDensity.error)continue;
        if(!densitySupport(rgba,p,w,h,palette[j].rgb,ray.t,alpha))continue;
        bestDensity={primary:j,secondary:-3,mix:Math.round((1-clamp(ray.t))*255),error};
      }
      if(bestDensity){fit=bestDensity;accepted=true;edgeProof=0;}
    }
    // The error is a preview approximation, not a claim about actual press
    // output. Even a failed pixel contributes to the measured error tail.
    maxError=Math.max(maxError,fit.error);
    errorHist[Math.min(200,Math.ceil(fit.error*2))]+=alpha;
    if(accepted){
      modeled+=alpha;primary[p]=fit.primary;secondary[p]=fit.secondary;mix[p]=fit.mix;
      if(fit.secondary!==-1)tonal+=alpha;
      if(fit.secondary===-3)density+=alpha;
      if(fit.secondary>=0){const q=fit.mix/255;weights[fit.primary]+=alpha*(1-q);weights[fit.secondary]+=alpha*q;}
      else weights[fit.primary]+=alpha;
    }else{
      residual[p]=edgeProof===1?2:edgeProof===2?3:1;residualWeight+=alpha;if(edgeProof===1)edgeResidualWeight+=alpha;
      // A single highly contrasting opaque color inside a uniform area is
      // not dismissed because a global error percentile looks good.
      local??=context(rgba,p,w,h,model.rgb,boundaryTransparent);
      if(alpha>=.94&&fit.error>10&&(local.isolated||!edgeProof&&(unsupportedChroma(model.rgb,palette)||densityEligible&&alpha>=.98&&significantlyDarkerOpaque(model.rgb,palette))))unexplainedAccent=true;
    }
  }
  if(!visible)return failure('Нет видимых пикселей.');
  let mass=0,p95Error=100;
  for(let k=0;k<errorHist.length;k++){mass+=errorHist[k];if(mass>=visible*.95){p95Error=k/2;break;}}
  // Connected residuals matter: e.g. a tiny actual tongue with 0.1% area
  // may have a bad reconstruction despite 99.9% image coverage. Linear BFS,
  // do not run a separate connected-component scan for each candidate.
  const queue=new Int32Array(n),visited=new Uint8Array(n);let residualLargest=0,residualLargestAny=0,residualComponents=0;
  // Keep the raw largest component available for diagnostics. A confirmed
  // narrow edge fringe must not join distant incoherent residuals into one
  // spurious large area; separately measure connected NON-edge residuals.
  const scan=(edgeInclusive:boolean)=>{
    visited.fill(0);let largest=0,components=0;
    const unmatched=(p:number)=>residual[p]===1||(edgeInclusive&&residual[p]>=2);
    for(let p=0;p<n;p++)if(unmatched(p)&&!visited[p]){
      components++;let head=0,tail=0;queue[tail++]=p;visited[p]=1;
      const visit=(j:number)=>{if(!visited[j]&&unmatched(j)){visited[j]=1;queue[tail++]=j;}};
      while(head<tail){const k=queue[head++],x=k%w;if(x>0)visit(k-1);if(x+1<w)visit(k+1);if(k>=w)visit(k-w);if(k+w<n)visit(k+w);}
      largest=Math.max(largest,tail);
      if(edgeInclusive){
        // A coherent flat strip must never disappear simply because it is
        // thin. Confirm provisional perimeter evidence only when the raw
        // residual component is genuinely heterogeneous and predominantly
        // at actual background boundaries. No arbitrary area cutoff.
        const colors=new Map<number,number>();let outer=0,provisional=0,dominant=0;
        for(let z=0;z<tail;z++){
          const q=queue[z],i=q*4,x=q%w,y=Math.floor(q/w);
          if(residual[q]===3)provisional++;
          const color=(rgba[i]>>>4)*256+(rgba[i+1]>>>4)*16+(rgba[i+2]>>>4);
          const count=(colors.get(color)??0)+1;colors.set(color,count);dominant=Math.max(dominant,count);
          // Only count short distance to actual alpha transparency or a
          // cutout touching an image edge; never a remote nearest color.
          let bounded=boundaryTransparent&&(x<3||y<3||x>=w-3||y>=h-3);
          for(let yy=Math.max(0,y-3);yy<=Math.min(h-1,y+3)&&!bounded;yy++)for(let xx=Math.max(0,x-3);xx<=Math.min(w-1,x+3);xx++)if(rgba[(yy*w+xx)*4+3]<24){bounded=true;break;}
          if(bounded)outer++;
        }
        if(provisional){
          const verified=outer>=tail*.85&&colors.size>=4&&dominant<=tail*.6;
          for(let z=0;z<tail;z++){const q=queue[z];if(residual[q]===3){residual[q]=verified?2:1;if(verified)edgeResidualWeight+=rgba[q*4+3]/255;}}
        }
      }
    }
    return {largest,components};
  };
  const all=scan(true);residualLargestAny=all.largest;residualComponents=all.components;
  residualLargest=scan(false).largest;
  const modeledCoverage=100*modeled/visible,tonalCoverage=100*tonal/visible,densityCoverage=100*density/visible;
  const localLimit=Math.max(5,Math.min(64,Math.ceil(visible*.0005)));
  // Require high whole-image fidelity AND a bounded largest unresolved
  // component. The component criterion is independent of palette count.
  const accepted=!regions.overflow&&!noProtected&&modeledCoverage>=98.5&&p95Error<=6&&residualLargest<=localLimit&&!unexplainedAccent;
  const reason=regions.overflow?'Превышен безопасный предел независимых цветовых областей.':noProtected?'Недостаточно независимых цветовых областей.':unexplainedAccent?'Обнаружен не объяснённый самостоятельный мелкий цвет.':residualLargest>localLimit?'Сохранилась цельная область, не восстановленная найденными красками.':modeledCoverage<98.5||p95Error>6?'Пробное восстановление недостаточно близко к исходнику.':'Пробное восстановление объясняет цветовые области и переходы; итог проверит технолог.';
  return {palette:palette.map((v,i)=>({rgb:v.rgb,weight:weights[i],protected:v.protected})),modeledCoverage:round(modeledCoverage),p95Error,maxError:round(maxError),residualWeight:round(residualWeight),residualLargest,residualLargestAny,edgeResidualWeight:round(edgeResidualWeight),residualComponents,unexplainedAccent,tonalCoverage:round(tonalCoverage),densityCoverage:round(densityCoverage),accepted,reason,masks:{primary,secondary,mix,background:mixBackground}};
}
