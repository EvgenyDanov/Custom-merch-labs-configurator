import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateDesignerPalette,compareDesignerMasks,summarizePhysicalMaskOverlap,compareDigitalAssignmentProxy,type DesignerMetricJob,type MetricReferenceForm,type DensityPlane} from '../../deploy/lib/designerMetrics';
import type {ScreenAnalysis,ScreenInk} from '../../shared/screenAnalysis';
const form=(id:string,role:MetricReferenceForm['role'],sourceHex?:string,referenceHex?:string):MetricReferenceForm=>({id,role,sourceHex,referenceHex});
const ink=(sourceHex:string,hex=sourceHex,coverage=50):ScreenInk=>({role:'ink',sourceHex,hex,name:hex,deltaE:null,matchPercent:null,coverage});
const base=(shared=false):ScreenInk=>({...ink('#ffffff'),role:'underbase',...(shared?{whiteArtwork:{sourceHex:'#ffffff',coverage:25}}:{})});
const job=(forms:MetricReferenceForm[],patch:Partial<DesignerMetricJob>={}):DesignerMetricJob=>({id:'job',provenance:'designer-approved',fabricHex:'#222222',technology:'plastisol',style:'spot',physicalForms:forms,...patch});
const result=(inks:ScreenInk[],patch:Partial<ScreenAnalysis>={}):ScreenAnalysis=>({status:'ok',inks,...patch});
test('distinct base/top white require distinct forms; shared white is one physical form',()=>{
  const j=job([form('base','underbase'),form('top','top-white','#ffffff'),form('red','ink','#ff0000')]);
  const wrong=evaluateDesignerPalette(j,result([base(true),ink('#ff0000')]));
  assert.equal(wrong.countError,-1);assert.equal(wrong.unsafeAuto,true);
  assert.deepEqual(wrong.palette.matches.map(m=>m.referenceId),['red']);
  assert.equal(wrong.palette.recall,1/3);
  const right=evaluateDesignerPalette(j,result([base(),ink('#ffffff'),ink('#ff0000')]));
  assert.equal(right.palette.precision,1);assert.equal(right.palette.recall,1);
  const shared=evaluateDesignerPalette(job([form('shared','underbase-white','#ffffff'),form('red','ink','#ff0000')]),result([base(true),ink('#ff0000')]));
  assert.equal(shared.countError,0);assert.equal(shared.palette.matches.length,2);
});
test('maximum-cardinality matching protects distinct same-hue forms and tiny accents',()=>{
  const j=job([form('dark','ink','#006600'),form('light','ink','#007a00'),form('small','ink','#ff0000')]);
  const m=evaluateDesignerPalette(j,result([ink('#007000'),ink('#008800'),ink('#ff0000','#ff0000',0.001)]),{maxDeltaE:7});
  assert.equal(m.palette.matches.length,3);assert.equal(new Set(m.palette.matches.map(x=>x.candidateIndex)).size,3);
  assert.equal(m.palette.matches.find(x=>x.referenceId==='small')?.candidateIndex,2);
  const bad=evaluateDesignerPalette(j,result([ink('#007000'),ink('#ff0000')]));
  assert.equal(bad.palette.matches.length,2);assert.equal(bad.palette.recall,2/3);
});
test('source and picked RGB are never crossed; role-only and unknown do not invent color errors',()=>{
  const j=job([form('swatch','ink','#ff0000','#00ff00'),form('unknown','unknown'),form('base','underbase')]);
  const good=evaluateDesignerPalette(j,result([ink('#ff0000','#00ff00'),ink('#880088'),base()]));
  const match=good.palette.matches[0];
  assert.equal(match.sourceDeltaE,0);assert.equal(match.inkDeltaE,0);assert.equal(match.comparison,'both');
  assert.equal(good.palette.precision,null);assert.equal(good.palette.recall,1);
  assert.equal(good.palette.matches[1].comparison,'role-only');
  const bad=evaluateDesignerPalette(j,result([ink('#00ff00','#ff0000'),base()]));
  assert.deepEqual(bad.palette.missingReferenceIds,['swatch']);
});
test('photo, manual unconfirmed, empty, process and threshold alerts do not masquerade as confirmed spot price',()=>{
  const j=job([form('red','ink','#ff0000')]);
  const photo=evaluateDesignerPalette({...j,expectedSuitability:'review'},result([ink('#ff0000')],{status:'manual',reviewCodes:['photo']}));
  assert.equal(photo.countError,null);assert.equal(photo.photo,true);assert.equal(photo.safeManual,true);assert.equal(photo.suitabilityCorrect,true);
  const clear=evaluateDesignerPalette(j,result([],{status:'empty'}));
  assert.equal(clear.countError,null);assert.equal(clear.invalidResult,true);assert.equal(clear.palette.precision,null);
  assert.equal(evaluateDesignerPalette(job([]),result([],{status:'empty'})).countExact,null);
  const process=evaluateDesignerPalette({...j,style:'process'},result([ink('#ff0000')]));
  assert.equal(process.ordinarySpot,false);assert.equal(process.countError,null);assert.equal(process.palette.recall,null);
  const limit=evaluateDesignerPalette(job(Array.from({length:7},(_,i)=>form(String(i),'ink','#ff0000'))),result(Array.from({length:7},()=>ink('#ff0000'))),{maxForms:6});
  assert.equal(limit.thresholdAlert,true);assert.equal(limit.unsafeAuto,true);
  const knownManual=evaluateDesignerPalette(j,result([ink('#ff0000')],{status:'manual',reviewCodes:['form-limit']}));
  assert.equal(knownManual.countExact,true);
});
const plane=(coverage:number[],width=coverage.length,height=1):DensityPlane=>({width,height,coverage:Uint8Array.from(coverage),alphaBaked:true,semantics:'physical-film'});
test('aligned mask densities preserve real overlap and measure partial ink',()=>{
  const a=plane([255,128,0]),b=plane([255,0,128]);
  const m=compareDesignerMasks(a,b);
  assert.equal(m.status,'compared');if(m.status!=='compared')return;
  assert.equal(m.values.weightedIoU,255/511);assert.equal(m.values.weightedDice,510/766);
  assert.equal(m.values.meanAbsoluteDensityError,256/(3*255));
  const sum=summarizePhysicalMaskOverlap([{id:'a',plane:a},{id:'b',plane:b}]);
  assert.equal(sum.totalDensity,766/255);assert.equal(sum.pixelsWithMultipleFullEquivalents,1);
});
test('empty mask has undefined overlap, missing/unaligned/alpha mismatch explicitly excluded',()=>{
  const empty=compareDesignerMasks(plane([0,0]),plane([0,0]));
  assert.equal(empty.status,'compared');if(empty.status==='compared'){assert.equal(empty.values.weightedIoU,null);assert.equal(empty.values.weightedDice,null);assert.equal(empty.values.meanAbsoluteDensityError,0);}
  assert.deepEqual(compareDesignerMasks(undefined,plane([0])),{status:'excluded',reason:'missing-reference'});
  assert.deepEqual(compareDesignerMasks(plane([0]),undefined),{status:'excluded',reason:'missing-prediction'});
  assert.deepEqual(compareDesignerMasks(plane([0,0]),plane([0,0],1,2)),{status:'excluded',reason:'unaligned-dimensions'});
  assert.deepEqual(compareDesignerMasks(plane([0]),{...plane([0]),alphaBaked:false}),{status:'excluded',reason:'different-alpha-semantics'});
  assert.equal(summarizePhysicalMaskOverlap([{id:'a',plane:plane([0])},{id:'b',plane:undefined}]).complete,false);
});
test('digital proxy is explicitly diagnostic only, never underbase/top-white',()=>{
  const a=plane([255,0]),b={...plane([255,0]),semantics:'digital-assignment' as const};
  const m=compareDigitalAssignmentProxy(a,b,'ink');
  assert.equal(m.status,'compared');assert.equal(m.productionComparable,false);
  assert.equal(compareDigitalAssignmentProxy(a,b,'underbase').status,'excluded');
  assert.equal(compareDigitalAssignmentProxy(a,b,'top-white').status,'excluded');
  assert.equal(compareDigitalAssignmentProxy(a,b,'unknown').status,'excluded');
});
test('without an ink book, reference ink RGB is excluded rather than compared to source placeholder',()=>{
  const j=job([form('only-reference','ink',undefined,'#ff0000'),form('both','ink','#00ff00','#aaffaa')]);
  const m=evaluateDesignerPalette(j,result([ink('#ff0000'),ink('#00ff00')]),{pickedInkAvailable:false});
  assert.deepEqual(m.palette.unscoredReferenceIds,['only-reference']);
  assert.equal(m.palette.matches[0]?.referenceId,'both');
  assert.equal(m.palette.matches[0]?.inkDeltaE,null);
  assert.equal(m.palette.precision,null);
});
test('form count below equipment cap does not imply suitability without explicit designer decision',()=>{
  const m=evaluateDesignerPalette(job([form('red','ink','#ff0000')]),result([ink('#ff0000')]));
  assert.equal(m.suitabilityExpected,null);assert.equal(m.suitabilityCorrect,null);
  const noBook=evaluateDesignerPalette(job([form('only-reference','ink',undefined,'#ff0000')]),result([ink('#ff0000')]),{compareInkHex:false});
  assert.equal(noBook.palette.scorableReferenceCount,0);
});

