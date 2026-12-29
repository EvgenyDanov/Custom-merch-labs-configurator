import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {GlobalFonts} from '@napi-rs/canvas';
import {inspectScreenV5TextGroup} from '../lib/screenV5TextGroup';
import {renderScreenProxy,screenGroupCrop} from '../lib/export';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {DEFAULT_TYPOGRAPHY,typographyFontFamily,type TypographyFontId} from '../../shared/textTypography';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import {layerExtent} from '../../shared/prints';
const text=(id:string,color:string,text:string,cx=60,cy=60,o:Partial<Layer>={}):Layer=>({id,pieceId:'front',type:'text',text,color,cx,cy,width:55,height:14,rotation:0,visible:true,typography:{...DEFAULT_TYPOGRAPHY},...o});
function fixture(t:TestContext,layers:Layer[],indices=layers.flatMap((l,i)=>l.visible?[i]:[])){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-text-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers};
 const b=indices.map(i=>layerExtent(layers[i]));const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:indices,layerIds:indices.map(i=>layers[i].id),x0:Math.min(...b.map(x=>x.x0)),y0:Math.min(...b.map(x=>x.y0)),x1:Math.max(...b.map(x=>x.x1)),y1:Math.max(...b.map(x=>x.y1)),format:'А4'};
 return {dir,product,project,plan};
}
function inspect(f:ReturnType<typeof fixture>,o?:Parameters<typeof inspectScreenV5TextGroup>[4],registerCustomFont?:Parameters<typeof inspectScreenV5TextGroup>[5]){return inspectScreenV5TextGroup(f.product,f.project,f.plan,f.dir,o,registerCustomFont);}
const sorted=(v:string[])=>[...v].sort();
test('single explicit white text is an authored paint on dark and white fabric',async t=>{
 const f=fixture(t,[text('a','#ffffff','БЕЛЫЙ')]);for(const color of ['#191919','#ffffff']){f.project.color=color;const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.observedSourceColors,['#ffffff']);assert.ok(r.paints[0].composed.purePairedPixels>0);assert.equal(r.canPrice,false);assert.equal(r.physicalInkCountCertified,false);}
});
test('multiple separate text layers with repeated letters and true colors, actual styled fonts and rotation',async t=>{
 const f=fixture(t,[text('a','#7f4617','ПЕРЕД',60,40,{rotation:17,typography:{...DEFAULT_TYPOGRAPHY,font:'serif',weight:'bold',italic:true}}),text('b','#F2E0C1','ДВА\nРЯДА',60,60,{width:35,height:22,typography:{...DEFAULT_TYPOGRAPHY,font:'mono',align:'left',letterSpacing:.2,lineHeight:1.6}}),text('c','#254c9f','МЕЛКО',65,80,{width:12,height:5}),text('d','#7f4617','СНИЗУ',60,95,{typography:undefined})]);
 const before=JSON.stringify([f.product,f.project,f.plan]);const raw=await renderScreenProxy(f.product,f.project,f.plan,f.dir);const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#254c9f','#7f4617','#f2e0c1']);assert.deepEqual(r.paints.find(p=>p.sourceHex==='#7f4617')?.layerIndices,[0,3]);assert.ok(r.paints.every(p=>p.composed.contributionMass>0));assert.equal(JSON.stringify([f.product,f.project,f.plan]),before);assert.deepEqual(await renderScreenProxy(f.product,f.project,f.plan,f.dir),raw);
});
test('partial text overlap preserves both paint sources; identical text AA fringe remains unresolved',async t=>{
 const f=fixture(t,[text('a','#ad3c2b','WIDE',48,60,{width:55,height:25}),text('b','#234c8b','WIDE',72,60,{width:55,height:25})]);const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#234c8b','#ad3c2b']);
 const g=fixture(t,[text('a','#ad3c2b','ИДЕНТИЧНО',60,60,{rotation:17,width:65,height:22}),text('b','#234c8b','ИДЕНТИЧНО',60,60,{rotation:17,width:65,height:22})]);const occluded=await inspect(g);assert.equal(occluded.reason,'unresolved-paints',JSON.stringify(occluded));assert.deepEqual(occluded.unresolvedSourceColors,['#ad3c2b']);assert.deepEqual(occluded.observedSourceColors,['#234c8b']);assert.equal(occluded.completeVisibilityWitness,false);assert.ok(occluded.paints[0].composed.maxContribution<127.5);
});
test('real safe-zone clipping and plan bounds: preserve surviving text color but never remove cut by sampling',async t=>{
 const f=fixture(t,[text('a','#9d512d','PART',20,60,{width:50}),text('b','#0e55b3','FULL',72,60,{width:30})]);assert.ok(screenGroupCrop(f.product,f.project,f.plan));const partial=await inspect(f);assert.equal(partial.reason,'accepted',JSON.stringify(partial));
 const g=fixture(t,[text('a','#9d512d','CUT',0,60,{width:4}),text('b','#0e55b3','FULL',72,60,{width:30})]);assert.ok(screenGroupCrop(g.product,g.project,g.plan));const erased=await inspect(g);assert.equal(erased.reason,'unresolved-paints',JSON.stringify(erased));assert.deepEqual(erased.unresolvedSourceColors,['#9d512d']);assert.deepEqual(erased.observedSourceColors,['#0e55b3']);
 const h=fixture(t,[text('a','#9d512d','CUT',30,60,{width:25}),text('b','#0e55b3','FULL',75,60,{width:25})]);h.plan.x0=60;const planCut=await inspect(h);assert.equal(planCut.reason,'unresolved-paints',JSON.stringify(planCut));assert.deepEqual(planCut.unresolvedSourceColors,['#9d512d']);
});
test('text group is scoped to the real plan, not unrelated hidden or visible layers',async t=>{
 const f=fixture(t,[text('a','#7c3131','NAME',60,50),text('b','#2d6323','HIDDEN',60,70,{visible:false}),{...text('c','#342d63','OUT',60,95),type:'image',file:'unrelated.svg'}],[0]);const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.observedSourceColors,['#7c3131']);
});
test('literal colors fully independent of press capacity and repeated authored hues',async t=>{
 const colors=['#abcdef','#654321','#eeccaa','#123456','#ffff00','#ff0000','#00ff00','#0000ff'];const f=fixture(t,colors.map((c,i)=>text('a'+i,c,'X',20+(i%4)*25,35+Math.floor(i/4)*30,{width:12,height:12})));const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),sorted(colors));assert.equal((await inspect(f,{maxDiagnosticColors:6})).reason,'diagnostic-work-budget');
});
test('custom font registration uses callback and validates actual registered family; missing or no-op callback refused',async t=>{
 const id='custom:12345678-4321-1234-4321-123456789abc' as TypographyFontId,tg={...DEFAULT_TYPOGRAPHY,font:id};const f=fixture(t,[text('a','#4422af','Кастом',60,60,{typography:tg})]);assert.equal((await inspect(f)).reason,'font-unavailable');assert.equal((await inspect(f,{},()=>{})).reason,'font-unavailable');
 let calls=0;const face=GlobalFonts.registerFromPath(fileURLToPath(new URL('../assets/fonts/DejaVuSans.ttf',import.meta.url)),typographyFontFamily(tg),{weight:'normal',style:'normal'});assert.ok(face);t.after(()=>GlobalFonts.remove(face));
 const r=await inspect(f,{},f=>{assert.equal(f,id);calls++;});assert.equal(r.reason,'accepted',JSON.stringify(r));assert.ok(calls>=2);
});
test('whitespace-only authored color and fully tiny source never silently become absent',async t=>{
 const f=fixture(t,[text('a','#ff0000','   ',60,40),text('b','#002255','REAL',60,60)]);const r=await inspect(f);assert.equal(r.reason,'unresolved-paints',JSON.stringify(r));assert.deepEqual(r.unresolvedSourceColors,['#ff0000']);assert.deepEqual(r.observedSourceColors,['#002255']);assert.equal(r.completeVisibilityWitness,false);
});
test('invalid text, source colors, plan, custom fallback and diagnostic budgets fail closed',async t=>{
 for(const c of ['#aaa','rgb(1,2,3)','bogus','',undefined]){const f=fixture(t,[text('a','#aabbcc','TEST',60,60,{color:c})]);assert.equal((await inspect(f)).reason,'invalid-color');}
 const f=fixture(t,[text('a','#aaaabb','TEST')]);assert.equal((await inspect(f,{maxRenderPixels:1000})).reason,'diagnostic-work-budget');
 const wrong=fixture(t,[text('a','#aaaabb','TEST',60,60,{type:'image',file:'foo.png'})]);assert.equal((await inspect(wrong)).reason,'unsupported-layer');
 const empty=fixture(t,[text('a','#aaaabb','')]);assert.equal((await inspect(empty)).reason,'unsupported-layer');
 const malformed=fixture(t,[text('a','#aaaabb','TEST',60,60,{typography:{...DEFAULT_TYPOGRAPHY,lineHeight:1000}})]);assert.equal((await inspect(malformed)).reason,'font-unavailable');
 f.plan.layerIds=['wrong'];assert.equal((await inspect(f)).reason,'unsupported-layer');f.plan.layerIds=['a'];f.plan.layerIndices=[0,0];assert.equal((await inspect(f)).reason,'invalid-plan');
});
test('native text AA depends on fill color; isolated original-color route still replays',async t=>{
 const f=fixture(t,[text('a','#7f4617','КРАСКА',60,60,{rotation:13})]);const original=await renderScreenProxy(f.product,f.project,f.plan,f.dir);const recolored={...f.project,layers:f.project.layers.map(l=>({...l,color:'#ffffff'}))};const white=await renderScreenProxy(f.product,recolored,f.plan,f.dir);let maxAlpha=0;for(let i=3;i<white.rgba.length;i+=4)maxAlpha=Math.max(maxAlpha,Math.abs(white.rgba[i]-original.rgba[i]));assert.ok(maxAlpha>10,`Expected real font antialias gamma difference, got ${maxAlpha}`);const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.ok(r.composedReplay!.maxAlphaError<2&&r.composedReplay!.maxPremultipliedError<2);
});
