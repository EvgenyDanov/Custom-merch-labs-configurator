import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createHash} from 'node:crypto';
import {createCanvas} from '@napi-rs/canvas';
import {createApp} from '../app';
import {renderScreenProxy} from '../lib/export';
import {inspectScreenV5VectorGroup} from '../lib/screenV5Vector';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {FIXED_SIZE} from '../../shared/productMode';
import {DTF_NAME} from '../../shared/dtf';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {planScreenGroups} from '../../shared/screenPricing';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';

// Four independent geometric compositions, deterministic literal source
// palettes; last variant tests white artwork sharing the dark underbase.
const colors=['#d82a43','#1b79bc','#fec632','#19794a','#7f4617','#60429b','#ec7e38','#68768a','#e47aaf','#0dbbc5','#aa963d','#ffffff','#40524d'];
const keys=(n:number)=>colors.slice(0,n).sort();
const svg=(body:string,w=128,h=128)=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const shapes=(n:number)=>colors.slice(0,n).map((fill,i)=>{
 const x=(i%4)*30+4,y=Math.floor(i/4)*30+4;
 switch(n%4){
  case 0:return `<path d="M${x} ${y+4} Q${x+12} ${y-4} ${x+24} ${y+4} V${y+24} H${x} Z" fill="${fill}"/>`;
  case 1:return `<circle cx="${x+12}" cy="${y+12}" r="12" fill="${fill}"/>`;
  case 2:return `<rect x="${x}" y="${y}" width="24" height="24" rx="5" fill="${fill}"/>`;
  default:return `<polygon points="${x},${y+24} ${x+12},${y} ${x+24},${y+24}" fill="${fill}"/>`;
 }
});
const sha=(x:Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(x).digest('hex');
const setupProduct=():Product=>({id:'audit-product',name:'Тест',status:'draft',version:0,patternId:'',productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,
 printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]]}],
 colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'});
const makeLayer=(file:string,w:number,h:number,overrides:Partial<Layer>={}):Layer=>({id:'fixed-layer',pieceId:'front',type:'image',file,cx:200,cy:200,width:100,height:100*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h,application:{technique:'screen',technology:'plastisol'},...overrides});
const project=(p:Product,l:Layer,color='#ffffff'):Project=>({id:'audit',productId:p.id,productVersion:p.version,color,size:FIXED_SIZE,technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:p.createdAt,updatedAt:p.updatedAt,layers:[l]});

test('exact static 9–12 paint witness requires literal source, strong native and composed masks, matching keys and unclipped placement',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-large-static-proof-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const p=setupProduct(),settings=defaultScreenSettings();settings.enabled=true;
 const file='12345678-4321-1234-4321-123456789abc.svg';
 const run=async(body:string,expected:string[],layer:Partial<Layer>={},extra:Partial<Parameters<typeof inspectScreenV5VectorGroup>[4]>={})=>{
  const b=svg(body);fs.writeFileSync(path.join(dir,file),b);const o=project(p,makeLayer(file,128,128,layer));const g=planScreenGroups(p,o,settings).groups[0];assert.ok(g);const r=await inspectScreenV5VectorGroup(p,o,g,dir,{maxSide:512,maxDiagnosticColors:expected.length,maxRenderPixels:5_000_000,exactStaticSourceColors:expected,...extra});assert.deepEqual(fs.readFileSync(path.join(dir,file)),b);return r;
 };
 for(const n of [9,10,11,12]){
  const body=shapes(n).join(''),expected=keys(n),old=await run(body,expected,{}, {maxDiagnosticColors:8,exactStaticSourceColors:undefined});assert.equal(old.reason,'diagnostic-work-budget');assert.equal(old.detail,'source-color-count-budget');
  const actual=await run(body,expected);assert.equal(actual.reason,'accepted',JSON.stringify(actual));assert.ok(actual.completeVisibilityWitness);assert.deepEqual(actual.observedSourceColors.sort(),expected);assert.equal(actual.sourceHash,sha(svg(body)));assert.deepEqual(actual.provenCoveredSourceColors,[]);
  assert.ok(actual.paints.every(w=>w.state==='visible'&&(w.native.purePairedPixels>0||w.native.maxContribution>127.5)&&(w.composed.purePairedPixels>0||w.composed.maxContribution>127.5)));
 }
 const body=shapes(9).join(''),expected=keys(9);
 // The additional known source colors are not a license to confirm an
 // inferred interpolation, tiny/covered paint, or a clipped source.
 assert.notEqual((await run(body,[...expected.slice(1),'#40524d'])).reason,'accepted');
 assert.notEqual((await run(body,[...expected.slice(1),expected[1]])).reason,'accepted');
 assert.notEqual((await run(body,expected,{cx:40})).reason,'accepted');
 assert.notEqual((await run(body,expected,{}, {maxRenderPixels:1000})).reason,'accepted');
 assert.notEqual((await run(body,expected,{}, {fractionalPaintOpacity:true})).reason,'accepted');
 assert.notEqual((await run(body.replace('/>',' fill-opacity="0.5"/>'),expected)).reason,'accepted');
 assert.notEqual((await run(body+`<rect width="128" height="128" fill="${colors[0]}"/>`,expected)).reason,'accepted');
 assert.notEqual((await run(shapes(13).join(''),keys(13))).reason,'accepted');
 const local='<defs>'+shapes(9).map((v,i)=>v.replace('/>',` id="leaf-${i}"/>`)).join('')+'</defs>'+shapes(9).map((_,i)=>`<use href="#leaf-${i}"/>`).join('');assert.notEqual((await run(local,expected)).reason,'accepted');
 const gradient='<defs><linearGradient id="g"><stop offset="0" stop-color="'+colors[0]+'"/><stop offset="1" stop-color="'+colors[0]+'" stop-opacity=".2"/></linearGradient></defs>'+body.replace(colors[0],'url(#g)');assert.notEqual((await run(gradient,expected)).reason,'accepted');
 assert.notEqual((await run(body+'<image href="data:image/png;base64,AAAA" width="10" height="10"/>',expected)).reason,'accepted');
});

