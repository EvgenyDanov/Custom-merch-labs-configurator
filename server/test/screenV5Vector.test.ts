import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {inspectScreenV5VectorGroup} from '../lib/screenV5Vector';
import {inspectV5VectorDocument} from '../lib/screenV5VectorDocument';
import {renderScreenProxy,screenGroupCrop} from '../lib/export';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import {layerExtent} from '../../shared/prints';
const file='12345678-4321-1234-4321-123456789abc.svg';
const svg=(body:string,w=320,h=160,root='')=>`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" ${root}>${body}</svg>`;
const rect=(x:number,y:number,w:number,h:number,fill:string)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
function fixture(t:TestContext,text:string,placement:Partial<Layer>={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-vector-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const bytes=Buffer.from(text);fs.writeFileSync(path.join(dir,file),bytes);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:80,height:40,rotation:0,visible:true,...placement};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};return {dir,bytes,product,project,plan,l};
}
const three=svg(rect(8,10,145,140,'#935922')+rect(162,10,145,140,'#fff')+'<path d="M 153 25 L 160 25 L 160 145 L 153 145 Z" fill="#235578"/>');
async function inspect(f:ReturnType<typeof fixture>,options?:Parameters<typeof inspectScreenV5VectorGroup>[4]){return inspectScreenV5VectorGroup(f.product,f.project,f.plan,f.dir,options);}
function sorted(a:string[]){return [...a].sort();}
test('actual composed SVG discovers three authored fills, including white and small accent, with source unchanged',async t=>{
 const f=fixture(t,three,{rotation:17,srcWidthPx:320,srcHeightPx:160});const before=JSON.stringify([f.product,f.project,f.plan]);const raw=await renderScreenProxy(f.product,f.project,f.plan,f.dir);
 const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.equal(r.completeVisibilityWitness,true);assert.deepEqual(sorted(r.observedSourceColors),['#235578','#935922','#ffffff']);assert.ok(r.paints.every(p=>p.native.purePairedPixels&&p.composed.purePairedPixels));assert.equal(r.physicalInkCountCertified,false);assert.equal(r.canPrice,false);assert.equal(r.sourceHash,createHash('sha256').update(f.bytes).digest('hex'));assert.deepEqual(fs.readFileSync(path.join(f.dir,file)),f.bytes);assert.equal(JSON.stringify([f.product,f.project,f.plan]),before);assert.deepEqual(await renderScreenProxy(f.product,f.project,f.plan,f.dir),raw);
});
test('literal colors, nested groups, inherited fills and strokes, safe inline style overrides',async t=>{
 const f=fixture(t,svg('<g fill="#a84" stroke="rgb(30,50,180)" stroke-width="3" transform="translate(10 5)"><rect x="15" y="10" width="100" height="80"/><path d="M 120 10 Q 240 130 260 40 Z" style="fill:#F0E3CA;stroke-width:6"/><line x1="160" y1="15" x2="160" y2="125" style="stroke:#ffffff;stroke-width:2"/></g><g display="none"><rect width="50" height="50" fill="red"/></g>'));
 const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#1e32b4','#aa8844','#f0e3ca','#ffffff']);assert.ok(!r.observedSourceColors.includes('#ff0000'));
});
test('hidden visibility inherited with visible child override; zero-alpha paints are excluded only by author state',async t=>{
 const r=await inspect(fixture(t,svg('<g visibility="hidden">'+rect(0,0,50,50,'red')+'<rect x="60" y="0" width="50" height="50" fill="green" visibility="visible"/></g><rect x="120" y="0" width="60" height="50" fill="#444" fill-opacity="0" stroke="blue" stroke-width="5"/><g opacity="0">'+rect(190,0,50,50,'orange')+'</g>')));
 assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#0000ff','#008000']);
});
test('opaque white background is not knocked out, even when it fills entire viewport',async t=>{
 const r=await inspect(fixture(t,svg(rect(0,0,320,160,'white')+rect(50,20,220,120,'#f3d9b8'))));assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#f3d9b8','#ffffff']);assert.equal(r.paints.find(p=>p.sourceHex==='#ffffff')?.firstRectangleHypothesis,true);
});
test('a strictly contained rectangular paint is provably covered, unlike uncertain subpixel path',async t=>{
 const r=await inspect(fixture(t,svg(rect(70,50,60,30,'red')+rect(60,40,80,50,'blue')+rect(170,30,70,100,'#dedede'))));assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.provenCoveredSourceColors,['#ff0000']);assert.deepEqual(sorted(r.observedSourceColors),['#0000ff','#dedede']);
 const f=fixture(t,svg('<path d="M 72 52 L 100 52 L 90 75 Z" fill="red"/>'+rect(60,40,80,50,'blue')+rect(170,30,70,100,'#dedede')));const hidden=await inspect(f);assert.equal(hidden.reason,'unresolved-paints',JSON.stringify(hidden));assert.deepEqual(hidden.unresolvedSourceColors,['#ff0000']);assert.equal(hidden.completeVisibilityWitness,false);
});
test('real safe-margin crop: partially clipped artwork retains source paint, fully clipped becomes unresolved',async t=>{
 const source=svg(rect(0,0,145,160,'#ae512a')+rect(150,0,170,160,'#225680'));
 const f=fixture(t,source,{cx:30,cy:60});assert.ok(screenGroupCrop(f.product,f.project,f.plan));const partial=await inspect(f);assert.equal(partial.reason,'accepted',JSON.stringify(partial));assert.deepEqual(sorted(partial.observedSourceColors),['#225680','#ae512a']);
 const g=fixture(t,source,{cx:0,cy:60});assert.ok(screenGroupCrop(g.product,g.project,g.plan));const hidden=await inspect(g);assert.equal(hidden.reason,'unresolved-paints',JSON.stringify(hidden));assert.equal(hidden.cropApplied,true);assert.deepEqual(hidden.unresolvedSourceColors,['#ae512a']);assert.deepEqual(hidden.observedSourceColors,['#225680']);
});
test('a very thin distinct region is not silently discarded even if no exact pure proxy pixels',async t=>{
 const r=await inspect(fixture(t,svg(rect(0,0,320,160,'#203d66')+'<path d="M 15 13 L 300 142" fill="none" stroke="#d62b35" stroke-width="0.6"/>'),{rotation:17}));assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#203d66','#d62b35']);assert.ok(r.paints.find(p=>p.sourceHex==='#d62b35')!.composed.positivePixels>0);
});
test('malformed SVG and unbounded paths fail before native renderer',()=>{
 for(const source of [svg('<path d="M 0 0 L 50"/>'),svg('<path d="M 900000 900000 l 900000 900000"/>'),svg('<path d="M 0 0 A 3 3 0 6 0 10 10"/>'),svg('<rect width="50" width="20" height="20"/>'),svg('<g><rect width="50" height="50"/></svg>'),svg('<g transform="scale(1000)"><g transform="scale(1000)">'+rect(0,0,10,10,'black')+'</g></g>'),svg('<rect width="50" height="50" opacity="0.5"/>'),svg('<rect width="50" height="50" style="fill:red!important"/>'),svg('<svg width="30" height="30"/>'),svg('<rect width="1e1000" height="30"/>')])assert.throws(()=>inspectV5VectorDocument(Buffer.from(source)),source);
});
test('unsupported resource, executable, CSS and XML constructs fail closed',async t=>{
 for(const body of ['<defs><linearGradient id="g"/></defs>'+rect(0,0,100,100,'url(#g)'),'<image href="https://example.test/x"/>','<script>alert(1)</script>','<text>hello</text>','<use href="#shape"/>','<rect width="80" height="20" filter="url(#f)"/>','<rect width="80" height="20" class="foo"/>','<rect width="80" height="20" onclick="alert(1)"/>','<rect width="80" height="20" style="fill:red;transform:scale(2)"/>','<rect width="80" height="20" fill="currentColor"/>','<g opacity="0.5">'+rect(0,0,80,20,'red')+'</g>','<!DOCTYPE x [<!ENTITY z SYSTEM "file:///x">]>','<rect width="80" height="20" fill="&z;"/>']){
  const r=await inspect(fixture(t,svg(body)));assert.equal(r.reason,'unsupported-vector',body+' '+JSON.stringify(r));assert.deepEqual(r.paints,[]);assert.equal(r.canPrice,false);
 }
});
test('single source, upload containment, metadata checks, bounded actual render work',async t=>{
 const f=fixture(t,three);const {dir,product,project,plan,l}=f;
 const m=await inspectScreenV5VectorGroup(product,{...project,layers:[l,{...l,id:'extra'}]},plan,dir);assert.equal(m.reason,'multi-layer');
 const p=await inspectScreenV5VectorGroup(product,{...project,layers:[{...l,file:'../'+file}]},plan,dir);assert.equal(p.reason,'unsupported-layer');
 const d=await inspectScreenV5VectorGroup(product,{...project,layers:[{...l,srcWidthPx:1}]},plan,dir);assert.equal(d.reason,'dimension-mismatch');
 assert.equal((await inspect(f,{maxDiagnosticColors:1})).reason,'diagnostic-work-budget');assert.equal((await inspect(f,{maxRenderPixels:1000})).reason,'diagnostic-work-budget');
 fs.renameSync(path.join(dir,file),path.join(dir,'source.svg'));fs.symlinkSync('source.svg',path.join(dir,file));const r=await inspect(f);assert.equal(r.reason,'invalid-source');
});
test('source replacement during asynchronous decode invalidates all paint evidence',async t=>{
 const f=fixture(t,three);const pending=inspect(f);fs.writeFileSync(path.join(f.dir,file),svg(rect(0,0,100,100,'red')));const r=await pending;assert.equal(r.reason,'source-changed',JSON.stringify(r));assert.deepEqual(r.observedSourceColors,[]);assert.equal(r.completeVisibilityWitness,false);
});
test('coincident opaque curve AA fringe does not certify a covered lower pigment',async t=>{
 const shape=(c:string)=>`<ellipse cx="150.3" cy="69.6" rx="115.55" ry="49.33" fill="${c}"/>`;
 const r=await inspect(fixture(t,svg(shape('#bc351b')+shape('#2c589f'))));assert.equal(r.reason,'unresolved-paints',JSON.stringify(r));assert.deepEqual(r.unresolvedSourceColors,['#bc351b']);assert.deepEqual(r.observedSourceColors,['#2c589f']);assert.ok(r.paints.find(p=>p.sourceHex==='#bc351b')!.native.maxContribution<127.5);
});

