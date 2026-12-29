/** Independent illustrative neutral-tone densities derived from public example
 * separations. They are NOT calibrated pigments, Pantone matches, production
 * plates, white artwork detection, or a certified physical ink count.
 *
 * Source encoded luminance is normalized 0..1. Unlike exclusive area mixing,
 * each role has an independent response, so overlap is intentional. The role
 * array follows the reference-channel order, NOT a proved press sequence.
 */
export type ScreenTonalCurveRole='white-base'|'light-midtone'|'dark-gray'|'black';
export type ScreenTonalRoleRecipe='light-neutral'|'dark-neutral';
export interface ScreenTonalCurveLevels {
  /** Input black/white points, normalized, in ascending order. */
  blackPoint?:number;whitePoint?:number;
  /** Input gamma exponent (>0), output density strength (0..1). */
  gamma?:number;strength?:number;
}
export interface ScreenTonalRoleControls {
  recipe:ScreenTonalRoleRecipe;
  levels?:Partial<Record<ScreenTonalCurveRole,ScreenTonalCurveLevels>>;
  /** Additional dark-recipe K attenuation, empirical not ink calibration. */
  darkBlackAttenuation?:{strength:number;length:number};
}
export interface ScreenTonalRoleGate {
  status:'not-applicable'|'ambiguous'|'quality-preferred';
  phenotype:'flat-or-alpha'|'broad-neutral-tone'|'unsupported';
  evidence:{neutralCoverage:number;opaqueCoverage:number;toneBands:number;graySpan:number;textureCoverage:number;texturedTiles:number;significantTiles:number;coarseStructureCoverage:number;coarseToFineVariation:number;rawPigmentBands:number};
  physicalInkCountCertified:false;
}
export interface ScreenTonalRoleOptions {
  controls:ScreenTonalRoleControls;
  /** From existing strict neutral-tone quality analysis, not a user-selected checkbox. */
  quality:ScreenTonalRoleGate;
  /** Explicit known substrate reference, not inferred from image background. */
  fabricHex:string;
  /** Optional independently verified source foreground coverage (0..255).
   * Never infer knockout from black pixels, source border, or area weights. */
  verifiedForeground?:Uint8Array|Uint8ClampedArray;
  /** Diagnostic buffers are optional to bound allocation. */
  includeMasks?:boolean;
}
export interface ScreenTonalRoleSummary {
  role:ScreenTonalCurveRole;
  /** Density mass divided by source support area. Not an ink consumption/price. */
  illustrativeMeanDensity:number;
  /** Effective role coverage >10% among source support. */
  illustrativeSupportOver10:number;
  /** Diagnostic 8-bit density; never a production plate. */
  diagnosticMask?:Uint8Array;
}
export type ScreenTonalRoleDiagnostic =
  | {status:'not-applicable';reason:string;physicalInkCountCertified:false}
  | {status:'diagnostic';recipe:ScreenTonalRoleRecipe;roles:ScreenTonalRoleSummary[];
      sourceSupportPixels:number;illustrativeOverlapOver10:number;
      physicalInkCountCertified:false;productionPlateCertified:false;
      foregroundMode:'source-alpha'|'source-alpha-and-verified-foreground';
      roleOrderIsPressOrder:false};
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const logistic=(x:number)=>1/(1+Math.exp(-x));
const KNOWN_ROLES:readonly ScreenTonalCurveRole[]=['white-base','light-midtone','dark-gray','black'];
const NMAX=1_048_576;
const K={peak:.5209,width:.0990,ex:.6379};
const M={amp:.6947,peak:.7092,left:1.9868,right:1.0081,fall:1.0072};
const G={amp:.9798,peak:.3545,left:.2083,right:.2537,ex:2.7967};
const W={offset:.05,gamma:1.8011,strength:.9989};
const DEFAULT_DARK_K={strength:.5526,length:.4772};
function validControls(o:ScreenTonalRoleControls):boolean {
  if(!o||!['light-neutral','dark-neutral'].includes(o.recipe))return false;
  if(o.levels)for(const [role,p] of Object.entries(o.levels)){
    if(!KNOWN_ROLES.includes(role as ScreenTonalCurveRole)||!p||typeof p!=='object')return false;
    const b=p.blackPoint??0,w=p.whitePoint??1,g=p.gamma??1,s=p.strength??1;
    if(![b,w,g,s].every(Number.isFinite)||b<-.3||b>.5||w<.5||w>1.5||w-b<.1||g<.3||g>4||s<0||s>1)return false;
  }
  if(o.darkBlackAttenuation){
    const {strength,length}=o.darkBlackAttenuation;
    if(![strength,length].every(Number.isFinite)||strength<0||strength>.95||length<.03||length>1)return false;
  }
  return true;
}
function rawCurve(role:ScreenTonalCurveRole,t:number,o:ScreenTonalRoleControls):number {
  if(role==='white-base'){
    // Remove fitted ~0.004 tiny endpoint offset to enforce 0 at exact black.
    // This is a conservative visualization convention, not a measured W0.
    const bottom=(W.offset/(1+W.offset))**W.gamma;
    return W.strength*(((t+W.offset)/(1+W.offset))**W.gamma-bottom)/(1-bottom);
  }
  if(role==='light-midtone'){
    return M.amp*(t<=M.peak?1-(1-clamp(t/M.peak))**M.left:
      (1-clamp((t-M.peak)/(1-M.peak))**M.right)**M.fall);
  }
  if(role==='dark-gray'){
    const z=Math.abs(t-G.peak)/(t<=G.peak?G.left:G.right);
    return G.amp*Math.exp(-(z**G.ex));
  }
  const at=(x:number)=>logistic((K.peak-x**K.ex)/K.width);
  const k0=at(0),k1=at(1);
  let dark=(at(t)-k1)/(k0-k1);
  if(o.recipe==='dark-neutral'){
    const k=o.darkBlackAttenuation??DEFAULT_DARK_K;
    dark*=1-k.strength*(1-Math.exp(-t/k.length));
  }
  return clamp(dark);
}
/** Evaluate normalized source tone, independent of alpha/support or fabric.
 * Public for pure numerical diagnostics/tests, not an automatic release path. */
