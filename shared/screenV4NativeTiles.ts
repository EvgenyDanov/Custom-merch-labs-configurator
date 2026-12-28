import {proposeV4AlphaFamily} from './screenV4AlphaFamily';
import {validateV4Spatial,type V4SpatialValidation} from './screenV4SpatialValidation';
import type {V2Rgb} from './screenV2Regions';
type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4NativeTilesOptions {coreSide?:number;halo?:number;maxTiles?:number;maxPixels?:number;maxWork?:number}
type Box={x:number;y:number;width:number;height:number};
export interface V4NativeTileEvidence {
  core:Box;expanded:Box;kind:'empty'|'straight'|'alpha-family'|'unresolved';palette:V2Rgb[];
  reason?:string;work:number;overlapPixels:number;haloIdentityPixels:number;centralVisiblePixels:number;
  validation?:{accepted:boolean;coverage:number;p95:number;mean:number;reasonCodes:string[]};
}
export interface V4NativeTilesProposal {
  palette:V2Rgb[];predicted:Uint8ClampedArray;assignments:Int16Array;
  /** Central pixel alpha mass, each exact native source pixel counted once. */
  coverage:number[];tiles:V4NativeTileEvidence[];overlapPixels:number;haloIdentityPixels:number;straightPixels:number;densityPixels:number;
  physicalInkCountCertified:false;applicability:'not-assessed';nativeResampling:false;
}
export interface V4NativeTilesDiagnostic {
  complete:boolean;reason:'accepted'|'invalid-input'|'resource-limit'|'work-limit'|'empty-source'|'tile-unresolved'|'overlap-conflict';
  proposal?:V4NativeTilesProposal;work:number;tiles:V4NativeTileEvidence[];
  conflict?:{x:number;y:number;reason:'pigment'|'rgba'|'alpha';first?:V2Rgb;second?:V2Rgb};
}
const MAX_PIXELS=8_388_608,MAX_SIDE=8192,MAX_TILES=32,MAX_WORK=512_000_000,DEFAULTS={coreSide:512,halo:64,maxTiles:MAX_TILES,maxPixels:MAX_PIXELS,maxWork:256_000_000};
const MAX_LOCAL_PALETTE=16;
const key=(d:Pixels,p:number)=>d[p*4]*65536+d[p*4+1]*256+d[p*4+2];
const rgb=(k:number):V2Rgb=>[k>>16,(k>>8)&255,k&255];
const norm=(c:V2Rgb)=>c[0]**2+c[1]**2+c[2]**2;
function optionsOf(o:V4NativeTilesOptions){
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!Object.hasOwn(DEFAULTS,k)))return;
 const v={...DEFAULTS,...o};for(const [x,min,max] of [[v.coreSide,128,768],[v.halo,32,112],[v.maxTiles,1,MAX_TILES],[v.maxPixels,1,MAX_PIXELS],[v.maxWork,1,MAX_WORK]])if(!Number.isSafeInteger(x)||x<min||x>max)return;
 return v;
}
interface ExactStats {n:number;opaque:number;mass:number;minAlpha:number;maxAlpha:number;stable:boolean}
/** A straight native tile is not a histogram quantizer. Every distinct
 * raw RGB appears verbatim and is retained; partial-only modes need
 * independent stable geometry. A possible radial shade of an actually
 * measured opaque color is deferred to the strict density solver. */
