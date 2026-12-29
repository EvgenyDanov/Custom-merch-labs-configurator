/** Offline-only measured state model (Neugebauer/Yule–Nielsen).
 * No production import, price, ink selection, or physical calibration claim.
 * Each state is explicitly measured on the SAME substrate/process/order.
 * Spectral YNSN requires actual spectral reflectances; measured XYZ/Lab
 * supports only an explicitly scoped n=1 tristimulus area approximation. */
import {screenDeltaE2000} from './screenAnalysis';

export type V4MeasuredTriplet=readonly [number,number,number];
export interface V4MeasurementCondition {
 instrument:string; illuminant:string; observer:string; geometry:string;
 substrateId:string; processId:string;
}
export interface V4TonePoint {nominal:number;effective:number}
export interface V4CalibratedInk {id:string;toneCurve:readonly V4TonePoint[]}
interface MeasuredState {
 /** Order is the configured printing order restricted to this state. */
 inks:readonly string[];
 provenance:'measured';
 /** Unique recorded patch/sample measurement ID, not an RGB inference. */
 measurementId:string;
}
export interface V4SpectralState extends MeasuredState {reflectance:readonly number[]}
export interface V4TristimulusState extends MeasuredState {value:V4MeasuredTriplet}
interface CalibrationBase {condition:V4MeasurementCondition;inkOrder:readonly V4CalibratedInk[]}
export interface V4SpectralCalibration extends CalibrationBase {
 kind:'spectral'; wavelengthNm:readonly number[];
 /** Empirically calibrated optical mixing parameter; n=1 is area mixing. */
 yuleNielsenN:number;
 states:readonly V4SpectralState[];
 /** Optional explicit integration weights on the measured wavelength grid
  * for the configured illuminant/observer. Already include integration
  * intervals and normalization. Their sums define the reference white.
  * Without weights the result is spectral only (no guessed Lab). */
 xyzWeights?:{x:readonly number[];y:readonly number[];z:readonly number[]}
}
export interface V4TristimulusCalibration extends CalibrationBase {
 kind:'measured-xyz'|'measured-lab';
 /** Same illuminant/observer/reference-white units for all values. */
 whitePointXYZ:V4MeasuredTriplet;
 /** Higher n is not supported on three-component measurements. */
 yuleNielsenN?:1;
 states:readonly V4TristimulusState[];
}
export type V4Calibration=V4SpectralCalibration|V4TristimulusCalibration;
export interface V4StateWeight {inks:readonly string[];area:number}
export type V4CalibrationErrorCode='invalid-calibration'|'invalid-weights'|'missing-state'|'invalid-nominal'|'assumption-required'|'no-colorimetry'|'invalid-target'|'invalid-search';
export interface V4CalibrationError {ok:false;code:V4CalibrationErrorCode;reason:string;missingStates?:string[][]}
export interface V4CalibrationValidation {
 ok:true; inkCount:number; measuredStateCount:number;
 /** Number of combinatorial states that are not measured; never generated. */
 unmeasuredStateCount:number;canPredictLab:boolean;
 model:'spectral-ynsn'|'tristimulus-linear-area';
}
export interface V4MeasuredPrediction {
 ok:true; model:'spectral-ynsn'|'tristimulus-linear-area';
 areas:V4StateWeight[];
 effectiveInkAreas:Record<string,number>;
 /** May exceed 1 because separate inks can overlap physically. */
 totalEffectiveInkArea:number;
 reflectance?:number[];xyz?:V4MeasuredTriplet;lab?:V4MeasuredTriplet;
}
interface Compiled {
 kind:V4Calibration['kind'];model:V4MeasuredPrediction['model'];
 inks:V4CalibratedInk[];
 byId:Map<string,number>;states:Map<number,number[]>;
 n:number;white?:V4MeasuredTriplet;xyzWeights?:[number[],number[],number[]];
}
const MAX_INKS=8,MAX_STATES=1<<MAX_INKS,MAX_WAVELENGTHS=128,MAX_TONE_POINTS=32;
const MAX_INV_EVALUATIONS=8192,MAX_INV_RETURNED=32;
const EPS_SUM=1e-8;
const DELTA=6/29;
const isFiniteNumber=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const inRange=(v:unknown,lo:number,hi:number):v is number=>isFiniteNumber(v)&&v>=lo&&v<=hi;
const text=(v:unknown)=>typeof v==='string'&&v.trim().length>0&&v===v.trim()&&v.length<=200;
const triplet=(v:unknown):v is V4MeasuredTriplet=>Array.isArray(v)&&v.length===3&&v.every(isFiniteNumber);
function fail(s:string):never {throw new Error(s);}
function failure(code:V4CalibrationErrorCode,reason:string,missingStates?:string[][]):V4CalibrationError{
 return {ok:false,code,reason,...(missingStates?.length?{missingStates}: {})};
}
function reason(e:unknown):string {return e instanceof Error?e.message:'Unknown calibration error';}
function validateLab(lab:unknown):lab is V4MeasuredTriplet{
 return triplet(lab)&&inRange(lab[0],0,100)&&inRange(lab[1],-200,200)&&inRange(lab[2],-200,200);
}
function validWhite(v:unknown):v is V4MeasuredTriplet{
 return triplet(v)&&v.every(x=>x>1e-8&&x<=10000);
}
function validateXYZ(xyz:readonly number[],w:V4MeasuredTriplet){
 // Nonfluorescent measured reflectances cannot exceed a perfect diffuse
 // reflector under the same positive observer/illuminant weights. Exclude
 // out-of-scope fluorescence/measurement scale mismatch, don't clip it.
 const tol=w.map(x=>Math.max(1e-9,x*1e-8));
 return xyz.length===3&&xyz.every((x,j)=>isFiniteNumber(x)&&x>=-tol[j]&&x<=w[j]+tol[j]);
}
function labToXyz(lab:V4MeasuredTriplet,w:V4MeasuredTriplet):V4MeasuredTriplet{
 const fy=(lab[0]+16)/116,fx=fy+lab[1]/500,fz=fy-lab[2]/200;
 const f=(t:number)=>t>DELTA?t**3:3*DELTA**2*(t-4/29);
 return [w[0]*f(fx),w[1]*f(fy),w[2]*f(fz)];
}
function xyzToLab(xyz:V4MeasuredTriplet,w:V4MeasuredTriplet):V4MeasuredTriplet{
 const f=(t:number)=>t>DELTA**3?Math.cbrt(t):t/(3*DELTA**2)+4/29;
 const x=f(xyz[0]/w[0]),y=f(xyz[1]/w[1]),z=f(xyz[2]/w[2]);
 return [116*y-16,500*(x-y),200*(y-z)];
}
function decodeMask(inks:readonly string[],byId:Map<string,number>):number{
 if(!Array.isArray(inks))fail('State inks must be an ordered array.');
 let mask=0,last=-1;for(const id of inks){const i=byId.get(id);
  if(i===undefined||i<=last)fail('State inks must be unique known IDs in configured printing order.');
  mask|=1<<i;last=i;
 }return mask;
}
function stateInks(mask:number,c:Compiled):string[]{return c.inks.flatMap((ink,i)=>mask&(1<<i)?[ink.id]:[]);}
function compile(spec:V4Calibration):Compiled{
 if(!spec||typeof spec!=='object')fail('Calibration object required.');
 const con=spec.condition;
 if(!con||!['instrument','illuminant','observer','geometry','substrateId','processId'].every(k=>text((con as unknown as Record<string,unknown>)[k])))
  fail('Explicit instrument, geometry, illuminant, observer, substrate and process conditions required.');
 if(!Array.isArray(spec.inkOrder)||spec.inkOrder.length<1||spec.inkOrder.length>MAX_INKS)
  fail('Ink order exceeds offline model bounds.');
 const byId=new Map<string,number>(),inks:V4CalibratedInk[]=[];
 for(const ink of spec.inkOrder){
  if(!ink||!text(ink.id)||byId.has(ink.id))fail('Unique ink IDs in fixed printing order required.');
  if(!Array.isArray(ink.toneCurve)||ink.toneCurve.length<2||ink.toneCurve.length>MAX_TONE_POINTS)fail('Explicit bounded ink tone curve required.');
  let x=-1,y=-1;const curve:V4TonePoint[]=[];
  for(const p of ink.toneCurve){
   if(!p||!inRange(p.nominal,0,1)||!inRange(p.effective,0,1)||p.nominal<=x||p.effective<y)fail('Tone curve must be monotone, finite, ordered within [0,1].');
   x=p.nominal;y=p.effective;curve.push({nominal:x,effective:y});
  }
  if(curve[0].nominal!==0||curve[0].effective!==0||x!==1||y!==1)fail('Tone curve endpoints must map 0→0 and 1→1.');
  byId.set(ink.id,inks.length);inks.push({id:ink.id,toneCurve:curve});
 }
 const spectral=spec.kind==='spectral';
 if(!spectral&&spec.kind!=='measured-xyz'&&spec.kind!=='measured-lab')fail('Unknown measured color space.');
 let n=1,white:V4MeasuredTriplet|undefined,xyzWeights:[number[],number[],number[]]|undefined,size=3;
 if(spectral){
  if(!inRange(spec.yuleNielsenN,1,20))fail('Measured/calibrated spectral Yule–Nielsen n must be in [1,20].');
  n=spec.yuleNielsenN;
  if(!Array.isArray(spec.wavelengthNm)||spec.wavelengthNm.length<3||spec.wavelengthNm.length>MAX_WAVELENGTHS)
   fail('Explicit bounded spectral wavelength grid required.');
  size=spec.wavelengthNm.length;let last=0;
  for(const nm of spec.wavelengthNm){if(!inRange(nm,300,900)||nm<=last)fail('Wavelength grid must be increasing within [300,900] nm.');last=nm;}
  if(spec.xyzWeights!==undefined){
   const weights=spec.xyzWeights;
   if(!weights)fail('Explicit observer integration weights must be arrays.');
   const v=[weights.x,weights.y,weights.z];
   if(v.some(a=>!Array.isArray(a)||a.length!==size||a.some(x=>!inRange(x,0,10000))))fail('Observer weights must match the measured wavelength grid and be nonnegative.');
   const sums=v.map(a=>a.reduce((s,x)=>s+x,0));
   if(!validWhite(sums))fail('Observer weights must define positive bounded white XYZ.');
   white=[sums[0],sums[1],sums[2]];xyzWeights=[Array.from(v[0]),Array.from(v[1]),Array.from(v[2])];
  }
 }else{
  if(spec.yuleNielsenN!==undefined&&spec.yuleNielsenN!==1)fail('Measured Lab/XYZ only supports explicitly linear area mixing n=1; spectral YNSN needs spectra.');
  if(!validWhite(spec.whitePointXYZ))fail('Explicit positive reference white XYZ required.');
  white=[...spec.whitePointXYZ];
 }
 if(!Array.isArray(spec.states)||spec.states.length<1||spec.states.length>Math.min(MAX_STATES,1<<inks.length))fail('Measured states exceed combinatorial bounds.');
 const states=new Map<number,number[]>(),ids=new Set<string>();
 for(const st of spec.states){
  if(!st||st.provenance!=='measured'||!text(st.measurementId)||ids.has(st.measurementId))fail('Every state requires a unique explicitly measured patch ID.');
  ids.add(st.measurementId);const mask=decodeMask(st.inks,byId);
  if(states.has(mask))fail('Duplicate measured state.');
  let values:number[];
  if(spectral){
   const r=(st as V4SpectralState).reflectance;
   if(!Array.isArray(r)||r.length!==size||r.some(x=>!inRange(x,0,1)))fail('Measured spectral reflectance must match grid and lie within [0,1].');
   values=Array.from(r);
  }else{
   const v=(st as V4TristimulusState).value;
   if(spec.kind==='measured-lab'&&!validateLab(v)||spec.kind==='measured-xyz'&&!triplet(v))fail('Measured tristimulus value has invalid coordinates.');
   values=Array.from(spec.kind==='measured-lab'?labToXyz(v,white!):v);
   if(!validateXYZ(values,white!))fail('Measured XYZ is outside nonfluorescent reference-white bounds.');
   // Roundoff near theoretical endpoints only; reject substantive errors.
   values=values.map((x,j)=>Math.max(0,Math.min(x,white![j])));
  }
  states.set(mask,values);
 }
 if(!states.has(0))fail('Measured substrate (empty ink state) required.');
 for(let i=0;i<inks.length;i++)if(!states.has(1<<i))fail('Each ordered ink requires a measured single-ink full-coverage state.');
 return {kind:spec.kind,model:spectral?'spectral-ynsn':'tristimulus-linear-area',inks,byId,states,n,white,xyzWeights};
}
export function validateV4Calibration(spec:V4Calibration):V4CalibrationValidation|V4CalibrationError{
 try{const c=compile(spec);return {ok:true,inkCount:c.inks.length,measuredStateCount:c.states.size,
  unmeasuredStateCount:(1<<c.inks.length)-c.states.size,canPredictLab:!!c.white,model:c.model};}
 catch(e){return failure('invalid-calibration',reason(e));}
}

