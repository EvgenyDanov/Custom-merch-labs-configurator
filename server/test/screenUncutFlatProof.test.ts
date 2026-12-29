import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createCanvas} from '@napi-rs/canvas';
import {createApp} from '../app';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {screenGroupCrop,screenGroupIsUnclippedForProof,renderScreenProxy} from '../lib/export';
import {inspectScreenV5StraightGroup} from '../lib/screenV5StraightGroup';
import {inspectScreenV5VectorComposition,inspectScreenV5MixedAuthoredGroup} from '../lib/screenV5Vector';
import {planScreenGroups} from '../../shared/screenPricing';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {SCREEN_NAME,defaultScreenSettings} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import {DEFAULT_TYPOGRAPHY} from '../../shared/textTypography';
import type {Layer,Product,Project,Pt,PriceResponse} from '../../shared/types';
const colors=['#295d8b','#2b5e8d','#bb7033','#ffffff'];
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const settings=defaultScreenSettings();settings.enabled=true;settings.book=colors.map((hex,i)=>({name:'Test '+i,hex}));
const rect:Pt[]=[[0,0],[400,0],[400,400],[0,400]];
function product(mode:'flat'|'apparel'='flat',contour=rect):Product {
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour};
 return {id:randomUUID(),name:'Тест',status:'published',version:1,patternId:'',productMode:mode,sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,pieces:[piece],
  colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Тёмный',hex:'#191919',dark:true}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01',screenPrinting:{enabled:true},garmentRates:[100,90,80,70]};
}
function project(p:Product,layers:Layer[],fabric='#191919'):Project {
 return {id:'o',productId:p.id,productVersion:p.version,size:FIXED_SIZE,quantity:55,technique:SCREEN_NAME,screenPrinting:{},color:fabric,createdAt:'2026-01-01',updatedAt:'2026-01-01',safeMarginMm:5,layers};
}
function plan(p:Product,pr:Project){const result=planScreenGroups(p,pr,settings);assert.equal(result.groups.length,1,JSON.stringify(result));return result.groups[0];}
function rasterSource(){const c=createCanvas(185,137),ctx=c.getContext('2d');ctx.fillStyle=colors[0];ctx.fillRect(0,0,85,137);ctx.fillStyle=colors[1];ctx.fillRect(85,0,100,137);ctx.fillStyle=colors[2];ctx.fillRect(22,18,31,34);ctx.fillStyle=colors[3];ctx.fillRect(119,87,42,37);return c.toBuffer('image/png');}
function image(file:string,extra:Partial<Layer>={}):Layer{return {id:randomUUID(),type:'image',file,pieceId:'front',cx:200,cy:180,width:174,height:174*137/185,rotation:0,visible:true,srcWidthPx:185,srcHeightPx:137,...extra};}
function setup(t:TestContext){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-uncut-proof-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const bytes=rasterSource(),file=randomUUID()+'.png';fs.writeFileSync(path.join(dir,file),bytes);
 const makeSvg=(body:string)=>{const f=randomUUID()+'.svg';fs.writeFileSync(path.join(dir,f),'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="160" viewBox="0 0 300 160">'+body+'</svg>');return image(f,{width:180,height:96,srcWidthPx:300,srcHeightPx:160});};
 const one=makeSvg('<rect x="7" y="12" width="150" height="134" fill="'+colors[0]+'"/><ellipse cx="227" cy="82" rx="51" ry="64" fill="'+colors[2]+'"/>');
 const two=makeSvg('<path d="M 153 23 L 171 23 L 171 140 L 153 140 Z" fill="'+colors[1]+'"/>');
 const text:Layer={id:'txt',type:'text',text:'TEXTURE',typography:{...DEFAULT_TYPOGRAPHY},pieceId:'front',cx:200,cy:245,width:99,height:24,rotation:-8,visible:true,color:colors[1]};
 return {dir,bytes,file,one,two,text};}
const sig=(quote:PriceResponse)=>quote.screenGroups?.map(g=>({keys:g.analysis?screenSourceInks(g.analysis.inks).map(c=>c.sourceHex).sort():[],forms:g.forms,status:g.analysis?.status,unconfirmed:!!g.analysis?.formCountsUnconfirmed,codes:g.analysis?.reviewCodes??[],underbase:g.formBreakdown?.underbase??0,estimated:g.formLimit?.estimatedForms}));

test('Forced flat safe-zone clip accepts only a strictly interior buffered frame; true crop/notch/contact still refuses',async t=>{
 const s=setup(t),flat=product('flat'),apparel=product('apparel'),l=image(s.file,{rotation:23});
 const f=project(flat,[l]),a=project(apparel,[l]),fp=plan(flat,f),ap=plan(apparel,a);
 assert.ok(screenGroupCrop(flat,f,fp));assert.equal(screenGroupCrop(apparel,a,ap),undefined);
 assert.ok(screenGroupIsUnclippedForProof(flat,f,fp));
 for(const side of [512,1024]){
  const x=await renderScreenProxy(flat,f,fp,s.dir,undefined,side),y=await renderScreenProxy(apparel,a,ap,s.dir,undefined,side);
  assert.deepEqual(x,y);
 }
 const w=image(s.file,{cx:92,width:174,height:80}); // x0 exactly margin 5
 for(const layer of [w,{...w,cx:92.1},{...w,cx:65}]){
  const q=project(flat,[layer]),g=plan(flat,q);
  assert.equal(screenGroupIsUnclippedForProof(flat,q,g),false);
  assert.equal((await inspectScreenV5StraightGroup(flat,q,g,s.dir)).reason,'clip-or-crop');
 }
 const notch:Pt[]=[[0,0],[400,0],[400,400],[223,400],[223,160],[177,160],[177,400],[0,400]];
 const notched=product('flat',notch),n=project(notched,[image(s.file,{width:174,height:140})]),np=plan(notched,n);
 // All four extent corners are inside the remaining fabric. A notch crosses
 // the centre, so a four-corner-only witness would be unsafe.
 assert.equal(screenGroupIsUnclippedForProof(notched,n,np),false);
 assert.equal((await inspectScreenV5StraightGroup(notched,n,np,s.dir)).reason,'clip-or-crop');
 const bridge:Pt[]=[[0,0],[150,0],[150,197],[250,197],[250,0],[400,0],[400,400],[250,400],[250,203],[150,203],[150,400],[0,400]];
 const disconnected=product('flat',bridge),d=project(disconnected,[image(s.file,{width:260,height:120,cx:200,cy:200})]),dp=plan(disconnected,d);
 assert.equal(screenGroupCrop(disconnected,d,dp)?.inner.length,2);
 assert.equal(screenGroupIsUnclippedForProof(disconnected,d,dp),false);
 const broken={...fp,x0:fp.x1};assert.equal(screenGroupIsUnclippedForProof(flat,f,broken),false);
});

