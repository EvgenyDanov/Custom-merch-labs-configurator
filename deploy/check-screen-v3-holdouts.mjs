/** Run the *unchanged* frozen V2 holdouts through V3 shadow evaluation.
 * Any validated V3 alternative is explicitly manual/unconfirmed, never a
 * production quote. Existing V2 outputs otherwise remain byte-equivalent. */
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
const temp=mkdtempSync(path.join(os.tmpdir(),'cml-v3-shadow-'));
const moduleUrl=name=>JSON.stringify(new URL('../shared/'+name,import.meta.url).href);
try{
 const dir=path.join(temp,'shared');mkdirSync(dir);
 writeFileSync(path.join(temp,'package.json'),'{}');
 writeFileSync(path.join(dir,'screenAnalysis.ts'),`export * from ${moduleUrl('screenAnalysis.ts')};\n`);
 writeFileSync(path.join(dir,'screenAnalysisV2.ts'),`import {diagnoseScreenRgbaV3,experimentalV3References} from ${moduleUrl('screenAnalysisV3Experimental.ts')};\nimport {analyzeScreenRgbaV2 as v2} from ${moduleUrl('screenAnalysisV2.ts')};\nimport type {ScreenAnalysisOptions} from ${moduleUrl('screenAnalysis.ts')};\nexport function analyzeScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions){const d=diagnoseScreenRgbaV3(data,w,h,options);if(d.trials.length||d.localModes?.modes.length||d.simplex?.ambiguousDependent.length)console.error(JSON.stringify({w,h,decision:d.decision,localModes:d.localModes?.modes.length,simplex:d.simplex?.ambiguousDependent.length,trials:d.trials.map(t=>({removed:t.removed,proposed:t.proposed,status:t.validation.status,reason:t.validation.reason}))}));return d.decision==='validated-alternative'?experimentalV3References(d,options):v2(data,w,h,options);}\n`);
 const scripts=['check-screen-v2-next-holdout.mts','check-screen-v2-next-fresh.mts'];let error=0;
 for(const name of scripts){const script=new URL('./'+name,import.meta.url);const {fileURLToPath}=await import('node:url');const r=spawnSync(process.execPath,['--import','tsx',fileURLToPath(script),'--engine-root='+temp,...process.argv.slice(2)],{stdio:'inherit'});if(r.error)throw r.error;if(r.status!==0)error=1;}
 process.exitCode=error;
}finally{rmSync(temp,{recursive:true,force:true});}