export function screenTonalRoleDensity(role:ScreenTonalCurveRole,encodedTone:number,controls:ScreenTonalRoleControls):number {
  if(!KNOWN_ROLES.includes(role)||!Number.isFinite(encodedTone)||!validControls(controls)||
     role==='white-base'&&controls.recipe==='light-neutral')return 0;
  const l=controls.levels?.[role];
  const t=clamp((encodedTone-(l?.blackPoint??0))/((l?.whitePoint??1)-(l?.blackPoint??0)))**(l?.gamma??1);
  return clamp(rawCurve(role,t,controls)*(l?.strength??1));
}
function gateOk(x:ScreenTonalRoleGate):boolean {
  if(!x||x.physicalInkCountCertified!==false||x.status!=='quality-preferred'||x.phenotype!=='broad-neutral-tone'||!x.evidence)return false;
  const e=x.evidence;
  return Object.values(e).every(Number.isFinite)&&e.neutralCoverage>=.995&&e.opaqueCoverage>=.90&&e.rawPigmentBands>=9&&e.toneBands>=10&&e.graySpan>=90&&e.textureCoverage>=.12&&e.coarseStructureCoverage>=.10&&e.coarseToFineVariation>=.45&&e.texturedTiles>=4&&e.texturedTiles>=e.significantTiles*.35;
}
const reject=(reason:string):ScreenTonalRoleDiagnostic=>({status:'not-applicable',reason,physicalInkCountCertified:false});
/** Build independent per-role diagnostic gray density fields, no actual
 * color replacement or pricing. Alpha × explicitly verified foreground
 * is the only support mask; opaque background is not implicitly removed.
 */
