import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exactSourceSamplingProof,canTryExactSourceSampling} from '../lib/screenExactSampling';
import type {ScreenAnalysis} from '../../shared/screenAnalysis';
import type {ScreenJob} from '../lib/screenQuote';
const inks=['#ff0000','#00ff00'].map(hex=>({role:'ink' as const,sourceHex:hex,hex,name:hex,deltaE:0,matchPercent:100,coverage:50}));
const primary:ScreenAnalysis={status:'manual',inks,formCountsUnconfirmed:true,reviewCodes:['complex'],evidence:{modeledCoverage:99.1,independentSpots:inks.map(x=>x.sourceHex)}};
const near:ScreenAnalysis={status:'ok',inks};
const raw=new Uint8ClampedArray([255,0,0,255,0,255,0,255,0,0,255,0]);
const project={layers:[{type:'image',srcWidthPx:60,srcHeightPx:40,rotation:0,visible:true}]} as ScreenJob['project'];
test('only an exact, same source color palette confirms resampled edge uncertainty',()=>{
  assert.equal(exactSourceSamplingProof(primary,near,raw),true);
  const accent=raw.slice();accent[11]=255;
  assert.equal(exactSourceSamplingProof(primary,near,accent),false);
  assert.equal(exactSourceSamplingProof(primary,{...near,inks:inks.slice(0,1)},raw),false);
  assert.equal(exactSourceSamplingProof({...primary,continuousToneUnconfirmed:true},near,raw),false);
  assert.equal(exactSourceSamplingProof(primary,{...near,status:'manual'},raw),false);
});
test('exact source resampling requires one resolved small image, no photo/texture veto or arbitrary transform',()=>{
  assert.ok(canTryExactSourceSampling({project},512,512,primary));
  assert.ok(!canTryExactSourceSampling({project},48,512,primary));
  assert.ok(!canTryExactSourceSampling({project:{...project,layers:[...project.layers,...project.layers]}},512,512,primary));
  assert.ok(!canTryExactSourceSampling({project:{...project,layers:[{...project.layers[0],rotation:11}]}},512,512,primary));
  assert.ok(!canTryExactSourceSampling({project},512,512,{...primary,continuousToneUnconfirmed:true}));
  assert.ok(!canTryExactSourceSampling({project},512,512,{...primary,reviewCodes:['photo']}));
});
