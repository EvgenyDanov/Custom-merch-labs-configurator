import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {loadImage} from '@napi-rs/canvas';
import {embeddedScreenPng,screenPngWrapper,screenWrapperIntrinsicMatches} from '../lib/screenEmbeddedPng';
import {inspectScreenV5StraightGroup} from '../lib/screenV5StraightGroup';
import {inspectScreenV4NativeGroup} from '../lib/screenV4NativeGroup';
import {createApp} from '../app';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {DTF_NAME} from '../../shared/dtf';
import {SCREEN_NAME,defaultScreenSettings} from '../../shared/screenSettings';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {layerExtent} from '../../shared/prints';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
const spot=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAREAAADFCAYAAABzTMYDAAACpElEQVR42u3WsQ0BUABF0U+IIUyg1BnGHDqVMWxjAaVx2MFNfOKcCV518xbb4/U5+Ij1ejN7wt+4HU6zJ/yN5ewBwG8TESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESD5iohc7rtxue9mzwDe8BURAX7XavaAMcY47x+zJwBv8kSARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESARESA5AV0BQmZxrPFFAAAAABJRU5ErkJggg==','base64');
const density=Buffer.from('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','base64');
const spotKeys=['#1b5c9b','#2061a2','#9e2bc4','#e29918'],densityKeys=['#3189a6','#c54d20'];
const spotWrapper=screenPngWrapper(spot,273,197),densityWrapper=screenPngWrapper(density,295,239);
const sha=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
test('only an exact local one-image SVG wrapper with explicit matching viewport and canonical PNG payload is recognized',async()=>{
 const good=embeddedScreenPng(spotWrapper,262144);assert.ok(good);assert.deepEqual(good.bytes,spot);assert.deepEqual([good.width,good.height],[273,197]);
 assert.ok(await screenWrapperIntrinsicMatches(await loadImage(spotWrapper),spot,273,197));
 const s=spotWrapper.toString(),xlink=s.replace('xmlns="http://www.w3.org/2000/svg"','xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"').replace('href=','xlink:href=');
 assert.deepEqual(embeddedScreenPng(Buffer.from(xlink),262144)?.bytes,spot);
 for(const bad of [
  s.replace('viewBox="0 0 273 197"','viewBox="1 0 273 197"'),s.replace(' x="0"',' x="1"'),s.replace('width="273"','width="274"'),
  s.replace('<image','<image transform="scale(1)"'),s.replace('<image','<image style="opacity:1"'),s.replace('<image','<image opacity="1"'),s.replace('<image','<image width="273"'),
  s.replace('<image','<g><image').replace('/></svg>','/></g></svg>'),s.replace('</svg>','<rect width="1" height="1"/></svg>'),
  s.replace(/data:image\/png;base64,[^"]+/,'https://example.invalid/x.png'),s.replace('image/png','image/jpeg'),s.replace('base64,','base64,!'),
  s.replace('base64,','base64,&amp;'),s.replace('</svg>','<script>1</script></svg>'),s.replace('<svg','<!DOCTYPE svg><svg'),s.replace('<image','<use'),s+'<svg/>',
  screenPngWrapper(spot,274,197).toString()
 ]) assert.equal(embeddedScreenPng(Buffer.from(bad),262144),undefined);
 assert.equal(embeddedScreenPng(spotWrapper,1),undefined);assert.equal(embeddedScreenPng(spotWrapper,NaN),undefined);
 assert.equal(embeddedScreenPng(Buffer.alloc(4*1024*1024+1),262144),undefined);
});
function fixture(file:string,w:number,h:number):{product:Product;project:Project;plan:ScreenGroupPlan}{
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:crypto.randomUUID(),name:'Тест',status:'published',version:1,patternId:'',productMode:'apparel',sizeMode:'apparel',baseSize:'M',printPricing:'dtf',screenPrinting:{enabled:true},pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:220,height:220*h/w,rotation:13,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
 const project:Project={id:'o',productId:product.id,productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:product.createdAt,updatedAt:product.updatedAt,layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
 return {product,project,plan};
}
test('same-wrapper replay retains genuine opaque tiny ink and density; changed source, actual clip and nested wrapper stay unproved',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-wrapper-proof-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=crypto.randomUUID()+'.svg',p=path.join(dir,file);fs.writeFileSync(p,spotWrapper);
 const j=fixture(file,273,197),a=await inspectScreenV5StraightGroup(j.product,j.project,j.plan,dir,{maxSide:512,maxColors:8,maxPixels:262144});
 assert.equal(a.reason,'accepted',JSON.stringify(a));assert.equal(a.sourceHash,sha(spotWrapper));
 assert.ok(a.witnesses.every(x=>x.nativeIndependent&&x.proxyOpaquePositivePixels>0));assert.equal(a.witnesses.length,4);
 const cut=structuredClone(j);cut.plan.x0+=1;
 assert.equal((await inspectScreenV5StraightGroup(cut.product,cut.project,cut.plan,dir)).reason,'clip-or-crop');
 const occlusion=structuredClone(j);occlusion.project.layers.push({...occlusion.project.layers[0],id:'cover'});
 assert.equal((await inspectScreenV5StraightGroup(occlusion.product,occlusion.project,occlusion.plan,dir)).reason,'multi-layer');
 fs.writeFileSync(p,Buffer.from(spotWrapper.toString().replace('<image','<g><image').replace('/></svg>','/></g></svg>')));
 assert.equal((await inspectScreenV5StraightGroup(j.product,j.project,j.plan,dir)).reason,'unsupported-native');
 fs.writeFileSync(p,densityWrapper);const d=fixture(file,295,239),options={alphaFamilyOnly:true,maxNativeWork:15_000_000,maxPixels:262144};
 const b=await inspectScreenV4NativeGroup(d.product,d.project,d.plan,dir,options);
 assert.equal(b.reason,'accepted',JSON.stringify(b));assert.equal(b.sourceHash,sha(densityWrapper));assert.equal(b.hypotheses[0].palette.length,2);
 assert.ok(b.hypotheses[0].inkWitnesses.every(x=>x.nativePurePixels>0&&x.proxyPurePixels>0&&x.proxyContributionMass>0));
 const pending=inspectScreenV4NativeGroup(d.product,d.project,d.plan,dir,options);fs.writeFileSync(p,spotWrapper);
 const changed=await pending;assert.equal(changed.reason,'source-changed',JSON.stringify(changed));
});
test('actual upload and price agree for untrimmed strict PNG-in-SVG and native PNG, retaining tiny ink and exact density',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-wrapper-api-')),adminToken='strict-wrapper-api-token',app=createApp({dataDir:dir,adminToken});const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();app.close();fs.rmSync(dir,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[...spotKeys,...densityKeys,'#ffffff','#191919'].map((hex,i)=>({name:'Test '+i,hex}));await send('/api/admin/screen-printing',{settings},'PUT',true);
 const source=fixture('unused',273,197),product={...source.product,status:'draft' as const,version:0};app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 for(const [png,wrapper,w,h,keys] of [[spot,spotWrapper,273,197,spotKeys],[density,densityWrapper,295,239,densityKeys]] as const){
  const quotes:PriceResponse[]=[];
  for(const [b,kind] of [[png,'png'],[wrapper,'svg']] as const){
   const form=new FormData();form.set('file',new Blob([new Uint8Array(b)],{type:kind==='svg'?'image/svg+xml':'image/png'}),'art.'+kind);
   const r=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.equal(u.trimmed,false);assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),b);
   const layer={...source.project.layers[0],file:u.file,id:crypto.randomUUID(),srcWidthPx:w,srcHeightPx:h,width:220,height:220*h/w,rotation:0,application:{technique:'screen',technology:'plastisol'}};
   const q=await send<PriceResponse>('/api/price',{productId:product.id,productVersion:pub.version,size:'M',quantity:55,color:'#191919',technique:SCREEN_NAME,layers:[layer]});
   const group=q.screenGroups?.[0];assert.ok(q.price&&group?.analysis,JSON.stringify(q));assert.equal(group.forms,keys.length+1);assert.equal(group.analysis.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(group.analysis.inks).map(c=>c.sourceHex).sort(),keys.slice().sort());
   quotes.push(q);
  }
  assert.equal(quotes[0].price!.total,quotes[1].price!.total);
 }
 for(const s of [spotWrapper.toString().replace(/data:image\/png;base64,[^"]+/,'https://example.invalid/a.png'),spotWrapper.toString().replace('</svg>','<script>1</script></svg>')]){
  const form=new FormData();form.set('file',new Blob([s],{type:'image/svg+xml'}),'invalid.svg');assert.equal((await fetch(url+'/api/uploads',{method:'POST',body:form})).status,400);
 }
});
