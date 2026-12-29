/** Self-contained synthetic registered paired-corpus control, not real designer
 * or customer artwork. Creates only a temporary directory, validates the CLI,
 * deletes it. No network. */
import assert from 'node:assert/strict';import {createCanvas} from '@napi-rs/canvas';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import type {DesignerManifest,DesignerJob,DesignerForm} from './lib/designerCorpus';
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'cml-designer-demo-'));const w=120,h=80;
const png=async(filename:string,paint:(x:number,y:number)=>readonly number[],width=w,height=h)=>{const cv=createCanvas(width,height),c=cv.getContext('2d'),im=c.createImageData(width,height);for(let y=0;y<height;y++)for(let x=0;x<width;x++)im.data.set(paint(x,y),4*(y*width+x));c.putImageData(im,0,0);await fs.writeFile(path.join(tmp,filename),cv.toBuffer('image/png'));};
const shades=[[229,35,48],[38,125,179],[255,255,255]];const inside=(x:number,y:number)=>x>=10&&x<110&&y>=10&&y<70;
function stripe(x:number){return x<44?0:x<77?1:2;}
const jobs:DesignerJob[]=[];
try{
 for(const fabricHex of ['#ffffff','#191919']){
  const id=fabricHex==='#ffffff'?'synthetic-white':'synthetic-dark',source=id+'-source.png';
  await png(source,(x,y)=>inside(x,y)?[...shades[stripe(x)],255]:[10,40,90,0]);
  const forms:DesignerForm[]=[];
  for(let i=0;i<3;i++){
   const src='#'+shades[i].map(n=>n.toString(16).padStart(2,'0')).join('');const combined=i===2&&fabricHex!=='#ffffff',mask=id+`-mask${i}.png`;
   await png(mask,(x,y)=>{const a=inside(x,y)&&(combined||stripe(x)===i)?0:255;return [a,a,a,255]});
   forms.push({id:`plate${i}`,role:combined?'underbase-white':i===2?'top-white':'ink',sourceHex:src,mask:{path:mask,encoding:'black-on-white',alphaBaked:true}});
  }
  // Test fixture simulates a fully mapped designer-approved pair; it is NOT
  // evidence about the user's production artworks or a designer approval.
  jobs.push({id,family:id,source,provenance:'designer-approved',fabricHex,technology:'plastisol',style:'spot',canvas:{width:w,height:h},expectedSuitability:'spot',physicalForms:forms});
 }
 // Independent V3 density control to exercise the actual digital-to-film
 // diagnostic pipeline. It remains UNVERIFIED as a physical print reference.
 const ds=512,levels=[255,225,199,171,141,100],pigments=[[204,83,49],[27,78,188]],alpha=(x:number,y:number)=>levels[(Math.floor(x/8)+2*Math.floor(y/8))%6];
 await png('synthetic-density-source.png',(x,y)=>{const a=alpha(x,y),c=pigments[x<ds/2?0:1];return [...c.map(v=>Math.round(v*(.15+.85*a/255))),a];},ds,ds);
 const densityForms:DesignerForm[]=[];
 for(let i=0;i<2;i++){const mask=`synthetic-density-mask${i}.png`;await png(mask,(x,y)=>{const v=(x<ds/2?0:1)===i?255-alpha(x,y):255;return [v,v,v,255];},ds,ds);densityForms.push({id:`parent${i}`,role:'ink',sourceHex:'#'+pigments[i].map(v=>v.toString(16).padStart(2,'0')).join(''),mask:{path:mask,encoding:'black-on-white',alphaBaked:true}});}
 jobs.push({id:'synthetic-density',family:'synthetic-density',source:'synthetic-density-source.png',provenance:'unverified',fabricHex:'#ffffff',technology:'plastisol',style:'spot',canvas:{width:ds,height:ds},physicalForms:densityForms});
 const manifest:DesignerManifest={schemaVersion:1,jobs};await fs.writeFile(path.join(tmp,'manifest.json'),JSON.stringify(manifest));
 const script=fileURLToPath(new URL('./check-screen-designer-corpus.mts',import.meta.url));
 const r=spawnSync(process.execPath,['--import','tsx',script,tmp,'manifest.json','--strict','--all-samples'],{encoding:'utf8',maxBuffer:15*1024*1024});
 if(r.status!==0)throw Error(`CLI failed (${r.status}): ${r.stderr}\n${r.stdout.slice(-6000)}`);
 const rows=r.stdout.split(/\r?\n/).filter(Boolean).map(l=>JSON.parse(l)),end=rows.find(x=>x.type==='summary');assert.equal(end.loadedJobs,3);assert.equal(end.excludedJobs.length,0);
 const v2=end.summary.v2.approvedOrdinarySpot;assert.equal(v2.cases,2);assert.equal(v2.exactCount,2);assert.equal(v2.unsafeAuto,0);assert.equal(v2.matchedReferenceColors,6);
 const refs=rows.filter(x=>x.type==='reference');assert.equal(refs.length,3);assert.ok(refs.every(x=>x.forms.every((f:any)=>f.maskSha256)));
 const density=rows.find(x=>x.type==='result'&&x.jobId==='synthetic-density'&&x.engine==='v3-shadow'&&x.sample==='canonical512');
 assert.ok(density,'density row exists');assert.equal(density.status,'manual');assert.equal(density.metrics.approved,false);assert.equal(density.v3Decision,'validated-alternative',JSON.stringify(density));assert.equal(density.metrics.estimateCount,2);assert.equal(density.maskDiagnostics.filter((m:any)=>m.comparison.status==='compared'&&m.comparison.productionComparable===false).length,2);
 console.log(JSON.stringify({fixture:'synthetic only',resultRows:rows.filter(x=>x.type==='result').length,summary:end.summary}));
 // Deliberately break registration; CLI must exclude and fail strict rather
 // than invent/resize a designer form.
 jobs[0].canvas.width=w-1;await fs.writeFile(path.join(tmp,'invalid.json'),JSON.stringify(manifest));
 const bad=spawnSync(process.execPath,['--import','tsx',script,tmp,'invalid.json','--strict'],{encoding:'utf8',maxBuffer:15*1024*1024});assert.notEqual(bad.status,0);assert.match(bad.stdout,/"type":"excluded"/);
 console.log('PASS: CLI paired source/masks, physical combined white, all sample variants, strict rejects bad alignment.');
}finally{await fs.rm(tmp,{recursive:true,force:true});}
