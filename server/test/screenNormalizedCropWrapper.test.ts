import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {loadImage} from '@napi-rs/canvas';
import {embeddedScreenPng,normalizedScreenCropEnvelope,screenPngWrapper,screenWrapperIntrinsicMatches,screenWrapperAlphaBounds} from '../lib/screenEmbeddedPng';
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
import {trimPrint} from '../lib/trimPrint';
import {decodeScreenV4NativePng} from '../lib/screenV4NativePng';
const spot=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAARIAAADICAYAAAAk5W7eAAACoklEQVR42u3WwU0CQBRF0QFJpAS2NmAowiLcWgYL1lRgP5ZgKMI2tAJX12RkOKeAyfubmxkDAAAAAAAAAAAAAAAAGGOMTX3g8Pr+PfuIVTw+7GdPWMrHy3n2hKU8vX392ovt7HHA7RMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIFsiJJfrcVyux9kz4G4tERJgrt3sAX/h9Pw5ewLcNT8SIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSIBMSAAAAAACA/+AHKPAK+cmEezgAAAAASUVORK5CYII=','base64');
const density=Buffer.from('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','base64');
const alphaPin=Buffer.from('PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNTEiIGhlaWdodD0iMTgzIiB2aWV3Qm94PSIxNiAxMiAyNTEgMTgzIj48c3ZnIHdpZHRoPSIyNzQiIGhlaWdodD0iMjAwIj48c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjI3NCIgaGVpZ2h0PSIyMDAiIHZpZXdCb3g9IjAgMCAyNzQgMjAwIj48aW1hZ2UgeD0iMCIgeT0iMCIgd2lkdGg9IjI3NCIgaGVpZ2h0PSIyMDAiIGhyZWY9ImRhdGE6aW1hZ2UvcG5nO2Jhc2U2NCxpVkJPUncwS0dnb0FBQUFOU1VoRVVnQUFBUklBQUFESUNBWUFBQUFrNVc3ZUFBQUNwRWxFUVZSNG5PM2JNVTBEVUJTRzBkZlNoRXBneFFDcENFU3drdFFFQTNNVjRBY0pwQ0t3VVJRd2ZRMlB2SjZqNEorKzNPV095L2E0R1FBQUFBQUFBQUFBQUFBQUFFRCtzM2w0K2JoY1l3aGozTi90WjA5WXl1ZnorK3dKUzNsOC9mNjFGOXUvSEFLc1NVaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBVEVpQVRFaUFURWlBYkltUW5NNkhjVG9mWnMrQW03VkVTSUM1ZHJNSFhNUGIwOWZzQ1hEVFhDUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVJBSmlSQUppUkFKaVFBQUFBQUFBRC93US91SHd4ZmN6bG96QUFBQUFCSlJVNUVya0pnZ2c9PSIvPjwvc3ZnPjwvc3ZnPjwvc3ZnPg==','base64');
function fixture(file:string,w:number,h:number):{product:Product;project:Project;plan:ScreenGroupPlan}{
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:crypto.randomUUID(),name:'Тест',status:'published',version:1,patternId:'',productMode:'apparel',sizeMode:'apparel',baseSize:'M',printPricing:'dtf',screenPrinting:{enabled:true},pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:220,height:220*h/w,rotation:13,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
 const project:Project={id:'o',productId:product.id,productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:product.createdAt,updatedAt:product.updatedAt,layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
 return {product,project,plan};
}
const spotKeys=['#185895','#1f5b9d','#9f2ac5','#df9f1a'],densityKeys=['#277fa2','#ba4825'];
const sha=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
async function normalized(png:Buffer){
 const p=decodeScreenV4NativePng(png,{maxPixels:262144});assert.ok(p.ok);if(!p.ok)throw Error('fixture PNG');
 const src=screenPngWrapper(png,p.width,p.height),r=await trimPrint(await loadImage(src),src,'svg');assert.ok(r.bytes);
 const wrapper=embeddedScreenPng(r.bytes,262144);assert.ok(wrapper?.crop);
 assert.deepEqual(wrapper.bytes,png);assert.ok(screenWrapperAlphaBounds(wrapper,p.data,p.width,p.height));
 assert.ok(await screenWrapperIntrinsicMatches(await loadImage(r.bytes),png,p.width,p.height,wrapper.crop));
 assert.equal(r.image.width,wrapper.crop.width);assert.equal(r.image.height,wrapper.crop.height);
 assert.deepEqual(screenPngWrapper(png,p.width,p.height,wrapper.crop),r.bytes,'exact normalizer grammar');
 return {bytes:r.bytes,wrapper,crop:wrapper.crop,src,p};
}
test('own normalized SVG envelope is accepted only for the exact nonzero native alpha bounds',async()=>{
 const good=await normalized(spot),s=good.bytes.toString(),{wrapper,crop,p}=good;
 const env=normalizedScreenCropEnvelope(good.bytes);assert.ok(env);assert.deepEqual(env.inner,good.src);
 assert.deepEqual([env.sourceWidth,env.sourceHeight],[p.width,p.height]);
 const visibleCut=screenPngWrapper(spot,p.width,p.height,{...crop,width:crop.width-1});
 const cut=embeddedScreenPng(visibleCut,262144);assert.ok(cut);assert.equal(screenWrapperAlphaBounds(cut,p.data,p.width,p.height),false);
 const pad=embeddedScreenPng(screenPngWrapper(spot,p.width,p.height,{...crop,left:crop.left-1,width:crop.width+1}),262144);
 assert.ok(pad);assert.equal(screenWrapperAlphaBounds(pad,p.data,p.width,p.height),false);
 const pin=embeddedScreenPng(alphaPin,262144);assert.ok(pin);const pinRaw=decodeScreenV4NativePng(pin.bytes,{maxPixels:262144});assert.ok(pinRaw.ok);
 if(pinRaw.ok){assert.equal(pinRaw.data[3],1);assert.equal(screenWrapperAlphaBounds(pin,pinRaw.data,pinRaw.width,pinRaw.height),false);}
 const [outer,inner]=[s.slice(0,env.inner.byteOffset-good.bytes.byteOffset),env.inner.toString()];
 const third=Buffer.from(outer+s+'</svg></svg>');assert.equal(embeddedScreenPng(third,262144),undefined);
 for(const bad of [
  s.replace('viewBox="','style="opacity:1" viewBox="'),s.replace('<svg width="','<svg transform="scale(1)" width="'),
  s.replace('<image','<g><image').replace('/></svg>','/></g></svg>'),s.replace('<image','<image opacity="1"'),
  s.replace('viewBox="','viewBox="0 '),s.replace('xmlns="http://www.w3.org/2000/svg"','xmlns="http://wrong.invalid/svg"'),
  s.replace('</svg></svg></svg>','</svg></svg>'),s+'<svg/>',s.replace(inner,inner.replace(/data:image\/png;base64,[^"]+/,'https://example.invalid/a.png'))
 ])assert.equal(embeddedScreenPng(Buffer.from(bad),262144),undefined);
 assert.equal(embeddedScreenPng(good.bytes,p.width*p.height-1),undefined,'bound original source, not small cropped viewport');
});
test('native cropped wrapper proof preserves exact full-source anchors and actual viewport; forged alpha pin, crop, wrong dimensions and mutation reject',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-normalized-wrapper-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=crypto.randomUUID()+'.svg',p=path.join(dir,file),s=await normalized(spot),d=await normalized(density);
 fs.writeFileSync(p,s.bytes);
 const j=fixture(file,s.crop.width,s.crop.height);
 const q=await inspectScreenV5StraightGroup(j.product,j.project,j.plan,dir,{maxSide:512,maxColors:8,maxPixels:262144});
 assert.equal(q.reason,'accepted',JSON.stringify(q));assert.equal(q.sourceHash,sha(s.bytes));assert.deepEqual(q.nativeDimensions,[s.p.width,s.p.height]);
 assert.ok(q.witnesses.every(x=>x.nativeIndependent&&x.proxyOpaquePositivePixels>0));assert.equal(q.witnesses.length,spotKeys.length);
 assert.equal((await inspectScreenV5StraightGroup(j.product,j.project,j.plan,dir,{coherentSourceKeys:spotKeys,binaryAlphaOnly:true})).reason,'invalid-options');
 const cut=structuredClone(j);cut.plan.x0+=1;
 assert.equal((await inspectScreenV5StraightGroup(cut.product,cut.project,cut.plan,dir)).reason,'clip-or-crop');
 const wrong=structuredClone(j);wrong.project.layers[0].srcWidthPx!++;
 assert.equal((await inspectScreenV5StraightGroup(wrong.product,wrong.project,wrong.plan,dir)).reason,'dimension-mismatch');
 fs.writeFileSync(p,alphaPin);
 assert.equal((await inspectScreenV5StraightGroup(j.product,j.project,j.plan,dir)).reason,'clip-or-crop');
 fs.writeFileSync(p,screenPngWrapper(spot,s.p.width,s.p.height,{...s.crop,width:s.crop.width-1}));
 assert.equal((await inspectScreenV5StraightGroup(j.product,j.project,j.plan,dir)).reason,'clip-or-crop');
 fs.writeFileSync(p,d.bytes);
 const a=fixture(file,d.crop.width,d.crop.height),options={alphaFamilyOnly:true,maxNativeWork:15_000_000,maxPixels:262144};
 const b=await inspectScreenV4NativeGroup(a.product,a.project,a.plan,dir,options);
 assert.equal(b.reason,'accepted',JSON.stringify(b));assert.equal(b.sourceHash,sha(d.bytes));assert.equal(b.hypotheses[0].palette.length,2);
 assert.ok(b.hypotheses[0].inkWitnesses.every(x=>x.nativePurePixels>0&&x.proxyPurePixels>0&&x.proxyContributionMass>0));
 const pending=inspectScreenV4NativeGroup(a.product,a.project,a.plan,dir,options);fs.writeFileSync(p,s.bytes);
 assert.equal((await pending).reason,'source-changed');
});
test('actual upload of transparent-margin single PNG SVG trims to the exact recognized envelope and retains native count and price',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-normalized-wrapper-api-')),adminToken='strict-crop-wrapper-api-token',app=createApp({dataDir:dir,adminToken});const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();app.close();fs.rmSync(dir,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[...spotKeys,...densityKeys,'#ffffff','#191919'].map((hex,i)=>({name:'Test '+i,hex}));await send('/api/admin/screen-printing',{settings},'PUT',true);
 const source=fixture('unused',250,199),product={...source.product,status:'draft' as const,version:0};app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 for(const [png,keys,rotation] of [[spot,spotKeys,11],[density,densityKeys,13]] as const){
  const n=await normalized(png),quotes:PriceResponse[]=[];
  for(const [bytes,kind] of [[png,'png'],[n.src,'svg']] as const){
   const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:kind==='svg'?'image/svg+xml':'image/png'}),'art.'+kind);
   const r=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.equal(u.trimmed,true);
   const stored=fs.readFileSync(path.join(app.db.uploadsDir,u.file));if(kind==='svg')assert.deepEqual(stored,n.bytes);
   assert.deepEqual([u.widthPx,u.heightPx],[n.crop.width,n.crop.height]);
   const layer={...source.project.layers[0],file:u.file,id:crypto.randomUUID(),srcWidthPx:u.widthPx,srcHeightPx:u.heightPx,width:220,height:220*u.heightPx/u.widthPx,rotation,application:{technique:'screen',technology:'plastisol'}};
   const q=await send<PriceResponse>('/api/price',{productId:product.id,productVersion:pub.version,size:'M',quantity:55,color:'#191919',technique:SCREEN_NAME,layers:[layer]});
   const group=q.screenGroups?.[0];assert.ok(q.price&&group?.analysis,JSON.stringify(q));assert.equal(group.forms,keys.length+1);assert.equal(group.analysis.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(group.analysis.inks).map(c=>c.sourceHex).sort(),keys.slice().sort());
   assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),stored);
   quotes.push(q);
  }
  assert.equal(quotes[0].price!.total,quotes[1].price!.total);
 }
});