test('own normalized static vector crop retains every literal authored paint with original bbox/native replay and actual proxy',async t=>{
 const {loadImage}=await import('@napi-rs/canvas');
 const {trimPrint}=await import('../lib/trimPrint');
 const source=svg('<circle cx="40" cy="41" r="16" fill="#93436b"/><path d="M73 25h35v34l-14 8l-21 -8z" fill="#27658e"/><polygon points="122 35 139 25 160 44 144 60 122 52" fill="#36904d"/><circle cx="187" cy="41" r="16" fill="#efb835"/><path d="M24 101h35v34l-14 8l-21 -8z" fill="#683f9a"/>',240,192,'version="1.1"');
 const raw=Buffer.from(source),trim=await trimPrint(await loadImage(raw),raw,'svg');assert.ok(trim.bytes);
 const image=await loadImage(trim.bytes);
 const f=fixture(t,trim.bytes.toString(),{srcWidthPx:image.width,srcHeightPx:image.height,width:80,height:80*image.height/image.width});
 const proxy=await renderScreenProxy(f.product,f.project,f.plan,f.dir);
 const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#27658e','#36904d','#683f9a','#93436b','#efb835']);
 assert.equal(r.sourceHash,createHash('sha256').update(trim.bytes).digest('hex'));assert.deepEqual(await renderScreenProxy(f.product,f.project,f.plan,f.dir),proxy);assert.deepEqual(fs.readFileSync(path.join(f.dir,file)),trim.bytes);
 // This proof is never inferred from a similarly-looking partial viewport.
 const {normalizedScreenStaticVectorCropEnvelope}=await import('../lib/screenEmbeddedPng');
 const e=normalizedScreenStaticVectorCropEnvelope(trim.bytes)!;assert.ok(e);
 const c=e.crop;
 const wrap=(inner:string,left:number,top:number,w:number,h:number,ow=e.sourceWidth,oh=e.sourceHeight)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${left} ${top} ${w} ${h}"><svg width="${ow}" height="${oh}">${inner}</svg></svg>`;
 for(const text of [
  wrap(e.inner.toString(),c.left+1,c.top,c.width-1,c.height),
  wrap(e.inner.toString(),c.left,c.top,c.width+1,c.height),
  wrap(e.inner.toString(),c.left,c.top,c.width,c.height,e.sourceWidth+1),
  wrap(e.inner.toString().replace('</svg>','<rect x="1" y="1" width="2" height="2" fill="#ab9234"/></svg>'),c.left,c.top,c.width,c.height),
  wrap(e.inner.toString().replace('</svg>','<rect x="1" y="1" width="2" height="2" opacity=".004" fill="#ab9234"/></svg>'),c.left,c.top,c.width,c.height),
  wrap(e.inner.toString().replace('version="1.1"','version="1.1" style="fill:red"'),c.left,c.top,c.width,c.height),
 ]){
  const img=await loadImage(Buffer.from(text)),g=fixture(t,text,{srcWidthPx:img.width,srcHeightPx:img.height});
  const a=await inspect(g);assert.notEqual(a.reason,'accepted',JSON.stringify(a));assert.deepEqual(a.paints,[]);
 }
 const clipped=fixture(t,trim.bytes.toString(),{srcWidthPx:image.width,srcHeightPx:image.height,cx:25});
 assert.equal((await inspect(clipped)).reason,'clip-or-crop');
});
test('implicit native viewport is independently dimension-checked and static metadata stays narrow',async t=>{
 const {loadImage}=await import('@napi-rs/canvas');
 const source='<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><path d="M0 0H75V150H0Z" fill="#a7416c"/><path d="M75 0H150V150H75Z" fill="#355986"/></svg>';
 const image=await loadImage(Buffer.from(source));
 const f=fixture(t,source,{srcWidthPx:image.width,srcHeightPx:image.height});
 const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(sorted(r.observedSourceColors),['#355986','#a7416c']);
 const wrong=fixture(t,source,{srcWidthPx:image.width+1,srcHeightPx:image.height});
 assert.equal((await inspect(wrong)).reason,'dimension-mismatch');
 for(const s of [source.replace('viewBox=','width="150" viewBox='),source.replace('version="1.1"','version="1.2"'),source.replace('version="1.1"','style="fill:red"'),source.replace('version="1.1"','xmlns:xlink="https://invalid.test/"'),source.replace('viewBox="0 0 150 150"','viewBox="0 0 100000 150"')]){
  assert.throws(()=>inspectV5VectorDocument(Buffer.from(s),{staticSourceViewport:{width:150,height:150}}));
 }
});

