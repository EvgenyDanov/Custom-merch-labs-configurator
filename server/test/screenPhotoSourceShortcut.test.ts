import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {analyzeScreenRgba} from '../../shared/screenAnalysis';
import {analyzeScreenRgbaV2,diagnoseScreenRgbaV2,type V2InferenceMemo,type V2RegionalStage} from '../../shared/screenAnalysisV2';
import {extractV2Regions,type V2Regions} from '../../shared/screenV2Regions';
import {screenV2Suitability,type V2SuitabilityPrepared} from '../../shared/screenV2Suitability';
import {makeBlindCorpus,blindOptions} from './screenV2BlindCorpus';

const digest=(bytes:Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(Buffer.from(bytes)).digest('hex');

test('nonoverflow legacy-photo source with >12 moderate colors skips reconstruction only for the identical final photo review',async()=>{
 const fixture=(await makeBlindCorpus()).find(c=>c.id==='continuum-1');assert.ok(fixture);
 const {w,h,d}=fixture.source,options={...blindOptions,fabricHex:fixture.fabricHex},before=digest(d);
 const moderate=new Set<number>();for(let i=0;i<d.length;i+=4)if(d[i+3]>=96)moderate.add(d[i]*65536+d[i+1]*256+d[i+2]);assert.ok(moderate.size>12);
 const legacy=analyzeScreenRgba(d,w,h,options);assert.ok(legacy.reviewCodes?.includes('photo'));
 let regions:V2Regions|undefined,stage:V2RegionalStage|undefined,regionBuilds=0,stageBuilds=0;
 const memo:V2InferenceMemo={regions:build=>{if(!regions){regions=build();regionBuilds++;}return regions;},regional:build=>{if(!stage){stage=build();stageBuilds++;}return stage;},density:build=>build()};
 const result=analyzeScreenRgbaV2(d,w,h,options,memo);
 assert.equal(result.status,'manual');assert.equal(result.formCountsUnconfirmed,true);assert.ok(result.reviewCodes?.includes('photo'));assert.ok(!result.reviewCodes?.includes('form-limit'));
 assert.equal(regionBuilds,1);assert.equal(regions?.overflow,false);assert.equal(stageBuilds,0,'only positively established photo review may bypass reconstruction');
 const diagnostic=diagnoseScreenRgbaV2(d,w,h,options,undefined,memo,false);
 assert.equal(stageBuilds,1);assert.ok(diagnostic.reconstruction&&diagnostic.regional);
 assert.equal(JSON.stringify(result),JSON.stringify(diagnostic.analysis));
 const alternate={...options,maxForms:2};
 assert.deepEqual(analyzeScreenRgbaV2(d,w,h,alternate,memo),diagnoseScreenRgbaV2(d,w,h,alternate,undefined,memo,false).analysis);
 assert.equal(regionBuilds,1);assert.equal(stageBuilds,1);assert.equal(digest(d),before);
});

function coloredFields(noisy:boolean){
 const w=192,h=128,d=new Uint8ClampedArray(w*h*4),palette=[[34,76,151],[204,72,48],[80,166,96]];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const rgb=palette[Math.floor(x/64)],noise=noisy?[x%3-1,y%3-1,(x+y)%3-1]:[0,0,0];
  d.set([...rgb.map((v,k)=>v+noise[k]),255],4*(y*w+x));
 }
 return {w,h,d,regions:extractV2Regions(d,w,h)};
}
const badModel={accepted:false,palette:[],modeledCoverage:0,p95Error:100};
function goodModel(regions:V2Regions){return {accepted:true,palette:regions.candidates.map(c=>({rgb:c.rgb,weight:c.weight,protected:c.protected})),modeledCoverage:99.6,p95Error:3};}

test('nonphoto source-only metrics resolve later actual reconstruction exactly, retaining graphic certificate and uncertainty',()=>{
 const {w,h,d,regions}=coloredFields(true),good=goodModel(regions),prepared:V2SuitabilityPrepared={};
 const early=screenV2Suitability(d,w,h,regions,badModel,prepared);
 assert.notEqual(early.kind,'photo');assert.ok(prepared.resolve,'model-independent source metrics retained for a negative photo probe');
 assert.deepEqual(prepared.resolve!(badModel),screenV2Suitability(d,w,h,regions,badModel));
 assert.deepEqual(prepared.resolve!(good),screenV2Suitability(d,w,h,regions,good));
 assert.equal(prepared.resolve!(good).kind,'graphic');
 const inadequate={...good,p95Error:12};assert.deepEqual(prepared.resolve!(inadequate),screenV2Suitability(d,w,h,regions,inadequate));
});

test('exact-literal source does not expose a resolver bypassing reconstruction-dependent graphic shortcut',()=>{
 const {w,h,d,regions}=coloredFields(false),good=goodModel(regions),prepared:V2SuitabilityPrepared={};
 assert.ok(regions.candidates.length>=3);
 const early=screenV2Suitability(d,w,h,regions,badModel,prepared);
 assert.notEqual(early.kind,'photo');assert.equal(prepared.resolve,undefined);
 const certified=screenV2Suitability(d,w,h,regions,good);assert.equal(certified.kind,'graphic');assert.match(certified.reason,/отдельные исходные цвета/);
});