function exactStraight(data:Pixels,w:number,h:number):{palette:V2Rgb[];assignments:Int16Array}|undefined{
 const n=w*h,stats=new Map<number,ExactStats>();
 for(let p=0;p<n;p++){
  const a=data[4*p+3]/255;if(!a)continue;const k=key(data,p);
  let s=stats.get(k);if(!s){if(stats.size>=MAX_LOCAL_PALETTE)return;s={n:0,opaque:0,mass:0,minAlpha:1,maxAlpha:0,stable:false};stats.set(k,s);}
  s.n++;s.mass+=a;s.minAlpha=Math.min(s.minAlpha,a);s.maxAlpha=Math.max(s.maxAlpha,a);if(a===1)s.opaque++;
 }
 const opaque=Array.from(stats).filter(([,s])=>s.opaque>0).map(([k])=>rgb(k));
 for(const [k,s] of stats){
  if(s.opaque)continue;
  const c=rgb(k);
  // A raw partial shade lying on an observed opaque ray must not be
  // automatically reported as a separate flat pigment when density is
  // unresolved. Keep the whole tile unresolved on failure of that proof.
  for(const a of opaque){const den=norm(a);if(den<55**2)continue;const t=(c[0]*a[0]+c[1]*a[1]+c[2]*a[2])/den,e=(c[0]-t*a[0])**2+(c[1]-t*a[1])**2+(c[2]-t*a[2])**2;
   if(t>=Math.max(.05,s.minAlpha-.075)&&t<.975&&e<=9)return;
  }
  // With no opaque anchor a sequence of progressively dimmer, less
  // opaque raw colors is still density ambiguity, not independent
  // straight endpoints. Do not assign multiple plates from that sample.
  for(const [k2,s2] of stats)if(k2!==k&&!s2.opaque&&s.maxAlpha<s2.maxAlpha-.05&&s.minAlpha<s2.minAlpha){
   const a=rgb(k2),den=norm(a);if(den<55**2)continue;
   const t=(c[0]*a[0]+c[1]*a[1]+c[2]*a[2])/den,e=(c[0]-t*a[0])**2+(c[1]-t*a[1])**2+(c[2]-t*a[2])**2;
   if(t>=.05&&t<.975&&e<=9)return;
  }
  if(s.mass<.5||s.n<5)return;
 }
 // Stable raw straight RGB may be at varying alpha, e.g. antialiased
 // transparent typography; require a 3×3 core OR complete 5-pixel line.
 for(let p=0;p<n;p++){
  if(!data[4*p+3])continue;const k=key(data,p),s=stats.get(k)!;if(s.opaque||s.stable)continue;
  const x=p%w,y=Math.floor(p/w),same=(xx:number,yy:number)=>xx>=0&&xx<w&&yy>=0&&yy<h&&data[4*(yy*w+xx)+3]>0&&key(data,yy*w+xx)===k;
  let core=true;for(let dy=-1;dy<=1&&core;dy++)for(let dx=-1;dx<=1;dx++)if(!same(x+dx,y+dy)){core=false;break;}
  const line=(dx:number,dy:number)=>same(x-dx,y-dy)&&same(x-2*dx,y-2*dy)&&same(x+dx,y+dy)&&same(x+2*dx,y+2*dy);
  if(core||line(1,0)||line(0,1)||line(1,1)||line(1,-1))s.stable=true;
 }
 if([...stats.values()].some(s=>!s.opaque&&!s.stable))return;
 const keys=Array.from(stats.keys()),palette=keys.map(rgb),lookup=new Map(keys.map((k,i)=>[k,i])),assignments=new Int16Array(n).fill(-1);
 for(let p=0;p<n;p++)if(data[4*p+3])assignments[p]=lookup.get(key(data,p))!;
 return {palette,assignments};
}
const summary=(v:V4SpatialValidation)=>({accepted:v.accepted,coverage:v.coverage,p95:v.p95,mean:v.mean,reasonCodes:v.reasonCodes});
/** Exact overlapping proof at source resolution. No proxy resampling,
 * alpha division, global palette cap tied to equipment, or production
 * claim. Tiles are sequential; any unresolved visible halo rejects the
 * entire native alternative. All duplicate halo samples agree exactly on
 * source alpha and observed pigment identity; reconstructed RGBA agrees
 * byte-exactly on overlapping certified interiors, outside context guards. */
