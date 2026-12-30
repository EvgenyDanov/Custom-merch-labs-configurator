import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {createApp} from '../app';
import {renderScreenProxy} from '../lib/export';
import {inspectScreenV5VectorGroup} from '../lib/screenV5Vector';
import {inspectV5VectorDocument} from '../lib/screenV5VectorDocument';
import {normalizedScreenStaticVectorCropEnvelope} from '../lib/screenEmbeddedPng';
import {trimPrint} from '../lib/trimPrint';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {FIXED_SIZE} from '../../shared/productMode';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {DTF_NAME} from '../../shared/dtf';
import {planScreenGroups} from '../../shared/screenPricing';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';

const A='#2060a0',B='#c08040',M='#707070',C='#16a68c',D='#db4f88';
const source=(body:string,w=256,h=128)=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const gradient=(id:string,a:string,b:string,attrs='',tag='linearGradient')=>`<${tag} id="${id}" ${attrs}><stop offset="0%" stop-color="${a}"/><stop offset="100%" stop-color="${b}" stop-opacity="1"/></${tag}>`;
const def=(...g:string[])=>'<defs>'+g.join('')+'</defs>';
const rect=(x:number,y:number,w:number,h:number,fill:string)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const circle=(x:number,y:number,r:number,fill:string)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const sha=(x:Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(x).digest('hex');
const keys=(a:readonly string[])=>[...new Set(a)].sort();
const parser={opaqueTwoStopGradient:true};
const proof={...parser,maxSide:512,maxDiagnosticColors:8,maxRenderPixels:5_000_000};
const product=():Product=>({id:'opaque-gradient-audit',name:'Тест',status:'draft',version:0,patternId:'',productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,
 printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]]}],
 colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'});
const layer=(file:string,w:number,h:number,overrides:Partial<Layer>={}):Layer=>({id:'fixed-layer',pieceId:'front',type:'image',file,cx:200,cy:200,width:76,height:76*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h,application:{technique:'screen',technology:'plastisol'},...overrides});
const project=(p:Product,l:Layer,color='#ffffff'):Project=>({id:'gradient-audit',productId:p.id,productVersion:p.version,color,size:FIXED_SIZE,technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:p.createdAt,updatedAt:p.updatedAt,layers:[l]});
// Completely independent geometries: authored mid-chord flat spot,
// independent differently oriented gradient sharing one endpoint, and
// concentric radial. Each source stops are literal, not inferred pixels.
const common=source(def(gradient('a',A,B))+rect(0,0,256,128,'url(#a)')+rect(18,35,34,52,M));
const shared=source(def(gradient('a',A,B),gradient('b',B,C,'x1="0%" y1="0%" x2="0%" y2="100%"'))+
 rect(0,0,128,128,'url(#a)')+rect(128,0,128,128,'url(#b)')+circle(65,64,16,'#ffffff'));
