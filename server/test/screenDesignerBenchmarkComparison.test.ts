import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('benchmark comparison treats a legacy photo-code palette as reference only, irrespective of optional flag',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-photo-metric-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=(name:string)=>path.join(dir,name);
 const common={cap:6,status:'manual',count:4,colors:['#111111','#808080','#bbbbbb','#ffffff'],codes:['photo'],ms:1};
 const oldReal={...common,confirmed:true,unconfirmed:false,physicalCountConfirmed:true,countCorrect:true,roleShapeCorrect:true,correctAuto:false,wrongConfirmed:false,wrongAuto:false};
 const newReal={...oldReal,confirmed:false,unconfirmed:true,rawFormCountsUnconfirmed:false,physicalCountConfirmed:false,countCorrect:false};
 const oldSynthetic={...common,expected:'review',confirmed:true,unconfirmed:false,physicalCountConfirmed:true,modelCorrect:false,autoCorrect:false,overCapCorrect:false,unsafeAuto:false,unsafeConfirmed:true,reviewSafe:false};
 const newSynthetic={...oldSynthetic,confirmed:false,unconfirmed:true,rawFormCountsUnconfirmed:false,physicalCountConfirmed:false,unsafeConfirmed:false,reviewSafe:true};
 const report=(real:object,synthetic:object)=>({corpusSha256:'test',fixtureSha256:'test',engineManifestSha:'same',rows:[
   {cohort:'real',id:'legacy-photo',sample:'actual512',sourceUnchanged:true,checks:[real]},
   {cohort:'synthetic',id:'review-photo',sample:'actual512',sourceUnchanged:true,checks:[synthetic]}
 ]});
 const baseline=JSON.stringify(report(oldReal,oldSynthetic)),candidate=JSON.stringify(report(newReal,newSynthetic));
 fs.writeFileSync(file('old.json'),baseline);fs.writeFileSync(file('new.json'),candidate);
 const cli=fileURLToPath(new URL('../../deploy/check-screen-designer-engine-compare.mts',import.meta.url));
 const result=spawnSync(process.execPath,['--import','tsx',cli,'--baseline='+file('old.json'),'--candidate='+file('new.json'),'--out='+file('compare.json'),'--strict'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const comparison=JSON.parse(fs.readFileSync(file('compare.json'),'utf8'));
 assert.deepEqual(comparison.diff,[]);
 assert.equal(comparison.aggregates['real:actual512:6'].modelBefore,0);
 assert.equal(comparison.aggregates['real:actual512:6'].modelAfter,0);
 assert.equal(comparison.aggregates['synthetic:actual512:6'].unsafeConfirmedBefore,0);
 assert.equal(comparison.aggregates['synthetic:actual512:6'].safeReviewBefore,1);
 assert.equal(fs.readFileSync(file('old.json'),'utf8'),baseline);
 assert.equal(fs.readFileSync(file('new.json'),'utf8'),candidate);
});
