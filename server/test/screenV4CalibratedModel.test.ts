import test from 'node:test';
import assert from 'node:assert/strict';
import {validateV4Calibration,predictV4MeasuredStates,createV4IndependentDotWeights,searchV4MeasuredStateMixtures,
 type V4SpectralCalibration,type V4TristimulusCalibration,type V4MeasuredTriplet} from '../../shared/screenV4CalibratedModel';

const condition={instrument:'synthetic test only',illuminant:'D65',observer:'2deg',geometry:'fixed synthetic',substrateId:'cloth-A',processId:'mesh/ink/order-X'};
const curve=[{nominal:0,effective:0},{nominal:.5,effective:.7},{nominal:1,effective:1}];
const inkOrder=[{id:'base',toneCurve:curve},{id:'color',toneCurve:curve}];
const states=[
 {inks:[],provenance:'measured' as const,measurementId:'synthetic-0',reflectance:[.18,.25,.20]},
 {inks:['base'],provenance:'measured' as const,measurementId:'synthetic-1',reflectance:[.75,.65,.7]},
 {inks:['color'],provenance:'measured' as const,measurementId:'synthetic-2',reflectance:[.15,.35,.55]},
 // Explicit synthetic "observed" patch; forward evaluator must use these
 // actual values, NOT synthesize from substrate/singles.
 {inks:['base','color'],provenance:'measured' as const,measurementId:'synthetic-3',reflectance:[.32,.54,.22]}
];
function spectral():V4SpectralCalibration{return {condition,inkOrder,kind:'spectral',wavelengthNm:[450,550,650],yuleNielsenN:2,states,
 xyzWeights:{x:[.2,.3,.5],y:[.15,.6,.25],z:[.7,.25,.05]}};}