function validatedWeights(c:Compiled,weights:readonly V4StateWeight[]):Map<number,number>|V4CalibrationError{
 if(!Array.isArray(weights)||weights.length<1||weights.length>(1<<c.inks.length))return failure('invalid-weights','A bounded nonempty normalized state-area distribution is required.');
 const map=new Map<number,number>();let sum=0;const missing:string[][]=[];
 try{
  for(const w of weights){
   if(!w||!inRange(w.area,0,1))return failure('invalid-weights','Every state area must be finite and in [0,1].');
   const mask=decodeMask(w.inks,c.byId);
   if(map.has(mask))return failure('invalid-weights','Duplicate state area.');
   if(w.area>0&&!c.states.has(mask))missing.push(stateInks(mask,c));
   map.set(mask,w.area);sum+=w.area;
  }
 }catch(e){return failure('invalid-weights',reason(e));}
 if(Math.abs(sum-1)>EPS_SUM)return failure('invalid-weights','State area fractions must sum to 1; independent ink areas need not.');
 if(missing.length)return failure('missing-state','Positive weight requires a measured overprint state; missing colors are never synthesized.',missing);
 // Tiny floating noise only, after validating complete distribution.
 for(const [mask,w] of map)if(w===0)map.delete(mask);else map.set(mask,w/sum);
 return map;
}
function predict(c:Compiled,map:ReadonlyMap<number,number>):V4MeasuredPrediction{
 const values=Array.from(c.states.values())[0],mixed=new Float64Array(values.length);
 const effective=new Float64Array(c.inks.length),areas:V4StateWeight[]=[];
 for(const [mask,weight] of map){
  if(weight===0)continue;
  const state=c.states.get(mask);if(!state)fail('Internal forward calculation cannot use an unmeasured state.');
  areas.push({inks:stateInks(mask,c),area:weight});
  for(let i=0;i<effective.length;i++)if(mask&(1<<i))effective[i]+=weight;
  if(c.kind==='spectral'&&c.n!==1)for(let j=0;j<mixed.length;j++)mixed[j]+=weight*state[j]**(1/c.n);
  else for(let j=0;j<mixed.length;j++)mixed[j]+=weight*state[j];
 }
 const output:V4MeasuredPrediction={ok:true,model:c.model,areas,effectiveInkAreas:Object.fromEntries(c.inks.map((ink,i)=>[ink.id,effective[i]])),
  totalEffectiveInkArea:effective.reduce((s,x)=>s+x,0)};
 if(c.kind==='spectral'){
  // Preserve exact measured endpoint for a single area state. Only clamp
  // floating-point excursions near 0/1 when averaging valid measured values.
  const entries=[...map].filter(([,w])=>w>0);
  const spectrum=entries.length===1&&entries[0][1]===1?Array.from(c.states.get(entries[0][0])!):
   Array.from(mixed,v=>Math.max(0,Math.min(1,c.n!==1?v**c.n:v)));
  output.reflectance=spectrum;
  if(c.xyzWeights){
   const sum=(weights:number[])=>weights.reduce((s,x,i)=>s+x*spectrum[i],0);
   output.xyz=[sum(c.xyzWeights[0]),sum(c.xyzWeights[1]),sum(c.xyzWeights[2])];
  }
 }else output.xyz=[mixed[0],mixed[1],mixed[2]];
 if(output.xyz&&c.white)output.lab=xyzToLab(output.xyz,c.white);
 return output;
}
export function predictV4MeasuredStates(spec:V4Calibration,weights:readonly V4StateWeight[]):V4MeasuredPrediction|V4CalibrationError{
 let c:Compiled;try{c=compile(spec);}catch(e){return failure('invalid-calibration',reason(e));}
 const map=validatedWeights(c,weights);
 return map instanceof Map?predict(c,map):map;
}
function effectiveTone(curve:readonly V4TonePoint[],nominal:number):number{
 for(let i=1;i<curve.length;i++)if(nominal<=curve[i].nominal){
  const a=curve[i-1],b=curve[i],t=(nominal-a.nominal)/(b.nominal-a.nominal);
  return a.effective+t*(b.effective-a.effective);
 }return 1;
}
export interface V4IndependentDotAreas {
 ok:true; assumption:'independent-dot';
 /** Derived from explicit monotone measured tone curves. */
 effectiveInkAreas:Record<string,number>; areas:V4StateWeight[];
}
function independentWeights(c:Compiled,nominal:Readonly<Record<string,number>>):V4IndependentDotAreas|V4CalibrationError{
 if(!nominal||typeof nominal!=='object'||Array.isArray(nominal)||Object.keys(nominal).length!==c.inks.length||
   Object.keys(nominal).some(k=>!c.byId.has(k))||c.inks.some(ink=>!Object.hasOwn(nominal,ink.id)||!inRange(nominal[ink.id],0,1)))
  return failure('invalid-nominal','Every ink must have an explicit nominal fraction in [0,1].');
 const effective=c.inks.map(ink=>effectiveTone(ink.toneCurve,nominal[ink.id]));
 const areas:V4StateWeight[]=[],missing:string[][]=[];
 for(let mask=0;mask<(1<<c.inks.length);mask++){
  let product=1,positive=true;
  for(let i=0;i<c.inks.length;i++){
   const v=mask&(1<<i)?effective[i]:1-effective[i];if(v===0){positive=false;break;}product*=v;
  }
  if(!positive)continue;
  // Check mathematical positivity of all factors even if a product of very
  // tiny numbers underflows to zero. Never silently omit a missing state.
  if(!c.states.has(mask))missing.push(stateInks(mask,c));
  else if(product>0)areas.push({inks:stateInks(mask,c),area:product});
 }
 if(missing.length)return failure('missing-state','Independent-dot assumption would require unmeasured overlap states.',missing);
 return {ok:true,assumption:'independent-dot',effectiveInkAreas:Object.fromEntries(c.inks.map((ink,i)=>[ink.id,effective[i]])),areas};
}
export function createV4IndependentDotWeights(spec:V4Calibration,nominal:Readonly<Record<string,number>>,
 options:{assumeIndependent:true}):V4IndependentDotAreas|V4CalibrationError{
 if(options?.assumeIndependent!==true)return failure('assumption-required','Independent coverage is an explicit assumption, not the default measured area model.');
 let c:Compiled;try{c=compile(spec);}catch(e){return failure('invalid-calibration',reason(e));}
 return independentWeights(c,nominal);
}

