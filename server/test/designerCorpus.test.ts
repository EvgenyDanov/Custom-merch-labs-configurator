import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCanvas } from '@napi-rs/canvas';
import { loadDesignerCorpus, readDesignerCorpusManifest, loadDesignerJob, type DesignerJob } from '../../deploy/lib/designerCorpus';

const base:DesignerJob={
  id:'sample',family:'sample',source:'source.png',provenance:'designer-approved',fabricHex:'#101010',
  technology:'plastisol',style:'spot',canvas:{width:2,height:1},expectedSuitability:'spot',
  physicalForms:[{id:'p1',role:'ink',referenceHex:'#ff0000',sourceHex:'#ee0800',
    mask:{path:'plate.png',encoding:'black-on-white',alphaBaked:false}}]
};
const png=(values:number[],w=2,h=1)=>{
  const c=createCanvas(w,h),ctx=c.getContext('2d'),img=ctx.createImageData(w,h);
  img.data.set(values);ctx.putImageData(img,0,0);
  return c.toBuffer('image/png');
};
async function fixture(fn:(root:string,j:DesignerJob,save:(jobs:unknown[])=>Promise<void>)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'designer-corpus-'));
  try{
    await writeFile(join(root,'source.png'),png([255,0,0,255,255,0,0,128]));
    await writeFile(join(root,'plate.png'),png([0,0,0,255,55,55,55,255]));
    const save=async(jobs:unknown[])=>writeFile(join(root,'manifest.json'),JSON.stringify({schemaVersion:1,jobs}));
    const j=structuredClone(base);
    await save([j]);
    await fn(root,j,save);
  }finally{await rm(root,{recursive:true,force:true});}
}

test('explicit forms and source alpha normalize physical coverage once',()=>fixture(async(root,j,save)=>{
  j.physicalForms.push(
    {id:'p2',role:'underbase-white',mask:{path:'plate.png',encoding:'black-on-white',alphaBaked:true}},
    {id:'p3',role:'top-white',mask:{path:'plate.png',encoding:'white-on-black',alphaBaked:true}},
    {id:'p4',role:'ink',mask:{path:'alpha.png',encoding:'alpha',alphaBaked:false}},
    {id:'p5',role:'ink',referenceHex:'#FFFFFD'});
  await writeFile(join(root,'alpha.png'),png([0,0,255,200,0,255,0,100]));
  await save([j]);
  const [loaded]=await loadDesignerCorpus(root,'manifest.json');
  assert.equal(loaded.job.provenance,'designer-approved');
  assert.equal(loaded.job.expectedSuitability,'spot');
  assert.deepEqual(loaded.forms.map(f=>f.coverage&&Array.from(f.coverage)),[[255,100],[255,200],[0,55],[200,50],undefined]);
  assert.equal(loaded.forms[0].form.referenceHex,'#ff0000');
  assert.equal(loaded.forms[0].form.sourceHex,'#ee0800');
  assert.equal(loaded.forms[4].form.referenceHex,'#fffffd');
  assert.equal(loaded.forms[0].maskSha256,loaded.forms[1].maskSha256);
  assert.match(loaded.sourceSha256,/^[a-f0-9]{64}$/);
}));
test('reject malformed schema, forms, provenance, technology and unbounded canvas',()=>fixture(async(root,j,save)=>{
  for (const bad of [
    {...j,provenance:'approved'},{...j,technology:'unknown'},{...j,extraField:true},
    {...j,canvas:{width:8192,height:8192}},
    {...j,physicalForms:[j.physicalForms[0],j.physicalForms[0]]},
    {...j,physicalForms:[{...j.physicalForms[0],role:'process'}]},
    {...j,physicalForms:[{...j.physicalForms[0],mask:{path:'plate.png',encoding:'alpha'}}]},
    {...j,physicalForms:[]},
    {...j,studio:{style:'auto',base:'auto',limit:33,cut:0,extra:false,key:'auto'}},
  ]){
    await save([bad]);
    await assert.rejects(readDesignerCorpusManifest(root,'manifest.json'));
  }
  await save([j,j]); await assert.rejects(readDesignerCorpusManifest(root,'manifest.json'),/duplicate job/);
}));
test('provenance and review are preserved, not converted from form count',()=>fixture(async(root,j,save)=>{
  j.expectedSuitability='review';j.provenance='studio-generated';j.style='process';
  j.physicalForms=[{id:'c',role:'process'}];
  j.studio={style:'process',base:'none',limit:4,cut:10,extra:false,key:'auto'};
  await save([j]);
  const [loaded]=await loadDesignerCorpus(root,'manifest.json');
  assert.deepEqual(loaded.job,j);
}));
test('exact alignment and mask encoding required',()=>fixture(async(root,j)=>{
  await writeFile(join(root,'plate.png'),png([0,0,0,255],1,1));
  await assert.rejects(loadDesignerJob(root,j),/unaligned/);
  await writeFile(join(root,'plate.png'),png([0,0,1,255,0,0,0,255]));
  await assert.rejects(loadDesignerJob(root,j),/opaque grayscale/);
  await writeFile(join(root,'plate.png'),png([0,0,0,128,255,255,255,255]));
  await assert.rejects(loadDesignerJob(root,j),/opaque grayscale/);
}));
test('paths must be explicit, relative and contained, with no unrelated discovery',()=>fixture(async(root,j,save)=>{
  await writeFile(join(root,'unrelated.png'),Buffer.from('bad data'));
  assert.equal((await loadDesignerCorpus(root,'manifest.json')).length,1);
  for(const source of ['../source.png','/etc/passwd','C:/source.png','C:\\source.png','./source.png','a//b']){
    await save([{...j,source}]);
    await assert.rejects(readDesignerCorpusManifest(root,'manifest.json'),/relative path/);
  }
  await save([j]); await assert.rejects(readDesignerCorpusManifest(root,join(root,'manifest.json')),/relative path/);
  const external=await mkdtemp(join(tmpdir(),'designer-outside-'));
  try{
    await writeFile(join(external,'outside.png'),png([0,0,0,255,0,0,0,255]));
    await symlink(join(external,'outside.png'),join(root,'escape.png'));
    await assert.rejects(loadDesignerJob(root,{...j,source:'escape.png'}),/escapes corpus root/);
  }finally{await rm(external,{recursive:true,force:true});}
}));
test('JPEG source allowed; masks never decoded as lossy JPEG',()=>fixture(async(root,j)=>{
  const c=createCanvas(2,1);const ctx=c.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,2,1);
  await writeFile(join(root,'source.jpg'),c.toBuffer('image/jpeg'));
  const loaded=await loadDesignerJob(root,{...j,source:'source.jpg'});
  assert.equal(loaded.source.width,2);assert.equal(loaded.source.rgba[7],255);
  j.physicalForms[0].mask!.path='source.jpg';
  await assert.rejects(loadDesignerJob(root,j),/must be PNG/);
}));