export function buildScreenTonalRoleDiagnostic(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenTonalRoleOptions):ScreenTonalRoleDiagnostic {
  if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!Number.isInteger(w)||!Number.isInteger(h)||Math.max(w,h)<128||Math.min(w,h)<64||w*h>NMAX||data.length!==w*h*4)return reject('invalid-image');
  if(!o||!validControls(o.controls)||!gateOk(o.quality))return reject('strict-neutral-quality-gate');
  if(!/^#[0-9a-f]{6}$/i.test(o.fabricHex))return reject('unknown-substrate');
  const f=[1,3,5].map(i=>parseInt(o.fabricHex.slice(i,i+2),16));
  if(Math.max(...f)-Math.min(...f)>8)return reject('non-neutral-substrate');
  const fabricTone=(.2126*f[0]+.7152*f[1]+.0722*f[2])/255;
  if(o.controls.recipe==='light-neutral'?fabricTone<.94:fabricTone>.12)return reject('unsupported-substrate-range');
  const fg=o.verifiedForeground;
  if(fg&&(!(fg instanceof Uint8Array||fg instanceof Uint8ClampedArray)||fg.length!==w*h))return reject('invalid-verified-foreground');
  const roleKeys=KNOWN_ROLES.filter(k=>o.controls.recipe==='dark-neutral'||k!=='white-base');
  const curves=roleKeys.map(k=>Float32Array.from({length:256},(_,i)=>screenTonalRoleDensity(k,i/255,o.controls)));
  const masks=o.includeMasks?roleKeys.map(()=>new Uint8Array(w*h)):undefined;
  const sum=roleKeys.map(()=>0),area=roleKeys.map(()=>0);
  let support=0,overlap=0,neutral=0,opaque=0,visible=0;
  const opaqueTones=new Uint32Array(256);let opaqueSamples=0;
  for(let p=0;p<w*h;p++){
    const i=p*4,a=data[i+3]/255;
    if(a<.03)continue;
    const r=data[i],g=data[i+1],b=data[i+2];
    visible+=a;if(Math.max(r,g,b)-Math.min(r,g,b)<=8)neutral+=a;
    else continue;
    const tone=Math.round(.2126*r+.7152*g+.0722*b);
    if(a>=.94){opaque+=a;opaqueTones[tone]++;opaqueSamples++;}
    const weight=a*(fg?fg[p]/255:1);
    if(!weight)continue;
    support+=weight;
    let used=0;
    for(let k=0;k<roleKeys.length;k++){
      const d=weight*curves[k][tone];
      sum[k]+=d;
      if(d>.10){area[k]+=weight;used++;}
      if(masks)masks[k][p]=Math.round(255*d);
    }
    if(used>1)overlap+=weight;
  }
  // Defense-in-depth: caller must not carry quality evidence across different
  // image data; in addition to the upstream gate recheck basic properties.
  const q=(p:number)=>{let sum=0;for(let i=0;i<256;i++){sum+=opaqueTones[i];if(sum>=p*opaqueSamples)return i;}return 255;};
  const bands=new Uint32Array(16);for(let i=0;i<256;i++)bands[i>>4]+=opaqueTones[i];
  if(visible<1024||neutral/visible<.995||opaque/visible<.90||support<1024||q(.95)-q(.05)<90||bands.filter(n=>n>=Math.max(3,opaqueSamples*.004)).length<10)return reject('source-evidence-mismatch');
  return {status:'diagnostic',recipe:o.controls.recipe,roles:roleKeys.map((role,k)=>({role,illustrativeMeanDensity:sum[k]/support,illustrativeSupportOver10:area[k]/support,...(masks?{diagnosticMask:masks[k]}:{})})),
    sourceSupportPixels:support,illustrativeOverlapOver10:overlap/support,physicalInkCountCertified:false,productionPlateCertified:false,roleOrderIsPressOrder:false,foregroundMode:fg?'source-alpha-and-verified-foreground':'source-alpha'};
}