test('equal count cannot conceal a missing designer-known source accent',()=>{
  const j=job([form('main','ink','#006600'),form('accent','ink','#ff0000')]);
  const m=evaluateDesignerPalette(j,result([ink('#006600'),ink('#0000ff')]));
  assert.equal(m.countExact,true);assert.equal(m.sourcePaletteMissing,true);assert.equal(m.unsafeSourceAuto,true);
  assert.equal(m.unsafeAuto,true);assert.deepEqual(m.sourcePalette.missingReferenceIds,['accent']);
  assert.equal(m.sourcePalette.recall,1/2);
});
test('wrong picked ink does not imply missing source; unknown source does not become false absence',()=>{
  const j=job([form('known','ink','#ff0000','#00ff00'),form('only-reference','ink',undefined,'#00ffff')]);
  const m=evaluateDesignerPalette(j,result([ink('#ff0000','#0000ff'),ink('#ffff00')]));
  assert.equal(m.palette.matches.length,0);assert.equal(m.sourcePalette.matches.length,1);
  assert.equal(m.sourcePalette.recall,1);assert.equal(m.sourcePaletteMissing,false);
  assert.equal(m.unsafeSourceAuto,false);
  const missing=evaluateDesignerPalette(job([form('only-reference','ink',undefined,'#00ffff')]),result([ink('#ff0000')]));
  assert.equal(missing.sourcePalette.recall,null);assert.equal(missing.unsafeSourceAuto,false);
});
test('source mismatch remains diagnostic on unverified data and manual estimates',()=>{
  const forms=[form('known','ink','#ff0000')];
  for(const m of [
    evaluateDesignerPalette(job(forms,{provenance:'studio-generated'}),result([ink('#0000ff')])),
    evaluateDesignerPalette(job(forms),result([ink('#0000ff')],{status:'manual',reviewCodes:['complex']})),
  ]) {
    assert.equal(m.sourcePalette.recall,0);assert.equal(m.unsafeSourceAuto,false);assert.equal(m.sourcePaletteMissing,false);
    assert.deepEqual(m.sourcePalette.missingReferenceIds,['known']);
  }
});

test('review-only reference with no supplied film list is unknown count, not zero forms',()=>{
 const j={...job([]),expectedSuitability:'review' as const};
 const m=evaluateDesignerPalette(j,result([ink('#ff0000')],{status:'manual',reviewCodes:['photo']}));
 assert.equal(m.referenceCount,null);assert.equal(m.physicalReferenceKnown,false);assert.equal(m.countError,null);assert.equal(m.safeManual,true);
 const a=evaluateDesignerPalette(j,result([ink('#ff0000')]));assert.equal(a.unsafeAuto,true);assert.equal(a.confidentlyWrongCount,false);
});
