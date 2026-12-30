import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {GlobalFonts} from '@napi-rs/canvas';
import {fileURLToPath} from 'node:url';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME,defaultScreenSettings} from '../../shared/screenSettings';
import {DEFAULT_TYPOGRAPHY,typographyFontFamily,type TypographyFontId} from '../../shared/textTypography';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {renderScreenProxy} from '../lib/export';
import {inspectScreenV5MixedAuthoredGroup} from '../lib/screenV5Vector';
import {calcScreenOrder,planScreenGroups,type ScreenGroupPlan} from '../../shared/screenPricing';
import type {Layer,Product,Project} from '../../shared/types';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';
const colors=['#7f4617','#804718','#235578','#f5c52a','#d73751','#ffffff'];
function setup(t:TestContext){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-mixed-authored-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:180,height:180,contour:[[0,0],[180,0],[180,180],[0,180]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:18,lengthCm:18,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01',screenPrinting:{enabled:true}};
 let serial=0;
 function svg(body:string,cx=90,cy=75):Layer{const file='12345678-4321-1234-5432-'+(++serial).toString().padStart(12,'0')+'.svg';
  fs.writeFileSync(path.join(dir,file),'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160">'+body+'</svg>');
  return {id:file,type:'image',pieceId:'front',file,cx,cy,width:100,height:50,rotation:0,visible:true,srcWidthPx:320,srcHeightPx:160};
 }
 const normal=()=>svg('<rect x="10" y="12" width="145" height="130" fill="'+colors[0]+'"/><rect x="162" y="12" width="145" height="130" fill="'+colors[2]+'"/>');
 const text=(color:string,id='text',o:Partial<Layer>={}):Layer=>({id,pieceId:'front',type:'text',text:'ЦВЕТ',color,cx:80,cy:90,width:65,height:18,rotation:-8,visible:true,typography:{...DEFAULT_TYPOGRAPHY},...o});
 const book=colors.map((hex,i)=>({name:'Test '+i,hex}));
 function job(layers:Layer[],fabricHex='#191919',maxForms=6):ScreenJob{
  const project:Project={id:'o',productId:'p',productVersion:1,color:fabricHex,size:'M',technique:SCREEN_NAME,screenPrinting:{},quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers};
  const b=layers.map(layerExtent),x0=Math.min(...b.map(x=>x.x0)),x1=Math.max(...b.map(x=>x.x1)),y0=Math.min(...b.map(x=>x.y0)),y1=Math.max(...b.map(x=>x.y1));
  const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:layers.map((_,i)=>i),layerIds:layers.map(l=>l.id),x0,x1,y0,y1,format:'А4',quantity:55,widthMm:x1-x0,heightMm:y1-y0,technology:'plastisol',effects:[],members:[]};
  return {dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'test',options:{technology:'plastisol',fabricHex,maxForms,book}};
 }
 const inspect=(j:ScreenJob,o:Parameters<typeof inspectScreenV5MixedAuthoredGroup>[4]={},f?:Parameters<typeof inspectScreenV5MixedAuthoredGroup>[5])=>inspectScreenV5MixedAuthoredGroup(j.product,j.project,j.plan,dir,o,f);
 return {dir,product,svg,normal,text,job,inspect,book};
}
test('mixed authored colors survive original-glyph and SVG replay; actual worker cap and price remain consistent',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const s=setup(t),vector=s.normal(),label=s.text(colors[1]);
 const before=fs.readFileSync(path.join(s.dir,vector.file!)),worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 for(const [fabric,cap] of [['#191919',6],['#ffffff',6],['#191919',3]] as const){
  const j=s.job([vector,label],fabric,cap),initial=await renderScreenProxy(s.product,j.project,j.plan,s.dir),d=await s.inspect(j);
  assert.ok(d);assert.deepEqual(d.paints.map(p=>p.sourceHex).sort(),colors.slice(0,3).sort());
  assert.deepEqual(await renderScreenProxy(s.product,j.project,j.plan,s.dir),initial);
  const a=await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(j);});
  assert.equal(a.analysis.formCountsUnconfirmed,undefined,JSON.stringify(a));assert.deepEqual(screenSourceInks(a.analysis.inks).map(c=>c.sourceHex).sort(),colors.slice(0,3).sort());
  const count=fabric==='#ffffff'?3:4;assert.equal(a.analysis.inks.length,count);
  const settings=defaultScreenSettings();settings.enabled=true;settings.book=s.book;settings.maxForms=cap;
  const planning=planScreenGroups(s.product,j.project,settings);assert.equal(planning.groups.length,1);const g=planning.groups[0];g.analysis=a.analysis;g.hasVisibleArtwork=a.visible;g.designKey=a.designKey;
  const price=calcScreenOrder([{id:j.project.id,product:s.product,project:j.project,planning}],DEFAULT_PRICING,settings).get(j.project.id)!;
  if(cap<count){assert.equal(price.price,null);assert.equal(price.screenGroups?.[0].formLimit?.estimatedForms,count);}
  else{assert.ok(price.price);assert.equal(price.screenGroups?.[0].forms,count);}
 }
 assert.deepEqual(fs.readFileSync(path.join(s.dir,vector.file!)),before);
});
test('mixed group local SVG references preserve exact native and actual composed proof and price',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const s=setup(t),literal=s.normal(),cloned=s.svg('<defs><rect id="a" x="10" y="12" width="145" height="130"/><rect id="b" x="162" y="12" width="145" height="130"/></defs><use href="#a" fill="'+colors[0]+'"/><use href="#b" fill="'+colors[2]+'"/>'),label=s.text(colors[1]);
 const before=fs.readFileSync(path.join(s.dir,cloned.file!));
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 const run=async(j:ScreenJob)=>{
  const a=await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(j);});
  const settings=defaultScreenSettings();settings.enabled=true;settings.book=s.book;settings.maxForms=j.options.maxForms;
  const planning=planScreenGroups(s.product,j.project,settings);assert.equal(planning.groups.length,1);const g=planning.groups[0];g.analysis=a.analysis;g.hasVisibleArtwork=a.visible;g.designKey=a.designKey;
  return {analysis:a.analysis,quote:calcScreenOrder([{id:j.project.id,product:s.product,project:j.project,planning}],DEFAULT_PRICING,settings).get(j.project.id)!};
 };
 for(const [fabric,cap] of [['#191919',6],['#ffffff',6],['#191919',3]] as const){
  const l=s.job([literal,label],fabric,cap),u=s.job([cloned,label],fabric,cap);
  assert.equal(await s.inspect(u),undefined);const e=await s.inspect(u,{localLeafUse:true});assert.ok(e);assert.deepEqual(e.paints.map(x=>x.sourceHex).sort(),colors.slice(0,3).sort());
  for(const size of [512,1024])assert.deepEqual(await renderScreenProxy(s.product,u.project,u.plan,s.dir,undefined,size),await renderScreenProxy(s.product,l.project,l.plan,s.dir,undefined,size));
  const a=await run(l),b=await run(u);assert.deepEqual(b.analysis,a.analysis);assert.equal(b.quote.price?.total,a.quote.price?.total);assert.deepEqual(b.quote.screenGroups?.[0].formLimit,a.quote.screenGroups?.[0].formLimit);
 }
 assert.deepEqual(fs.readFileSync(path.join(s.dir,cloned.file!)),before);
 assert.equal(await s.inspect(s.job([cloned,label]),{localLeafUse:true,maxRenderPixels:1000}),undefined);
 assert.equal(await s.inspect(s.job([cloned,{...label,cx:15}]),{localLeafUse:true}),undefined);
 const hidden=s.svg('<defs><rect id="a" width="320" height="160"/></defs><use href="#a" fill="#7f4617"/><use href="#a" fill="#235578"/>');
 const ext=s.svg('<use href="https://example.invalid/a.svg#a" fill="#235578"/>');
 for(const vector of [hidden,ext])assert.equal(await s.inspect(s.job([vector,label]),{localLeafUse:true}),undefined);
});
test('mixed literal proof respects both source-over orders and repeated colors, with actual font gamma',async t=>{
 const s=setup(t),vector=s.normal(),a=s.text(colors[1],'a',{cx:85,cy:118,typography:{...DEFAULT_TYPOGRAPHY,font:'serif',weight:'bold',italic:true}}),
  b=s.text(colors[3],'b',{cx:80,cy:48,rotation:13}),c=s.text(colors[0],'c',{cx:90,cy:145});
 for(const layers of [[vector,a,b,c],[a,vector,b,c],[a,b,c,vector]]){
  const j=s.job(layers),p=await s.inspect(j);assert.ok(p,JSON.stringify(layers));assert.deepEqual(p.paints.map(x=>x.sourceHex).sort(),[...new Set(colors.slice(0,4))].sort());
 }
 const j=s.job([vector,a]),onlyText={...j.plan,layerIds:[a.id],layerIndices:[1]},orig=await renderScreenProxy(s.product,j.project,onlyText,s.dir);
 const recolored={...j.project,layers:[vector,{...a,color:'#ffffff'}]},white=await renderScreenProxy(s.product,recolored,onlyText,s.dir);
 let maxDelta=0;for(let i=3;i<orig.rgba.length;i+=4)maxDelta=Math.max(maxDelta,Math.abs(orig.rgba[i]-white.rgba[i]));assert.ok(maxDelta>10);
 assert.ok(await s.inspect(j));
});
test('mixed proof rejects any weak, unsupported, cropped or unregistered paint and respects source hash',async t=>{
 const s=setup(t),label=s.text(colors[1]),vector=s.normal();
 const covered=s.svg('<rect width="320" height="160" fill="#235578"/>',80,90);
 const gradient=s.svg('<defs><linearGradient id="g"><stop offset="0" stop-color="#7f4617"/><stop offset="1" stop-color="#235578"/></linearGradient></defs><rect width="320" height="160" fill="url(#g)"/>');
 const partial=s.svg('<rect width="320" height="160" fill="#235578" opacity="0.5"/>');
 const fullyCovered=s.svg('<rect width="320" height="160" fill="#7f4617"/><rect width="320" height="160" fill="#235578"/>');
 const customId='custom:12345678-4321-1234-4321-123456789abc' as TypographyFontId,typography={...DEFAULT_TYPOGRAPHY,font:customId};
 const custom=s.text(colors[1],'custom',{typography});
 for(const layers of [[label,covered],[vector,s.text('#ffffff','blank',{text:'   '})],[gradient,label],[partial,label],[fullyCovered,label],
  [{...vector,srcWidthPx:319},label],[{...vector,file:'00112233-4321-1234-4321-123456789abc.png'},label],[vector,custom],[vector,{...label,cx:15}],
  [vector,{...label,typography:{...DEFAULT_TYPOGRAPHY,lineHeight:1000}}],[vector,label,s.normal()]]){
  assert.equal(await s.inspect(s.job(layers)),undefined,JSON.stringify(layers));
 }
 const cj=s.job([vector,custom]);assert.equal(await s.inspect(cj,{},()=>{}),undefined);
 const face=GlobalFonts.registerFromPath(fileURLToPath(new URL('../assets/fonts/DejaVuSans.ttf',import.meta.url)),typographyFontFamily(typography),{weight:'normal',style:'normal'});assert.ok(face);t.after(()=>GlobalFonts.remove(face));let calls=0;
 assert.ok(await s.inspect(cj,{},id=>{assert.equal(id,customId);calls++;}));assert.ok(calls>=2);
 const j=s.job([vector,label]);assert.equal(await s.inspect(j,{maxRenderPixels:1000}),undefined);
 j.plan.x0=j.plan.x1-1;assert.equal(await s.inspect(j),undefined);
 const race=s.job([vector,label]);const first=await s.inspect(race);assert.ok(first);const file=path.join(s.dir,vector.file!);
 const bytes=fs.readFileSync(file,'utf8');fs.writeFileSync(file,bytes.replace(colors[0],colors[3]));const changed=await s.inspect(race);assert.ok(changed);assert.notEqual(changed.sourceHash,first.sourceHash);
 // Update the source during actual custom-font rendering, after the strict
 // SVG digest was read. The final hash comparison must refuse authority.
 let replaced=false;assert.equal(await s.inspect(cj,{},()=>{if(!replaced){replaced=true;fs.writeFileSync(file,bytes);}}),undefined);assert.ok(replaced);
});