function xyz():V4TristimulusCalibration{return {condition,inkOrder,kind:'measured-xyz',whitePointXYZ:[1,1,1],states:[
 {inks:[],provenance:'measured',measurementId:'xyz-0',value:[.1,.1,.1]},
 {inks:['base'],provenance:'measured',measurementId:'xyz-1',value:[.7,.8,.6]},
 {inks:['color'],provenance:'measured',measurementId:'xyz-2',value:[.2,.3,.5]},
 {inks:['base','color'],provenance:'measured',measurementId:'xyz-3',value:[.3,.5,.4]}
]};}
function approx(a:number,b:number,tol=1e-8){assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}`);}

test('measured-state spectral endpoints and pair are exact, actual pair is never synthesized',()=>{
 const cfg=spectral(),v=validateV4Calibration(cfg);assert.ok(v.ok);assert.equal(v.measuredStateCount,4);assert.equal(v.unmeasuredStateCount,0);
 for(const st of cfg.states){
  const m=predictV4MeasuredStates(cfg,[{inks:st.inks,area:1}]);assert.ok(m.ok);
  assert.deepEqual(m.reflectance,st.reflectance);assert.ok(m.xyz&&m.lab);
  assert.equal(m.totalEffectiveInkArea,st.inks.length);
 }
 const pair=predictV4MeasuredStates(cfg,[{inks:['base','color'],area:1}]);assert.ok(pair.ok);
 assert.deepEqual(pair.effectiveInkAreas,{base:1,color:1});
});
test('Yule–Nielsen measured spectral area mixture matches analytical formula',()=>{
 const cfg=spectral(),m=predictV4MeasuredStates(cfg,[{inks:[],area:.3},{inks:['base','color'],area:.7}]);assert.ok(m.ok);
 for(let i=0;i<3;i++)approx(m.reflectance![i],(.3*Math.sqrt(states[0].reflectance[i])+.7*Math.sqrt(states[3].reflectance[i]))**2);
 approx(m.totalEffectiveInkArea,1.4);
 const xyz=m.xyz!;for(let i=0;i<3;i++)assert.ok(xyz[i]>=0&&xyz[i]<=1);
});
test('same effective ink coverage with distinct state overlap can produce different measured colors',()=>{
 const cfg=spectral();
 const overlap=predictV4MeasuredStates(cfg,[{inks:[],area:.5},{inks:['base','color'],area:.5}]);
 const noOverlap=predictV4MeasuredStates(cfg,[{inks:['base'],area:.5},{inks:['color'],area:.5}]);
 assert.ok(overlap.ok&&noOverlap.ok);
 assert.deepEqual(overlap.effectiveInkAreas,noOverlap.effectiveInkAreas);
 assert.notDeepEqual(overlap.reflectance,noOverlap.reflectance);
 assert.notDeepEqual(overlap.lab,noOverlap.lab);
});
test('independent-dot area weights require explicit assumption and measured combinations, tone curves apply',()=>{
 const cfg=spectral(),wrong=createV4IndependentDotWeights(cfg,{base:.5,color:.5},{} as {assumeIndependent:true});
 assert.ok(!wrong.ok&&wrong.code==='assumption-required');
 const m=createV4IndependentDotWeights(cfg,{base:.5,color:.5},{assumeIndependent:true});
 assert.ok(m.ok);
 assert.deepEqual(m.effectiveInkAreas,{base:.7,color:.7});
 const pair=m.areas.find(s=>s.inks.length===2);assert.ok(pair);approx(pair.area,.49);
 approx(m.areas.reduce((s,x)=>s+x.area,0),1);
 const result=predictV4MeasuredStates(cfg,m.areas);assert.ok(result.ok);approx(result.totalEffectiveInkArea,1.4);
});
test('missing overlap state refuses positive weights; zero-weight states are not invented',()=>{
 const cfg={...spectral(),states:states.slice(0,3)};
 const v=validateV4Calibration(cfg);assert.ok(v.ok);assert.equal(v.unmeasuredStateCount,1);
 const m=predictV4MeasuredStates(cfg,[{inks:['base','color'],area:.25},{inks:[],area:.75}]);assert.ok(!m.ok&&m.code==='missing-state');assert.deepEqual(m.missingStates,[['base','color']]);
 const z=predictV4MeasuredStates(cfg,[{inks:[],area:1},{inks:['base','color'],area:0}]);assert.ok(z.ok);
 const i=createV4IndependentDotWeights(cfg,{base:.5,color:.5},{assumeIndependent:true});assert.ok(!i.ok&&i.code==='missing-state');
 const safe=createV4IndependentDotWeights(cfg,{base:.5,color:0},{assumeIndependent:true});assert.ok(safe.ok);
 // Both factor products positive despite numerical underflow.
 const underflow=createV4IndependentDotWeights(cfg,{base:1e-300,color:1e-300},{assumeIndependent:true});
 assert.ok(!underflow.ok&&underflow.code==='missing-state');
});
test('measured XYZ n=1 approximate mix, measured Lab roundtrip, higher n rejected',()=>{
 const cfg=xyz(),m=predictV4MeasuredStates(cfg,[{inks:['base'],area:.5},{inks:['color'],area:.5}]);assert.ok(m.ok);
 assert.equal(m.model,'tristimulus-linear-area');
 approx(m.xyz![0],.45);approx(m.xyz![1],.55);approx(m.xyz![2],.55);
 const labCfg:V4TristimulusCalibration={...cfg,kind:'measured-lab',states:[
  {inks:[],provenance:'measured',measurementId:'lab-0',value:[25,0,0]},
  {inks:['base'],provenance:'measured',measurementId:'lab-1',value:[75,3,-4]},
  {inks:['color'],provenance:'measured',measurementId:'lab-2',value:[40,30,10]},
  {inks:['base','color'],provenance:'measured',measurementId:'lab-3',value:[55,15,12]},
 ]};
 const p=predictV4MeasuredStates(labCfg,[{inks:['base','color'],area:1}]);assert.ok(p.ok);
 for(let k=0;k<3;k++)approx(p.lab![k],labCfg.states[3].value[k]);
 const bad={...cfg,yuleNielsenN:2} as unknown as V4TristimulusCalibration;
 assert.equal(validateV4Calibration(bad).ok,false);
});
test('bounded inverse compares measured endpoints/pairs and reports ambiguity honestly',()=>{
 const cfg=xyz();
 // Two distinct measured single-ink states have identical XYZ in this
 // synthetic result: same color cannot disambiguate physical inks.
 const ambiguous:V4TristimulusCalibration={...cfg,states:cfg.states.map(s=>s.inks.length===1?{...s,value:[.2,.3,.5] as V4MeasuredTriplet}:s)};
 const p=predictV4MeasuredStates(ambiguous,[{inks:['color'],area:1}]);assert.ok(p.ok);
 const result=searchV4MeasuredStateMixtures(ambiguous,p.lab!,{pairSteps:8,maxEvaluations:1000,ambiguityDeltaE:.001});
 assert.ok(result.ok&&result.complete);
 approx(result.bestObservedDeltaE,0);
 assert.ok(result.inkSupportAmbiguous&&result.densityAmbiguous&&result.distinctInkSupportsNearBest>=2);
 const short=searchV4MeasuredStateMixtures(ambiguous,p.lab!,{maxEvaluations:1});
 assert.ok(short.ok);assert.equal(short.complete,false);assert.equal(short.evaluations,1);
 assert.ok(short.possibleEvaluations>1);
});
test('spectral forward without measured-grid integration weights does not invent Lab',()=>{
 const cfg={...spectral(),xyzWeights:undefined},p=predictV4MeasuredStates(cfg,[{inks:['base'],area:1}]);assert.ok(p.ok);assert.ok(p.reflectance);assert.equal(p.lab,undefined);
 const r=searchV4MeasuredStateMixtures(cfg,[50,0,0]);assert.ok(!r.ok&&r.code==='no-colorimetry');
});
test('invalid measurement/ordering/curve/reflectance/bounds/white point reject',()=>{
 const cfg=spectral(),bad:unknown[]=[
  {...cfg,condition:{...condition,geometry:''}},
  {...cfg,inkOrder:[inkOrder[0],inkOrder[0]]},
  {...cfg,inkOrder:[{id:'base',toneCurve:[{nominal:0,effective:0},{nominal:.5,effective:.8},{nominal:.8,effective:.7},{nominal:1,effective:1}]},inkOrder[1]]},
  {...cfg,states:states.slice(1)}, // no substrate
  {...cfg,states:[states[0],states[1],states[3]]}, // no measured color single
  {...cfg,states:[...states.slice(0,3),{...states[3],inks:['color','base']}]},
  {...cfg,states:[...states.slice(0,3),{...states[3],measurementId:states[2].measurementId}]},
  {...cfg,states:[...states.slice(0,3),{...states[3],provenance:'invented'}]},
  {...cfg,states:[...states.slice(0,3),{...states[3],reflectance:[.2,1.2,.4]}]},
  {...cfg,wavelengthNm:[550,450,650]},
  {...cfg,xyzWeights:{x:[.2,-.3,.5],y:[.15,.6,.25],z:[.7,.25,.05]}},
  {...xyz(),whitePointXYZ:[0,1,1]},
  {...xyz(),states:[...xyz().states.slice(0,3),{...xyz().states[3],value:[30,50,40]}]},
  {...cfg,yuleNielsenN:Infinity}
 ];
 for(const s of bad){const v=validateV4Calibration(s as V4SpectralCalibration);assert.ok(!v.ok,JSON.stringify(s));}
});
test('invalid weights, nominal inputs, search options and unordered states reject',()=>{
 const cfg=spectral();
 for(const w of [
  [{inks:[],area:1.1}],
  [{inks:[],area:.5}],
  [{inks:['base'],area:1},{inks:[],area:-.1}],
  [{inks:[],area:.5},{inks:[],area:.5}],
  [{inks:['color','base'],area:1}],
  [{inks:['unknown'],area:1}],
  [{inks:[],area:NaN}]
 ])assert.equal(predictV4MeasuredStates(cfg,w).ok,false);
 for(const nominal of [{base:.5},{base:1.1,color:.5},{base:.5,color:.5,other:0}])
  assert.equal(createV4IndependentDotWeights(cfg,nominal as unknown as Readonly<Record<string,number>>,{assumeIndependent:true}).ok,false);
 assert.equal(searchV4MeasuredStateMixtures(cfg,[Infinity,0,0]).ok,false);
 assert.equal(searchV4MeasuredStateMixtures(cfg,[50,0,0],{pairSteps:1000}).ok,false);
});