const radial=source(def(gradient('r',C,D,'cx="50%" cy="50%" r="62%"','radialGradient'))+rect(0,0,256,128,'url(#r)'));
const direct=source(def(gradient('a',A,B,'gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="256" y2="0"'))+rect(0,0,256,128,'url(#a)'));
test('opaque two-stop author inventory is separate from opacity-gradient proof; literal intermediate spot and shared endpoint are independent',()=>{
 const d=inspectV5VectorDocument(common,parser);assert.equal(d.opaqueTwoStopGradient,true);assert.equal(d.singleInkGradient,undefined);assert.equal(d.fractionalPaintOpacity,undefined);
 assert.deepEqual(keys(d.paints.map(x=>x.sourceHex)),keys([A,B,M]));
 const mask=d.recolor(hex=>hex===B?'#ffffff':'#000000');assert.match(mask,/offset="0%" stop-color="#000000"/);assert.match(mask,/offset="100%" stop-color="#ffffff" stop-opacity="1"/);
 assert.match(mask,/x="18" y="35" width="34" height="52" fill="#000000"/);
 const s=inspectV5VectorDocument(shared,parser);assert.deepEqual(keys(s.paints.map(x=>x.sourceHex)),keys([A,B,C,'#ffffff']));assert.equal(s.paints.find(x=>x.sourceHex===B)?.fillCommands,2);
 for(const old of [{},{fractionalPaintOpacity:true,singleInkGradient:true}])assert.throws(()=>inspectV5VectorDocument(direct,old));
 // Existing same-RGB varying opacity is unchanged in its own grammar.
 const mono=Buffer.from(direct.toString().replace('stop-color="'+A+'"','stop-color="'+A+'" stop-opacity="0.3"').replace('stop-color="'+B+'"','stop-color="'+A+'"'));
 assert.equal(inspectV5VectorDocument(mono,{fractionalPaintOpacity:true,singleInkGradient:true}).singleInkGradient,true);assert.throws(()=>inspectV5VectorDocument(mono,parser));
});
test('opaque two-stop grammar refuses a third explicit stop even exactly on RGB chord, weak opacity, CSS/ref/transform and hidden paints',()=>{
 const raw=direct.toString();
 const malformed=[
  raw.replace('<stop offset="100%"',`<stop offset="50%" stop-color="${M}"/><stop offset="100%"`),
  raw.replace('stop-opacity="1"','stop-opacity=".8"'),raw.replace('stop-opacity="1"','stop-opacity="0"'),
  raw.replace('id="a"','id="a" href="#other"'),raw.replace('id="a"','id="a" gradientTransform="scale(2)"'),
  raw.replace('id="a"','id="a" color-interpolation="linearRGB"'),
  raw.replace('fill="url(#a)"','fill="url(#a)" style="opacity:1"'),
  raw.replace('fill="url(#a)"','fill="url(#a)" transform="scale(1)"'),
  raw.replace('fill="url(#a)"','fill="url(#a)" opacity=".8"'),
  raw.replace('fill="url(#a)"','fill="url(#a)" display="none"'),
  raw.replace('fill="url(#a)"','fill="none" stroke="url(#a)" stroke-width="8"'),
  raw.replace('offset="100%"','offset="90%"'),raw.replace('offset="0%"','offset="10%"'),
  raw.replace('stop-color="'+B+'"','stop-color="'+A+'"'),
  raw.replace('width="256" height="128" viewBox=','viewBox='),
  raw.replace('</defs>',gradient('unused',C,D)+'</defs>'),
  raw.replace('</svg>','<image href="https://invalid.example/a.png" width="2" height="2"/></svg>'),
 ];
 for(const s of malformed)assert.throws(()=>inspectV5VectorDocument(Buffer.from(s),parser),s);
 for(const opt of [{...parser,fractionalPaintOpacity:true},{...parser,singleInkGradient:true},{...parser,localLeafUse:true},{...parser,staticSourceViewport:{width:256,height:128}}])assert.throws(()=>inspectV5VectorDocument(direct,opt));
});
test('actual native and placed replay preserve every declared gradient role, canonical parity at both proxy resolutions and exact source bytes',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-opaque-gradient-replay-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const p=product(),settings=defaultScreenSettings();settings.enabled=true;const file='12345678-4321-1234-4321-123456789abc.svg';
 async function inspect(raw:Buffer,placement:Partial<Layer>={},extra:Partial<typeof proof>={}){
  fs.writeFileSync(path.join(dir,file),raw);const im=await loadImage(raw),o=project(p,layer(file,im.width,im.height,placement)),g=planScreenGroups(p,o,settings).groups[0];assert.ok(g);
  const old=await Promise.all([512,1024].map(async side=>sha((await renderScreenProxy(p,o,g,dir,undefined,side)).rgba)));
  const d=await inspectScreenV5VectorGroup(p,o,g,dir,{...proof,...extra});assert.deepEqual(fs.readFileSync(path.join(dir,file)),raw);
  const current=await Promise.all([512,1024].map(async side=>sha((await renderScreenProxy(p,o,g,dir,undefined,side)).rgba)));assert.deepEqual(old,current);
  return d;
 }
 for(const [raw,wanted] of [[direct,[A,B]],[common,[A,B,M]],[shared,[A,B,C,'#ffffff']],[radial,[C,D]]] as const){
  const d=await inspect(raw);assert.equal(d.reason,'accepted',JSON.stringify(d));assert.equal(d.opaqueTwoStopGradient,true);assert.equal(d.canonicalHighParity,true);assert.deepEqual(keys(d.observedSourceColors),keys(wanted));
  assert.equal(d.completeVisibilityWitness,true);assert.ok(d.nativeReplay&&d.composedReplay);assert.equal(d.sourceHash,sha(raw));assert.deepEqual(d.provenCoveredSourceColors,[]);
  assert.ok(d.paints.every(q=>q.state==='visible'&&(q.native.purePairedPixels||q.native.maxContribution>127.5)&&(q.composed.purePairedPixels||q.composed.maxContribution>127.5)));
 }
 const hidden=source(def(gradient('a',A,B))+rect(0,0,256,128,'url(#a)')+rect(0,0,190,128,C));
 assert.equal((await inspect(hidden)).reason,'unresolved-paints');
 assert.equal((await inspect(direct,{cx:30})).reason,'clip-or-crop');
 assert.equal((await inspect(direct,{}, {maxRenderPixels:1000})).reason,'diagnostic-work-budget');
 assert.equal((await inspect(direct,{}, {maxDiagnosticColors:1})).reason,'diagnostic-work-budget');
 // The identical exact trim envelope only: authoring colors keep native
 // geometry and complete bbox; a modified crop or omitted source fails.
 const original=source(def(gradient('a',A,B))+rect(20,16,216,96,'url(#a)')+circle(110,64,12,M));
 const trim=await trimPrint(await loadImage(original),original,'svg');assert.ok(trim.bytes);
 const env=normalizedScreenStaticVectorCropEnvelope(trim.bytes);assert.ok(env);
 const accepted=await inspect(trim.bytes);assert.equal(accepted.reason,'accepted',JSON.stringify(accepted));assert.deepEqual(keys(accepted.observedSourceColors),keys([A,B,M]));assert.equal(accepted.canonicalHighParity,true);
 const c=env.crop,forged=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${c.width-1}" height="${c.height}" viewBox="${c.left+1} ${c.top} ${c.width-1} ${c.height}"><svg width="${env.sourceWidth}" height="${env.sourceHeight}">${env.inner.toString()}</svg></svg>`);
 assert.notEqual((await inspect(forged)).reason,'accepted');
});
test('real HTTP uploads and quote use explicit endpoint colors, retain a genuine on-chord spot and share artwork white only once',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-opaque-gradient-http-')),token='opaque-gradient-test',ctx=createApp({dataDir:dir,adminToken:token}),server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();ctx.close();fs.rmSync(dir,{recursive:true,force:true});});const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function json<T>(endpoint:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+endpoint,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const p=product();ctx.db.insertProduct(p);const pub=ctx.db.publishProduct(p,p.createdAt);const settings=defaultScreenSettings();settings.enabled=true;settings.book=[A,B,M,C,D,'#ffffff','#191919'].map((hex,i)=>({name:'Test '+i,hex}));
 async function upload(raw:Buffer,mime:'image/svg+xml'|'image/png',name:string){const form=new FormData();form.set('file',new Blob([new Uint8Array(raw)],{type:mime}),name);const res=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await res.json();assert.equal(res.status,200,JSON.stringify(u));const f=path.join(ctx.db.uploadsDir,u.file);return {f,l:layer(u.file,u.widthPx,u.heightPx),stored:fs.readFileSync(f)};}
 const inputs:{f:string;l:Layer;stored:Buffer;expected:readonly string[]}[]=[];for(const [raw,expected] of [[direct,[A,B]],[common,[A,B,M]],[shared,[A,B,C,'#ffffff']]] as const)inputs.push({...await upload(raw,'image/svg+xml','art.svg'),expected});
 const proxies=new Map<string,string[]>();let proved=0;
 for(const cap of [2,6]){
  settings.maxForms=cap;await json('/api/admin/screen-printing',{settings},'PUT',true);
  for(const [i,{f,l,stored,expected}] of inputs.entries())for(const color of ['#ffffff','#191919']){
   const o=project(pub,l,color),plan=planScreenGroups(pub,o,settings).groups[0];const q=await json<PriceResponse>('/api/price',{productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color,technique:SCREEN_NAME,layers:[l]}),g=q.screenGroups?.[0];assert.ok(g?.analysis,JSON.stringify(q));
   assert.equal(g.analysis.formCountsUnconfirmed,undefined,JSON.stringify({i,color,cap,analysis:g.analysis}));assert.deepEqual(keys(screenSourceInks(g.analysis.inks).map(x=>x.sourceHex)),keys(expected));
   const count=expected.length+(color==='#191919'&&!expected.includes('#ffffff')?1:0);
   if(count>cap){assert.equal(q.price,null);assert.deepEqual(g.formLimit,{estimatedForms:count,maxForms:cap,atLeast:false});}else{assert.ok(q.price?.printTotal);assert.equal(g.forms,count);}
   if(color==='#191919'&&expected.includes('#ffffff'))assert.ok(g.analysis.inks.some(x=>x.role==='underbase'&&!!x.whiteArtwork));
   if(g.analysis.reason?.includes('авторского градиента')){proved++;assert.equal(g.analysis.mode,'tonal');}
   const sig=await Promise.all([512,1024].map(async side=>sha((await renderScreenProxy(pub,o,plan,ctx.db.uploadsDir,undefined,side)).rgba)));const k=`${i}:${color}`;if(cap===2)proxies.set(k,sig);else assert.deepEqual(sig,proxies.get(k));assert.deepEqual(fs.readFileSync(f),stored);
  }
 }
 assert.ok(proved>0,'Expected at least one source-proven gradient correction');
 const im=await loadImage(direct),canvas=createCanvas(im.width,im.height);canvas.getContext('2d').drawImage(im,0,0);const raster=await upload(canvas.toBuffer('image/png'),'image/png','flattened.png');
 const q=await json<PriceResponse>('/api/price',{productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color:'#ffffff',technique:SCREEN_NAME,layers:[raster.l]});assert.ok(!q.screenGroups?.[0].analysis?.reason?.includes('авторского градиента'));assert.deepEqual(fs.readFileSync(raster.f),raster.stored);
});
