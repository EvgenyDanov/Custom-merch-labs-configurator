import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {FIXED_SIZE} from '../../shared/productMode';
import {renderScreenProxy} from '../lib/export';
import {createHash} from 'node:crypto';
import {SCREEN_NAME,defaultScreenSettings} from '../../shared/screenSettings';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {calcScreenOrder,planScreenGroups} from '../../shared/screenPricing';
import {inspectV5VectorDocument} from '../lib/screenV5VectorDocument';
import {inspectScreenV5VectorGroup} from '../lib/screenV5Vector';
import type {Product,Project,Layer} from '../../shared/types';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';
const svg=(body:string)=>'<svg xmlns="http://www.w3.org/2000/svg" width="384" height="240" viewBox="0 0 384 240">'+body+'</svg>';
const raw=(b:string)=>Buffer.from(svg(b));
test('fractional SVG proof is opt-in, bounded to literal leaf paint and refuses weak or inherited opacity',()=>{
 const source=raw('<rect x="10" y="12" width="140" height="210" fill="#702b19" fill-opacity="0.66"/><ellipse cx="250" cy="120" rx="90" ry="80" fill="#74311d" opacity="0.83"/>');
 assert.throws(()=>inspectV5VectorDocument(source),/fractional-opacity/);
 const doc=inspectV5VectorDocument(source,{fractionalPaintOpacity:true});
 assert.equal(doc.fractionalPaintOpacity,true);
 assert.deepEqual(doc.paints.map(p=>p.sourceHex).sort(),['#702b19','#74311d']);
 assert.ok(doc.recolor(c=>c==='#702b19'?'#ffffff':'#000000').includes('fill-opacity="0.66"'));
 for(const b of [
  '<g opacity="0.8"><rect width="100" height="100" fill="#702b19"/></g>',
  '<g fill-opacity="0.8"><rect width="100" height="100" fill="#702b19"/></g>',
  '<rect width="100" height="100" fill="#702b19" opacity="0.5"/>',
  '<rect width="100" height="100" fill="#702b19" stroke="#74311d" stroke-opacity="0.4"/>',
  '<rect width="100" height="100" fill="#702b19" opacity="80%"/>',
 ])assert.throws(()=>inspectV5VectorDocument(raw(b),{fractionalPaintOpacity:true}),/fractional-opacity/);
 const hiddenFraction=inspectV5VectorDocument(raw('<rect width="100" height="100" fill="#702b19"/><rect display="none" width="100" height="100" fill="#74311d" opacity="0.85"/>'),{fractionalPaintOpacity:true});
 assert.equal(hiddenFraction.fractionalPaintOpacity,undefined);assert.deepEqual(hiddenFraction.paints.map(p=>p.sourceHex),['#702b19']);
 const translucentOccluder=inspectV5VectorDocument(raw('<rect x="20" y="20" width="100" height="100" fill="#702b19"/><rect width="200" height="200" fill="#74311d" opacity="0.85"/>'),{fractionalPaintOpacity:true});
 assert.equal(translucentOccluder.paints.find(p=>p.sourceHex==='#702b19')?.allCommandsCovered,false);
});