test('Fully visible flat literal PNG and authored group witnesses agree with apparel and reject real clip/occlusion',async t=>{
 const s=setup(t),flat=product('flat'),apparel=product('apparel');
 for(const p of [flat,apparel]){
  for(const rotation of [0,19]){
   const l=image(s.file,{rotation}),q=project(p,[l]),g=plan(p,q),r=await inspectScreenV5StraightGroup(p,q,g,s.dir,{maxSide:512,maxColors:8,maxPixels:1048576});
   assert.equal(r.reason,'accepted',JSON.stringify(r));assert.equal(r.sourceHash,sha(s.bytes));assert.equal(r.witnesses.length,4);
  }
  const q=project(p,[s.one,s.two]),g=plan(p,q),r=await inspectScreenV5VectorComposition(p,q,g,s.dir);
  assert.ok(r);assert.deepEqual(r.paints.map(x=>x.sourceHex).sort(),colors.slice(0,3).sort());
  const m=project(p,[s.one,s.text]),mg=plan(p,m),mr=await inspectScreenV5MixedAuthoredGroup(p,m,mg,s.dir);
  assert.ok(mr);assert.deepEqual(mr.paints.map(x=>x.sourceHex).sort(),colors.slice(0,3).sort());
  const cut=project(p,[{...s.one,cx:55},s.two]),cg=plan(p,cut);assert.equal(await inspectScreenV5VectorComposition(p,cut,cg,s.dir),undefined);
  const mixedCut=project(p,[{...s.one,cx:55},s.text]),mcg=plan(p,mixedCut);assert.equal(await inspectScreenV5MixedAuthoredGroup(p,mixedCut,mcg,s.dir),undefined);
  const overlap=project(p,[s.one,{...s.one,id:'cover'}]),og=plan(p,overlap);assert.ok(await inspectScreenV5VectorComposition(p,overlap,og,s.dir)); // repeated identical paint is not a new color.
 }
 assert.deepEqual(fs.readFileSync(path.join(s.dir,s.file)),s.bytes);
});

test('HTTP upload and authoritative quote: identical interior artwork on flat/apparel keeps source inks, shared white and press cap',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-uncut-api-')),adminToken='uncut-proof-admin-token',app=createApp({dataDir:dir,adminToken});
 const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();app.close();fs.rmSync(dir,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const bytes=rasterSource();
 // Different registered upload IDs force independent real worker calls;
 // identical geometry can otherwise reuse the same analysis cache entry.
 const uploads:string[]=[];
 async function upload(){
  const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'synthetic.png');
  const r=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.equal(u.trimmed,false);assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),bytes);
  uploads.push(u.file);return u.file;
 }
 const products=(['flat','apparel'] as const).map(mode=>{const p={...product(mode),status:'draft' as const,version:0};app.db.insertProduct(p);return app.db.publishProduct(p,p.createdAt);});
 const files=await Promise.all(products.map(()=>upload()));assert.equal(new Set(files).size,products.length);
 for(const [fabric,rotation,cap] of [['#ffffff',0,6],['#191919',19,6],['#191919',19,3]] as const){
  await send('/api/admin/screen-printing',{settings:{...settings,maxForms:cap}},'PUT',true);
  const quotes:PriceResponse[]=[];
  for(const [i,p] of products.entries()){
    const l={...image(files[i],{rotation}),application:{technique:'screen',technology:'plastisol'}};
    const q=await send<PriceResponse>('/api/price',{productId:p.id,productVersion:p.version,size:FIXED_SIZE,quantity:55,color:fabric,technique:SCREEN_NAME,layers:[l]});
    const group=q.screenGroups?.[0];assert.ok(group?.analysis,JSON.stringify(q));assert.equal(group.analysis.formCountsUnconfirmed,undefined,JSON.stringify(group));
    assert.deepEqual(screenSourceInks(group.analysis.inks).map(c=>c.sourceHex).sort(),colors.slice().sort());
    assert.equal(group.analysis.inks.length,4);
    assert.equal(group.analysis.inks.filter(c=>c.role==='underbase').length,Number(fabric!=='#ffffff'));
    if(cap===3){assert.equal(q.price,null);assert.equal(group.formLimit?.estimatedForms,4);}else {assert.ok(q.price,JSON.stringify(q));assert.equal(group.forms,4);}
    quotes.push(q);
  }
  assert.deepEqual(sig(quotes[0]),sig(quotes[1]));assert.equal(quotes[0].price?.printTotal,quotes[1].price?.printTotal);
 }
 for(const file of uploads)assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,file)),bytes);
});
