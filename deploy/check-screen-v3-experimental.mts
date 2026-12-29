/** Offline-only V3 hypothesis experiment; not the constructor's quote path.
 * Run no arguments for the frozen synthetic corpus, or provide authorized
 * local artwork directory and optional --quick for crop512 only. */
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {makeBlindCorpus,blindOptions,type RGB,type Raster} from '../server/test/screenV2BlindCorpus';
import {analyzeScreenRgbaV2} from '../shared/screenAnalysisV2';
import {diagnoseScreenRgbaV3,experimentalV3References} from '../shared/screenAnalysisV3Experimental';
import {screenSourceInks,screenRgbToLab,screenDeltaE2000,type ScreenAnalysis,type ScreenAnalysisOptions} from '../shared/screenAnalysis';
const args=process.argv.slice(2),dir=args.find(x=>!x.startsWith('--')),quick=args.includes('--quick');
const hexRgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as [number,number,number];
function matched(expected:readonly RGB[],actual:ScreenAnalysis,tol:number){
  const labs=screenSourceInks(actual.inks).map(c=>screenRgbToLab(hexRgb(c.sourceHex))),dist=expected.map(c=>labs.map(l=>screenDeltaE2000(screenRgbToLab(c),l))),owners=Array(labs.length).fill(-1);
  function augment(i:number,seen:Set<number>):boolean{for(let j=0;j<labs.length;j++){if(seen.has(j)||dist[i][j]>tol)continue;seen.add(j);if(owners[j]<0||augment(owners[j],seen)){owners[j]=i;return true;}}return false;}
  for(let i=0;i<expected.length;i++)augment(i,new Set());return owners.filter(v=>v>=0).length;
}
const cases:{id:string,source:Raster,fabricHex:string,pigments?:readonly RGB[],forms?:{min:number,max:number},tolerance?:number}[]=[];
if(!dir){for(const c of await makeBlindCorpus())cases.push({id:c.id,source:c.source,fabricHex:c.fabricHex,pigments:c.pigments,forms:c.forms,tolerance:c.matchTolerance});}
else for(const filename of (await fs.readdir(dir)).filter(f=>/\.(?:png|jpe?g|webp)$/i.test(f)).sort()){
  const img=await loadImage(path.join(dir,filename)),src=createCanvas(img.width,img.height),cx=src.getContext('2d');cx.drawImage(img,0,0);
  const raw=cx.getImageData(0,0,img.width,img.height).data;let x0=img.width,y0=img.height,x1=0,y1=0;
  for(let y=0;y<img.height;y++)for(let x=0;x<img.width;x++)if(raw[(y*img.width+x)*4+3]){x0=Math.min(x,x0);x1=Math.max(x+1,x1);y0=Math.min(y,y0);y1=Math.max(y+1,y1);}
  if(x1<=x0||y1<=y0)continue;const sw=x1-x0,sh=y1-y0;
  for(const side of quick?[512]:[256,512,1024]){const k=side/Math.max(sw,sh),w=Math.max(1,Math.round(sw*k)),h=Math.max(1,Math.round(sh*k)),cv=createCanvas(w,h),c=cv.getContext('2d');c.drawImage(img,x0,y0,sw,sh,0,0,w,h);cases.push({id:`${path.parse(filename).name}/${side}`,source:{w,h,d:c.getImageData(0,0,w,h).data},fabricHex:'#ffffff'});}
}
const rows=[];
for(const c of cases){const o:ScreenAnalysisOptions={...blindOptions,fabricHex:c.fabricHex},before=createHash('sha256').update(c.source.d).digest('hex'),start=performance.now(),d=diagnoseScreenRgbaV3(c.source.d,c.source.w,c.source.h,o),ms=performance.now()-start;
 const base=analyzeScreenRgbaV2(c.source.d,c.source.w,c.source.h,o),proposal=experimentalV3References(d,o),p=c.pigments,expected=c.forms;
 const beforeMatched=p?matched(p,base,c.tolerance??8):undefined,afterMatched=p?matched(p,proposal,c.tolerance??8):undefined;
 const beforeCount=base.inks.length,afterCount=proposal.inks.length;
 const correctBefore=expected?beforeCount>=expected.min&&beforeCount<=expected.max&&(!p||beforeMatched===p.length):undefined;
 const correctAfter=expected?afterCount>=expected.min&&afterCount<=expected.max&&(!p||afterMatched===p.length):undefined;
 const row={id:c.id,decision:d.decision,ms:+ms.toFixed(2),beforeCount,afterCount,beforeMatched,afterMatched,correctBefore,correctAfter,basePhoto:base.reviewCodes?.includes('photo')??false,
  unconfirmed:!!proposal.formCountsUnconfirmed,mutated:before!==createHash('sha256').update(c.source.d).digest('hex'),proposed:screenSourceInks(proposal.inks).map(x=>x.sourceHex),
  simplexAmbiguous:d.simplex?.ambiguousDependent,localModes:d.localModes?.modes.map(m=>({rgb:m.rgb,kind:m.kind,abruptEdges:m.abruptEdges,supportedAxes:m.supportedAxes})),trials:d.trials.map(t=>({method:t.method,removed:t.removed,proposed:t.proposed,validation:t.validation.status,reason:t.validation.reason,baseline:t.validation.baseline,alternative:t.validation.alternative}))};
 rows.push(row);console.log(JSON.stringify(row));
}
console.error(JSON.stringify({cases:rows.length,trials:rows.reduce((n,r)=>n+r.trials.length,0),simplexAmbiguousCases:rows.filter(r=>r.simplexAmbiguous?.length).length,newLocalModeCases:rows.filter(r=>r.localModes?.length).length,validated:rows.filter(r=>r.decision==='validated-alternative').length,
 improved:rows.filter(r=>r.correctBefore===false&&r.correctAfter===true).length,regressed:rows.filter(r=>r.correctBefore===true&&r.correctAfter===false).length,
 lost:rows.filter(r=>r.beforeMatched!==undefined&&r.afterMatched!==undefined&&r.afterMatched<r.beforeMatched).length,mutated:rows.filter(r=>r.mutated).length,
 photoOverride:rows.filter(r=>r.basePhoto&&r.decision==='validated-alternative').length}));