test('strict local SVG leaf references preserve each host paint and original geometry',async t=>{
 const body='<defs><rect id="repeat" x="0" y="0" width="118" height="122" rx="8"/><path id="accent" d="M0 0 L18 0 L18 110 L0 110Z" fill="#235578"/></defs><use href="#repeat" fill="#7f4617" x="8" y="16"/><g fill="#804718" transform="translate(164 16)"><use xlink:href="#repeat" width="100%" height="100%"/></g><use href="#accent" transform="translate(140 20)" fill="#ff0000"/>';
 const source=svg(body,320,160,'xmlns:xlink="http://www.w3.org/1999/xlink"');
 const raw=Buffer.from(source),options={localLeafUse:true,staticSourceViewport:{width:320,height:160}};
 assert.throws(()=>inspectV5VectorDocument(raw),/unsupported-tag/);
 assert.throws(()=>inspectV5VectorDocument(raw,{...options,fractionalPaintOpacity:true}),/local-use-only-static/);
 const doc=inspectV5VectorDocument(raw,options);assert.equal(doc.localLeafUse,true);
 assert.deepEqual(sorted(doc.paints.map(p=>p.sourceHex)),['#235578','#7f4617','#804718']);
 assert.ok(!doc.canonical.includes('<use')&&!doc.canonical.includes('<defs'));
 assert.ok(!doc.paints.some(p=>p.sourceHex==='#ff0000'));
 const f=fixture(t,source,{srcWidthPx:320,srcHeightPx:160,rotation:13});
 const a=await inspect(f,{localLeafUse:true,maxRenderPixels:5_000_000,maxDiagnosticColors:8});
 assert.equal(a.reason,'accepted',JSON.stringify(a));assert.equal(a.localLeafUse,true);
 assert.deepEqual(sorted(a.observedSourceColors),['#235578','#7f4617','#804718']);
 assert.deepEqual(fs.readFileSync(path.join(f.dir,file)),raw);
 const forward=svg('<use href="#later" x="156" fill="#804718"/><rect id="later" x="10" y="18" width="120" height="120" stroke="none"/><use href="#later" x="65" y="0" display="none" fill="#f00000"/>',320,160,'fill="#7f4617"');
 const g=fixture(t,forward,{srcWidthPx:320,srcHeightPx:160});const z=await inspect(g,{localLeafUse:true,maxRenderPixels:5_000_000,maxDiagnosticColors:8});
 assert.equal(z.reason,'accepted',JSON.stringify(z));assert.deepEqual(sorted(z.observedSourceColors),['#7f4617','#804718']);
 const clipped=await inspect(fixture(t,source,{srcWidthPx:320,srcHeightPx:160,cx:20}),{localLeafUse:true,maxRenderPixels:5_000_000,maxDiagnosticColors:8});
 assert.equal(clipped.reason,'clip-or-crop');
});
test('strict local SVG leaf references cannot expand unresolved, external, nested, ambiguous or excessive source content',async t=>{
 const defs='<defs><rect id="a" width="70" height="80" fill="#f00000"/></defs>';
 const use='<use href="#a" x="10" y="15"/>';
 const opt={localLeafUse:true,staticSourceViewport:{width:320,height:160}};
 for(const body of [
  defs+'<use href="https://example.test/a.svg#a"/>',defs+'<use href="#unknown"/>',defs+'<use href="#a" xlink:href="#a"/>',
  defs+'<use xlink:href="#a"/>',defs+'<use href="#a" width="50%"/>',defs+'<use href="#a" x="10%"/>',
  defs+'<use href="#a" xml:base="https://example.test/"/>',defs+'<use href="#a" style="fill:#fff"/>',
  defs+'<use href="#a" opacity="0.8"/>',defs+'<use href="#a" fill="url(#b)"/>',
  defs+'<rect id="a" width="70" height="80"/>'+use,defs+'<use id="b" href="#b"/>',
  '<defs><g id="a"><rect width="50" height="40"/></g></defs>'+use,
  '<defs><rect id="a" width="70" height="80"/><rect id="b" width="10" height="10"/></defs>'+use,
  '<defs><rect id="a" width="70" height="80" onclick="alert(1)"/></defs>'+use,
  defs+use.repeat(33),'<defs><path id="a" d="M0 0'+ 'L1 1 '.repeat(1000)+'"/></defs>'+use.repeat(8),
 ])assert.throws(()=>inspectV5VectorDocument(Buffer.from(svg(body)),opt),body.slice(0,200));
 // Fully hidden author paint is unresolved even if analytic rect containment
 // could otherwise classify the earlier paint as covered.
 const body=defs+use+'<rect x="0" y="0" width="100" height="120" fill="#225577"/>';
 const f=fixture(t,svg(body),{srcWidthPx:320,srcHeightPx:160});
 const r=await inspect(f,{localLeafUse:true,maxRenderPixels:5_000_000,maxDiagnosticColors:8});
 assert.equal(r.reason,'unresolved-paints',JSON.stringify(r));assert.deepEqual(r.unresolvedSourceColors,['#f00000']);assert.deepEqual(r.provenCoveredSourceColors,[]);
});
