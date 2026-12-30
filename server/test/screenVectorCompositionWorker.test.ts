import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Worker} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import {renderScreenProxy} from '../lib/export';
import {inspectScreenV5VectorComposition} from '../lib/screenV5Vector';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME,defaultScreenSettings} from '../../shared/screenSettings';
import {layerExtent} from '../../shared/prints';
import {calcScreenOrder,planScreenGroups,type ScreenGroupPlan} from '../../shared/screenPricing';
import type {Product,Project,Layer} from '../../shared/types';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';

test('Actual composed worker and price retain the same literal authored palette for flattened and separated SVG layers',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-svg-multi-proof-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:150,height:150,contour:[[0,0],[150,0],[150,150],[0,150]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:15,lengthCm:15,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01',screenPrinting:{enabled:true}};
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 let serial=0;
 const source=(content:string,rotation=17):Layer=>{const file='12345678-4321-1234-4321-'+(++serial).toString().padStart(12,'0')+'.svg';
  fs.writeFileSync(path.join(dir,file),'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160">'+content+'</svg>');
  return {id:file,pieceId:'front',type:'image',file,cx:75,cy:75,width:80,height:40,rotation,visible:true,srcWidthPx:320,srcHeightPx:160};
 };
 const testPalette=['#7f4617','#804718','#ffffff','#235578','#8a5112','#845026','#d13128','#d43435','#18694e','#e52f39','#b31f26','#d6d6d6','#767676','#959595','#a0a0a0','#3276a1','#3478a2','#f8c127','#c3375b'];
 const book=testPalette.map((hex,i)=>({name:'Test '+i,hex}));
 function job(layers:Layer[],fabricHex:string,maxForms=6,technology:'plastisol'|'water'='plastisol'){
  const project:Project={id:'o',productId:'p',productVersion:1,color:fabricHex,size:'M',technique:SCREEN_NAME,quantity:55,screenPrinting:{},safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers};
  const b=layers.map(layerExtent),x0=Math.min(...b.map(x=>x.x0)),x1=Math.max(...b.map(x=>x.x1)),y0=Math.min(...b.map(x=>x.y0)),y1=Math.max(...b.map(x=>x.y1));
  const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:layers.map((_,i)=>i),layerIds:layers.map(l=>l.id),x0,x1,y0,y1,format:'А4',quantity:55,widthMm:x1-x0,heightMm:y1-y0,technology,effects:[],members:[]};
  const options:ScreenJob['options']={technology,fabricHex,maxForms,book};
  return {product,project,plan,dataDir:dir,uploadsDir:dir,fontManifest:null,geometryKey:'test',options};
 }
 const run=async (j:ScreenJob)=>{
  const result=await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(j);});
  const proxy=await renderScreenProxy(product,j.project,j.plan,dir);
  const settings=defaultScreenSettings();settings.enabled=true;settings.book=book;settings.maxForms=j.options.maxForms;
  const planning=planScreenGroups(product,j.project,settings);assert.equal(planning.groups.length,1);const g=planning.groups[0];g.analysis=result.analysis;g.hasVisibleArtwork=result.visible;g.designKey=result.designKey;
  const price=calcScreenOrder([{id:j.project.id,product,project:j.project,planning}],DEFAULT_PRICING,settings).get(j.project.id)!;
  return {analysis:result.analysis,inks:screenSourceInks(result.analysis.inks).map(x=>x.sourceHex).sort(),forms:result.analysis.inks.length,sha:createHash('sha256').update(proxy.rgba).digest('hex'),price};
 };
 const near=['#7f4617','#804718','#ffffff'];
 const parts=['<rect x="8" y="10" width="145" height="140" fill="'+near[0]+'"/>','<rect x="162" y="10" width="145" height="140" fill="'+near[2]+'"/><path d="M 153 25 L 160 25 L 160 145 L 153 145 Z" fill="'+near[1]+'"/>'];
 for(const [fabric,maxForms] of [['#191919',6],['#ffffff',6],['#191919',2]] as const){
  const one=await run(job([source(parts.join(''))],fabric,maxForms)),many=await run(job(parts.map(x=>source(x)),fabric,maxForms));
  assert.equal(one.sha,many.sha);assert.deepEqual(many.inks,near.slice().sort());assert.deepEqual(one.inks,many.inks);assert.equal(many.forms,3);
  assert.equal(many.analysis.formCountsUnconfirmed,undefined);assert.equal(one.price.price?.total,many.price.price?.total);
  if(maxForms===2){assert.equal(many.price.price,null);assert.equal(many.price.screenGroups?.[0].formLimit?.estimatedForms,3);}else assert.ok(many.price.price);
 }
 // Authoring with independent local shape references must not invent a
 // third interpolation ink, suppress one of two close authored inks, or
 // change the shared physical price. Original bytes are never rewritten.
 const localParts=[
  '<defs><rect id="a" x="8" y="10" width="145" height="140"/></defs><use href="#a" fill="'+near[0]+'"/>',
  '<defs><rect id="b" x="162" y="10" width="145" height="140"/><path id="c" d="M 153 25 L 160 25 L 160 145 L 153 145 Z"/></defs><use href="#b" fill="'+near[2]+'"/><use href="#c" fill="'+near[1]+'"/>'];
 for(const [fabric,maxForms] of [['#191919',6],['#ffffff',6],['#191919',2]] as const){
  const literal=job(parts.map(x=>source(x)),fabric,maxForms),cloned=job(localParts.map(x=>source(x)),fabric,maxForms);
  const before=cloned.project.layers.map(l=>fs.readFileSync(path.join(dir,l.file!)));
  assert.equal(await inspectScreenV5VectorComposition(product,cloned.project,cloned.plan,dir),undefined);
  const evidence=await inspectScreenV5VectorComposition(product,cloned.project,cloned.plan,dir,{localLeafUse:true});
  assert.ok(evidence);assert.deepEqual(evidence.paints.map(x=>x.sourceHex).sort(),near.slice().sort());
  assert.equal(await inspectScreenV5VectorComposition(product,cloned.project,cloned.plan,dir,{localLeafUse:true,maxRenderPixels:1000}),undefined);
  for(const size of [512,1024])assert.deepEqual(await renderScreenProxy(product,cloned.project,cloned.plan,dir,undefined,size),await renderScreenProxy(product,literal.project,literal.plan,dir,undefined,size));
  const a=await run(literal),b=await run(cloned);assert.deepEqual(b.analysis,a.analysis);assert.equal(b.forms,3);assert.equal(b.price.price?.total,a.price.price?.total);
  assert.deepEqual(b.price.screenGroups?.[0].formLimit,a.price.screenGroups?.[0].formLimit);
  assert.deepEqual(cloned.project.layers.map(l=>fs.readFileSync(path.join(dir,l.file!))),before);
 }
 const badUse=source('<defs><rect id="a" width="320" height="160"/></defs><use href="#a" fill="#3276a1"/><use href="#a" fill="#f8c127"/>',0);
 const external=source('<use href="https://example.invalid/a.svg#a" fill="#3276a1"/>',0);
 for(const layers of [[badUse,source(parts[1],0)],[external,source(parts[0],0)],[{...source(localParts[0],0),cx:40},source(localParts[1],0)]]){
  const j=job(layers,'#191919');assert.equal(await inspectScreenV5VectorComposition(product,j.project,j.plan,dir,{localLeafUse:true}),undefined);
 }
 // Independent holdout: four SVGs with different literal curved geometry,
 // repeated swatch, and no inferred intermediate color.
 const a='<circle cx="48" cy="80" r="36" fill="#3276a1"/>',
  b='<ellipse cx="122" cy="80" rx="33" ry="48" fill="#3478a2"/>',
  c='<path d="M 163 16 L 220 80 L 163 146 Z" fill="#f8c127"/>',
  d='<rect x="236" y="22" width="65" height="115" rx="9" fill="#3276a1"/><circle cx="270" cy="82" r="17" fill="#c3375b"/>';
 const hold=[a,b,c,d].map(x=>source(x,0));
 const proof=await inspectScreenV5VectorComposition(product,job(hold,'#191919').project,job(hold,'#191919').plan,dir);
 assert.ok(proof);assert.deepEqual(proof.paints.map(x=>x.sourceHex).sort(),['#3276a1','#3478a2','#f8c127','#c3375b'].sort());
 const x=await run(job(hold,'#191919'));assert.deepEqual(x.inks,['#3276a1','#3478a2','#f8c127','#c3375b'].sort());assert.equal(x.forms,5);assert.ok(x.price.price);
 // Reject covered, clipped and potentially tonal/embedded paint rather than
 // converting their registered literal declarations into new physical forms.
 const negatives:Layer[][]=[
  [source('<rect width="320" height="160" fill="#3276a1"/>'),source('<rect width="320" height="160" fill="#f8c127"/>')],
  [source('<rect width="320" height="160" fill="#3276a1"/>'),source('<rect x="200" width="120" height="160" fill="#3478a2"/>'),source('<rect x="200" width="120" height="160" fill="#f8c127"/>')],
  [source(a),source('<defs><linearGradient id="g"><stop offset="0" stop-color="#3276a1"/><stop offset="1" stop-color="#f8c127"/></linearGradient></defs><rect width="320" height="160" fill="url(#g)"/>')],
  [source(a),source('<rect width="320" height="160" fill="#f8c127" opacity="0.5"/>')],
  [source(a),{...source(b),srcWidthPx:319}],
 ];
 for(const layers of negatives){const j=job(layers,'#191919');assert.equal(await inspectScreenV5VectorComposition(product,j.project,j.plan,dir),undefined);}
 const j=job([source(a,0),source(b,0)],'#191919');j.plan.x1=j.plan.x0+0.5;assert.equal(await inspectScreenV5VectorComposition(product,j.project,j.plan,dir),undefined);
 const partialCrop=job([{...source(a,0),cx:40},source(b,0)],'#191919');
 assert.equal(await inspectScreenV5VectorComposition(product,partialCrop.project,partialCrop.plan,dir),undefined,'safe-margin crop stays on old estimator even when both paints survive');
 const omittedEdge=job([source(a,0),source(b,0)],'#191919');omittedEdge.plan.x0+=1;
 assert.equal(await inspectScreenV5VectorComposition(product,omittedEdge.project,omittedEdge.plan,dir),undefined,'partial group-frame crop never gets positive proof');
 assert.equal(await inspectScreenV5VectorComposition(product,job(hold,'#191919').project,job(hold,'#191919').plan,dir,{maxRenderPixels:1000}),undefined);
});