export function proposeV4NativeTiles(data:Pixels,w:number,h:number,options:V4NativeTilesOptions={}):V4NativeTilesDiagnostic{
 const o=optionsOf(options),tiles:V4NativeTileEvidence[]=[];let work=0;
 const finish=(reason:V4NativeTilesDiagnostic['reason'],proposal?:V4NativeTilesProposal,conflict?:V4NativeTilesDiagnostic['conflict']):V4NativeTilesDiagnostic=>({complete:reason!=='work-limit'&&reason!=='resource-limit'&&reason!=='invalid-input',reason,proposal,work,tiles,...(conflict?{conflict}:{})});
 if(!o||!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||data.length!==w*h*4)return finish('invalid-input');
 if(w>MAX_SIDE||h>MAX_SIDE||w*h>o.maxPixels||Math.ceil(w/o.coreSide)*Math.ceil(h/o.coreSide)>o.maxTiles)return finish('resource-limit');
 const pay=(n:number)=>{if(work+n>o.maxWork)return false;work+=n;return true;};
 const n=w*h;
 if(!pay(n))return finish('work-limit');
 const predicted=new Uint8ClampedArray(data),assignments=new Int16Array(n).fill(-2),interiorSeen=new Uint8Array(n),palette:V2Rgb[]=[],lookup=new Map<number,number>(),weights:number[]=[];
 let total=0,overlapPixels=0,haloIdentityPixels=0,straightPixels=0,densityPixels=0;
 for(let cy=0;cy<h;cy+=o.coreSide)for(let cx=0;cx<w;cx+=o.coreSide){
  const core:Box={x:cx,y:cy,width:Math.min(o.coreSide,w-cx),height:Math.min(o.coreSide,h-cy)};
  const x0=Math.max(0,cx-o.halo),y0=Math.max(0,cy-o.halo),x1=Math.min(w,cx+core.width+o.halo),y1=Math.min(h,cy+core.height+o.halo);
  const expanded:Box={x:x0,y:y0,width:x1-x0,height:y1-y0},tw=expanded.width,th=expanded.height,tn=tw*th;
  if(tn>1_048_576||Math.max(tw,th)>2048)return finish('resource-limit');
  // Copy + exact checks + central bookkeeping; pay before allocating.
  if(!pay(tn*6))return finish('work-limit');
  const native=new Uint8ClampedArray(tn*4);let visible=0;
  for(let y=0;y<th;y++){const p=((y+y0)*w+x0)*4;native.set(data.subarray(p,p+tw*4),4*y*tw);}
  for(let p=0;p<tn;p++)if(native[4*p+3])visible++;
  const record:V4NativeTileEvidence={core,expanded,kind:'empty',palette:[],work:tn*6,overlapPixels:0,haloIdentityPixels:0,centralVisiblePixels:0};tiles.push(record);
  let localPalette:V2Rgb[]=[],localAssignments:Int16Array=new Int16Array(tn).fill(-1),localPred:Pixels=native,localDensity:Uint8Array|undefined;
  if(visible){
   // A straightforward exact raw palette may be resolved without even
   // invoking the alpha regression. The conservative straight path
   // excludes candidate radial shades, which require independent proof.
   if(!pay(5*tn))return finish('work-limit');record.work+=5*tn;
   const exact=exactStraight(native,tw,th);
   if(exact){
    const v=validateV4Spatial(native,native,tw,th);record.validation=summary(v);
    if(!v.accepted){record.kind='unresolved';record.reason='straight-spatial-validation';return finish('tile-unresolved');}
    record.kind='straight';localPalette=exact.palette;localAssignments=exact.assignments;
   }else{
    const remaining=Math.min(64_000_000,o.maxWork-work);if(remaining<1)return finish('work-limit');
    const f=proposeV4AlphaFamily(native,tw,th,{maxWork:remaining});work+=f.work;record.work+=f.work;
    if(!f.proposal||!f.complete||!f.proposal.validation.accepted){
      record.kind='unresolved';record.reason=f.reason;return finish(f.reason==='work-limit'?'work-limit':'tile-unresolved');
    }
    const p=f.proposal;record.kind='alpha-family';record.validation=summary(p.validation);localPalette=p.palette;localAssignments=p.assignments;localPred=p.predicted;localDensity=p.density;
   }
  }
  record.palette=localPalette;
  const globalIndices=localPalette.map(c=>{const k=(c[0]<<16)|(c[1]<<8)|c[2];let i=lookup.get(k);if(i===undefined){i=palette.length;lookup.set(k,i);palette.push(c);weights.push(0);}return i;});
  for(let y=0;y<th;y++)for(let x=0;x<tw;x++){
   const p=y*tw+x,g=(y+y0)*w+x+x0,srcAlpha=native[4*p+3],j=localAssignments[p],global=j>=0?globalIndices[j]:-1;
   if(localPred[4*p+3]!==srcAlpha||srcAlpha!==data[4*g+3]||srcAlpha>0&&(global===undefined||global<0)||!srcAlpha&&global!==-1){
    return finish('overlap-conflict',undefined,{x:x+x0,y:y+y0,reason:'alpha'});
   }
   // Full halos are independently proved, but the outer context guard
   // is not a reconstruction owner. Regression neighborhoods truncate
   // at that artificial boundary. Every duplicate still has byte-exact
   // native alpha and exact pigment identity; overlapping inner owners
   // must additionally give exactly the same reconstructed RGBA.
   const sx=x+x0,sy=y+y0,guard=o.halo-16;
   const inner=(x0===0||x>=guard)&&(y0===0||y>=guard)&&(x1===w||x<tw-guard)&&(y1===h||y<th-guard);
   if(assignments[g]!==-2){
    haloIdentityPixels++;record.haloIdentityPixels++;
    if(assignments[g]!==global)return finish('overlap-conflict',undefined,{x:sx,y:sy,reason:'pigment',first:palette[assignments[g]],second:palette[global]});
   }else assignments[g]=global;
   if(inner){
    if(interiorSeen[g]){
      overlapPixels++;record.overlapPixels++;
      for(let k=0;k<4;k++)if(predicted[4*g+k]!==localPred[4*p+k])return finish('overlap-conflict',undefined,{x:sx,y:sy,reason:'rgba',first:global>=0?palette[global]:undefined,second:global>=0?palette[global]:undefined});
    }else{
      interiorSeen[g]=1;predicted.set(localPred.subarray(4*p,4*p+4),4*g);
    }
   }
   // The nonoverlapping cores partition the complete source. All halos
   // validate, but never contribute again to global ink percentages.
   if(srcAlpha&&sx>=core.x&&sx<core.x+core.width&&sy>=core.y&&sy<core.y+core.height){
    record.centralVisiblePixels++;const a=srcAlpha/255;total+=a;weights[global]+=a;
    if(localDensity?.[p])densityPixels++;else straightPixels++;
   }
  }
 }
 if(!total)return finish('empty-source');
 if(weights.some(x=>x<=0)||assignments.some(x=>x===-2)||interiorSeen.some(x=>!x))return finish('tile-unresolved');
 return finish('accepted',{palette,predicted,assignments,coverage:weights.map(x=>100*x/total),tiles,overlapPixels,haloIdentityPixels,straightPixels,densityPixels,physicalInkCountCertified:false,applicability:'not-assessed',nativeResampling:false});
}
