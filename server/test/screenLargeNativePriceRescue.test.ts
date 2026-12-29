import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createCanvas} from '@napi-rs/canvas';
import {createApp} from '../app';
import {defaultScreenSettings, SCREEN_NAME} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import type {PriceResponse, Product, Project, Layer} from '../../shared/types';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {inspectScreenV5StraightGroup} from '../lib/screenV5StraightGroup';
import {DEFAULT_PRICING} from '../lib/defaultPricing';

// Generic large source with sharp pure two-ink typography/linework.
// A smooth proxy may have enough intermediate RGB bands to abstain even
// though it detected the correct exact source swatches. No source artwork.
const colors=['#f0e5cd','#0d0c0b'],w=1517,h=1081;
function source():Buffer{
 const c=createCanvas(w,h),cx=c.getContext('2d'),d=cx.createImageData(w,h),arr=d.data;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=x/w,v=y/h,i=4*(y*w+x);
  const dark=(x+3*y)%79<13||(((u-.35)/.2)**2+((v-.44)/.28)**2<1)&&(Math.floor(x/13)%3===0)||(u>.65&&u<.83&&v>.16&&v<.73);
  arr.set(dark?[13,12,11,255]:[240,229,205,255],i);
 }
 cx.putImageData(d,0,0);return c.toBuffer('image/png');
}

test('actual apparel upload/quote: large exact same previously unresolved palette proves price and press limit',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-large-native-price-')),token=randomUUID(),ctx=createApp({dataDir,adminToken:token});
 const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const send=async(url:string,body:unknown,method='POST',admin=false)=>{
  const response=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});
  const v=await response.json();assert.ok(response.ok,JSON.stringify(v));return v;
 };
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=[...colors,'#ffffff','#000000'].map((hex,i)=>({name:'Test '+i,hex}));
 const t0=new Date().toISOString(),piece=randomUUID();
 const p:Product={id:randomUUID(),name:'Тест',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,
  productMode:'apparel',baseSize:FIXED_SIZE,sizeMode:'fixed',printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
  pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:600,height:800,contour:[[0,0],[600,0],[600,800],[0,800]]}],
  sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Тёмный',hex:'#191919',dark:true}],
  fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
 const bytes=source(),form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'large-literal.png');
 const res=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(res.ok,await res.clone().text());const upload=await res.json();
 const layer={id:randomUUID(),type:'image' as const,file:upload.file,pieceId:piece,cx:300,cy:400,width:260,height:260*h/w,rotation:18,visible:true,application:{technique:'screen' as const,technology:'plastisol' as const}};
 const quote=async(color:string)=>await send('/api/price',{productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity:55,color,technique:SCREEN_NAME,layers:[layer]}) as PriceResponse;
 for(const cap of [2,6]){
  settings.maxForms=cap;await send('/api/admin/screen-printing',{settings},'PUT',true);
  // A real worker handles canonical uploaded metadata and quoted physical placement.
  const fabric=cap===2?'#191919':'#ffffff',r=await quote(fabric),group=r.screenGroups?.[0],a=group?.analysis;
  assert.ok(a?.inks.length,JSON.stringify(r));assert.equal(a.formCountsUnconfirmed,undefined,JSON.stringify(r));
  assert.deepEqual(screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),[...colors].sort());
  assert.equal(a.inks.length,cap===2?3:2);
  assert.match(a.reason??'',/проверен по исходным RGB/);
  if(cap===2){assert.equal(r.price,null);assert.equal(group?.formLimit?.estimatedForms,3);assert.equal(group?.formLimit?.atLeast,false);}
  else {assert.ok(r.price?.printTotal,JSON.stringify(r));assert.equal(group?.forms,2);assert.equal(group?.formLimit,undefined);}
 }
 assert.deepEqual(fs.readFileSync(path.join(ctx.db.uploadsDir,upload.file)),bytes);
});

test('large-source strict literal guard: different palette, fractional opacity, submillimetre pigment, severe dither and actual clip cannot certify',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-large-coherent-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file='bb171717-3210-1234-3210-000000000001.png',W=1200,H=1000;
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]]}],colors:[{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:260,height:260*H/W,rotation:14,visible:true,srcWidthPx:W,srcHeightPx:H};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#ffffff',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А3'};
 const c=createCanvas(W,H),cx=c.getContext('2d');
 function fill(){cx.fillStyle=colors[0];cx.fillRect(0,0,W,H);cx.fillStyle=colors[1];cx.fillRect(0,0,W/2,H);}
 function write(){const bytes=c.toBuffer('image/png');fs.writeFileSync(path.join(dir,file),bytes);return bytes;}
 const run=(keys:readonly string[]=colors,g=plan)=>inspectScreenV5StraightGroup(product,project,g,dir,{maxSide:512,maxColors:4,maxPixels:2097152,binaryAlphaOnly:true,coherentSourceKeys:keys});
 fill();const literal=write(),accepted=await run();assert.equal(accepted.reason,'accepted',JSON.stringify(accepted));assert.equal(accepted.canPrice,false);assert.deepEqual(fs.readFileSync(path.join(dir,file)),literal);
 const mismatch=await run([colors[0],'#000000']);assert.equal(mismatch.reason,'palette-limit');assert.equal(mismatch.renderPasses,0);
 fill();cx.clearRect(2,2,10,10);cx.fillStyle='rgba(13,12,11,0.5)';cx.fillRect(2,2,10,10);write();assert.equal((await run()).reason,'partial-only-color');
 // Real tiny independent spot is not swallowed or promoted by the larger rescue.
 fill();cx.fillStyle='#484d52';cx.fillRect(W/2-2,Math.floor(H/3),3,300);write();const tiny=await run([...colors,'#484d52']);assert.equal(tiny.reason,'no-independent-geometry');
 // A literal one-pixel dither may have exactly two native RGBs, but no coherent
 // full-strength shape for either color: do not certify its physical ink palette.
 const img=cx.createImageData(W,H);for(let y=0;y<H;y++)for(let x=0;x<W;x++)img.data.set((x+y)%2?[13,12,11,255]:[240,229,205,255],4*(y*W+x));cx.putImageData(img,0,0);write();const dither=await run();assert.equal(dither.reason,'no-independent-geometry');assert.equal(dither.renderPasses,0);
 fill();write();assert.equal((await run(colors,{...plan,x0:plan.x0+4})).reason,'clip-or-crop');
});