test('actual upload and HTTP pricing retain high literal palettes at configured cap, tariff and shared-white boundaries',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-high-static-http-')),token='high-static-12-test',ctx=createApp({dataDir:dir,adminToken:token}),server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();ctx.close();fs.rmSync(dir,{recursive:true,force:true});});const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function json<T>(endpoint:string,body:unknown,method='POST',admin=false,status=200):Promise<T>{const r=await fetch(url+endpoint,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,JSON.stringify(d));return d;}
 const p=setupProduct();ctx.db.insertProduct(p);const pub=ctx.db.publishProduct(p,p.createdAt);const settings=defaultScreenSettings();settings.enabled=true;settings.book=colors.map((hex,i)=>({name:'Test '+i,hex}));settings.maxForms=12;
 // A capacity alone must not invent a price. Admin must supply all rows.
 const bad=await fetch(url+'/api/admin/screen-printing',{method:'PUT',headers:{'content-type':'application/json','x-admin-token':token},body:JSON.stringify({settings})});assert.notEqual(bad.status,200);await bad.text();
 for(const f of settings.formats)for(let i=f.rates.length;i<12;i++)f.rates.push(f.rates.at(-1)!.map(x=>x+20));
 const inputs:{n:number;f:string;l:Layer;stored:Buffer}[]=[];
 for(const n of [9,10,11,12]){
  const data=svg(shapes(n).join('')),form=new FormData();form.set('file',new Blob([new Uint8Array(data)],{type:'image/svg+xml'}),'art.svg');const res=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await res.json();assert.equal(res.status,200,JSON.stringify(u));const f=path.join(ctx.db.uploadsDir,u.file);inputs.push({n,f,l:makeLayer(u.file,u.widthPx,u.heightPx),stored:fs.readFileSync(f)});
 }
 const proxies=new Map<string,string[]>();
 for(const cap of [6,12]){
  settings.maxForms=cap;await json('/api/admin/screen-printing',{settings},'PUT',true);
  for(const {n,f,l,stored} of inputs)for(const color of ['#ffffff','#191919']){
   const o=project(pub,l,color),plan=planScreenGroups(pub,o,settings).groups[0];const q=await json<PriceResponse>('/api/price',{productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color,technique:SCREEN_NAME,layers:[l]}),g=q.screenGroups?.[0];assert.ok(g?.analysis,JSON.stringify(q));
   assert.equal(g.analysis.formCountsUnconfirmed,undefined,JSON.stringify({n,color,cap,analysis:g.analysis}));assert.deepEqual(screenSourceInks(g.analysis.inks).map(x=>x.sourceHex).sort(),keys(n));
   const count=n+(color==='#191919'&&!keys(n).includes('#ffffff')?1:0);
   if(count>cap){assert.equal(q.price,null);assert.equal(g.formLimit?.estimatedForms,count);assert.equal(g.formLimit?.atLeast,false);}else{assert.ok(q.price?.printTotal);assert.equal(g.forms,count);}
   const sig=await Promise.all([512,1024].map(async side=>sha((await renderScreenProxy(pub,o,plan,ctx.db.uploadsDir,undefined,side)).rgba)));const k=`${n}:${color}`;if(cap===6)proxies.set(k,sig);else assert.deepEqual(sig,proxies.get(k));assert.deepEqual(fs.readFileSync(f),stored);
  }
 }
 // An opaque raster with many continuous tones cannot use an authored SVG
 // rescue. This control is not expected to be mechanically priceable.
 const canvas=createCanvas(128,128),c=canvas.getContext('2d'),im=c.createImageData(128,128);for(let y=0;y<128;y++)for(let x=0;x<128;x++){const i=(y*128+x)*4;im.data[i]=(x*2+y*3)%256;im.data[i+1]=(y*2+x*7)%256;im.data[i+2]=(x*5+y*11)%256;im.data[i+3]=255;}c.putImageData(im,0,0);const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'raster.png');const upload=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await upload.json();assert.equal(upload.status,200,JSON.stringify(u));const l=makeLayer(u.file,u.widthPx,u.heightPx),q=await json<PriceResponse>('/api/price',{productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color:'#ffffff',technique:SCREEN_NAME,layers:[l]});assert.ok(!q.screenGroups?.[0].analysis?.reason?.includes('авторскими элементами'));
});