test('actual worker and quote use strongly surviving independent authored translucent SVG paints, not RGB overlap shades',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-fractional-svg-worker-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file='12345678-4321-1234-4321-123456789abc.svg';
 const book=['#702b19','#74311d','#274f8b','#b8a695','#286845'].map((hex,i)=>({name:'Test '+i,hex}));
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 async function run(body:string,fabric:string,maxForms=6,cx=195,rotation=17,mode:'apparel'|'flat'='apparel'){
  const source=raw(body);fs.writeFileSync(path.join(dir,file),source);
  const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
  const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',productMode:mode,sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,pieces:[piece],colors:[{name:'Cloth',hex:fabric,dark:fabric!=='#ffffff'}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01',screenPrinting:{enabled:true}};
  const layer:Layer={id:'img',pieceId:'front',type:'image',file,cx,cy:200,width:220,height:137.5,rotation,visible:true,srcWidthPx:384,srcHeightPx:240};
  const project:Project={id:'o',productId:'p',productVersion:1,color:fabric,size:FIXED_SIZE,technique:SCREEN_NAME,quantity:55,screenPrinting:{},safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[layer]};
  const settings=defaultScreenSettings();settings.enabled=true;settings.book=book;settings.maxForms=maxForms;
  const planning=planScreenGroups(product,project,settings),plan=planning.groups[0];
  const options:ScreenJob['options']={technology:'plastisol',fabricHex:fabric,maxForms,book};
  const job:ScreenJob={product,project,plan,dataDir:dir,uploadsDir:dir,fontManifest:null,geometryKey:'test-'+cx+'-'+rotation,options};
  const result=await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(job);});
  plan.analysis=result.analysis;plan.hasVisibleArtwork=result.visible;plan.designKey=result.designKey;
  const price=calcScreenOrder([{id:'o',product,project,planning}],DEFAULT_PRICING,settings).get('o')!;
  const proof=await inspectScreenV5VectorGroup(product,project,plan,dir,{maxSide:512,maxDiagnosticColors:8,maxRenderPixels:5_000_000,fractionalPaintOpacity:true});
  assert.deepEqual(fs.readFileSync(path.join(dir,file)),source);
  const proxy=await renderScreenProxy(product,project,plan,dir);
  return {analysis:result.analysis,price,proof,sha:createHash('sha256').update(proxy.rgba).digest('hex'),keys:screenSourceInks(result.analysis.inks).map(c=>c.sourceHex).sort()};
 }
 const two='<rect x="14" y="24" width="130" height="180" rx="7" fill="#702b19" fill-opacity="0.63"/><ellipse cx="286.5" cy="113.5" rx="72.5" ry="92.5" fill="#74311d" opacity="0.67"/>';
 for(const fabric of ['#ffffff','#191919'])for(const cap of [1,6,12]){
  const r=await run(two,fabric,cap,195,0);assert.equal(r.proof.reason,'accepted');
  assert.deepEqual(r.keys,['#702b19','#74311d']);assert.equal(r.analysis.formCountsUnconfirmed,undefined);
  assert.equal(r.analysis.inks.length,fabric==='#ffffff'?2:3);
  assert.equal(r.analysis.mode,'tonal');assert.match(r.analysis.reason??'',/растровое нанесение/);
  if(cap===1){assert.equal(r.price.price,null);assert.equal(r.price.screenGroups?.[0].formLimit?.estimatedForms,r.analysis.inks.length);}else assert.ok(r.price.price);
 }
 const overlap='<ellipse cx="106" cy="113" rx="83" ry="85" fill="#274f8b" opacity="0.86"/><rect x="125" y="60" width="150" height="158" fill="#b8a695" fill-opacity="0.72"/><rect x="295" y="30" width="70" height="166" fill="#286845" opacity="0.79"/>';
 const r=await run(overlap,'#ffffff');assert.equal(r.proof.reason,'accepted');assert.deepEqual(r.keys,['#274f8b','#286845','#b8a695']);assert.ok(r.price.price);
 const negatives=[
  '<rect x="10" y="10" width="170" height="220" fill="#702b19" opacity="0.4"/><rect x="198" y="10" width="170" height="220" fill="#74311d" opacity="0.85"/>',
  '<rect x="20" y="20" width="120" height="190" fill="#702b19" opacity="0.84"/><rect width="200" height="240" fill="#74311d"/><rect x="235" y="10" width="140" height="220" fill="#286845" opacity="0.85"/>',
  '<rect x="15" y="15" width="150" height="210" fill="#702b19" opacity="0.85"/><rect x="15" y="15" width="150" height="210" fill="#74311d" opacity="0.85"/><rect x="235" y="10" width="140" height="220" fill="#286845" opacity="0.85"/>',
  '<g opacity="0.8">'+two+'</g>',
 ];
 for(const b of negatives){const x=await run(b,'#ffffff',6,195,0);assert.notEqual(x.proof.reason,'accepted');assert.doesNotMatch(x.analysis.reason??'',/Прозрачность авторских элементов/);}
 const clipped=await run(two,'#ffffff',6,80,0);assert.equal(clipped.proof.reason,'clip-or-crop');assert.doesNotMatch(clipped.analysis.reason??'',/Прозрачность авторских элементов/);
 for(const body of [two,overlap])for(const fabric of ['#ffffff','#191919']){
  const a=await run(body,fabric,6,195,13,'apparel'),f=await run(body,fabric,6,195,13,'flat');
  assert.equal(f.proof.reason,'accepted');assert.equal(a.sha,f.sha);assert.deepEqual(a.analysis,f.analysis);assert.equal(a.price.price?.printTotal,f.price.price?.printTotal);
 }
 const cutFlat=await run(two,'#ffffff',6,80,0,'flat');assert.equal(cutFlat.proof.reason,'clip-or-crop');assert.doesNotMatch(cutFlat.analysis.reason??'',/Прозрачность авторских элементов/);
});