export interface V4StateSearchOptions {
 /** Number of equal intervals for measured pair-state area interpolation. */
 pairSteps?:number;maxEvaluations?:number;maxReturned?:number;
 /** ΔE2000 above best observed result, diagnostic recipe ambiguity only. */
 ambiguityDeltaE?:number;
}
export interface V4StateSearchCandidate {
 areas:V4StateWeight[];lab:V4MeasuredTriplet;deltaE2000:number;
 effectiveInkAreas:Record<string,number>;inkSupport:string[];
}
export interface V4StateSearchResult {
 ok:true;model:V4MeasuredPrediction['model'];
 search:'measured-endpoints-and-discrete-pairs';
 /** Complete only for this bounded discrete search, not arbitrary mixtures. */
 complete:boolean;possibleEvaluations:number;evaluations:number;
 candidates:V4StateSearchCandidate[];
 /** Count includes candidate recipes not returned due to output limit. */
 nearBestEvaluated:number;
 distinctInkSupportsNearBest:number;
 inkSupportAmbiguous:boolean;densityAmbiguous:boolean;
 bestObservedDeltaE:number;
}
function validInt(v:unknown,lo:number,hi:number):v is number{return Number.isInteger(v)&&inRange(v,lo,hi);}
export function searchV4MeasuredStateMixtures(spec:V4Calibration,targetLab:V4MeasuredTriplet,
 options:V4StateSearchOptions={}):V4StateSearchResult|V4CalibrationError{
 let c:Compiled;try{c=compile(spec);}catch(e){return failure('invalid-calibration',reason(e));}
 if(!c.white)return failure('no-colorimetry','Spectral search requires measured-grid illuminant/observer XYZ integration weights.');
 if(!validateLab(targetLab))return failure('invalid-target','Target Lab must be finite and valid in the calibration reference-white conditions.');
 const steps=options.pairSteps??16,limit=options.maxEvaluations??4096,maxReturned=options.maxReturned??8,tolerance=options.ambiguityDeltaE??1;
 if(!validInt(steps,2,64)||!validInt(limit,1,MAX_INV_EVALUATIONS)||!validInt(maxReturned,1,MAX_INV_RETURNED)||!inRange(tolerance,0,10))
  return failure('invalid-search','Bounded inverse search options are invalid.');
 const masks=[...c.states.keys()].sort((a,b)=>a-b),results:V4StateSearchCandidate[]=[];
 // Compare only empirically measured endpoint states or mixtures between
 // these states. Missing pair overprints are not fabricated; their state
 // cannot appear in any proposed distribution.
 const add=(m:Map<number,number>)=>{
  const p=predict(c,m);const l=p.lab!;const e=screenDeltaE2000(targetLab,l);
  const support=c.inks.map(i=>i.id).filter(id=>p.effectiveInkAreas[id]>0);
  results.push({areas:p.areas,lab:l,deltaE2000:e,effectiveInkAreas:p.effectiveInkAreas,inkSupport:support});
 };
 const possible=masks.length+masks.length*(masks.length-1)/2*(steps-1);
 for(const mask of masks){if(results.length>=limit)break;add(new Map([[mask,1]]));}
 outer:for(let i=0;i<masks.length;i++)for(let j=i+1;j<masks.length;j++)for(let k=1;k<steps;k++){
  if(results.length>=limit)break outer;
  const t=k/steps;add(new Map([[masks[i],1-t],[masks[j],t]]));
 }
 // Area mixtures can be indistinguishable even when ink support differs.
 // Sort by error only; deterministic original order breaks exact ties.
 const sorted=results.slice().sort((a,b)=>a.deltaE2000-b.deltaE2000),best=sorted[0];
 const near=sorted.filter(x=>x.deltaE2000<=best.deltaE2000+tolerance+1e-10);
 const supports=new Set(near.map(x=>JSON.stringify(x.inkSupport)));
 const densityAmbiguous=near.some(x=>c.inks.some(i=>Math.abs(x.effectiveInkAreas[i.id]-best.effectiveInkAreas[i.id])>.05));
 return {ok:true,model:c.model,search:'measured-endpoints-and-discrete-pairs',complete:results.length===possible,
  possibleEvaluations:possible,evaluations:results.length,candidates:sorted.slice(0,maxReturned),
  nearBestEvaluated:near.length,distinctInkSupportsNearBest:supports.size,inkSupportAmbiguous:supports.size>1,densityAmbiguous,bestObservedDeltaE:best.deltaE2000};
}
