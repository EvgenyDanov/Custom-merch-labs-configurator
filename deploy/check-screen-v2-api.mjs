/** End-to-end quote smoke using operator-supplied originals. No production data.
 * node --import tsx deploy/check-screen-v2-api.mjs /path/to/private/corpus
 * Set SCREEN_SEPARATION_V2=0 to test the unchanged v1 worker.
 * SCREEN_V2_API_GEOMETRIES=1 adds translated and smaller un-clipped layouts.
 * See check-screen-v2-real.mjs for the supplied local fixture names. */
import {createApp} from '../server/app.ts';
import {defaultScreenSettings,SCREEN_NAME} from '../shared/screenSettings.ts';
import {DTF_NAME} from '../shared/dtf.ts';
import {FIXED_SIZE} from '../shared/productMode.ts';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const dir=process.argv[2];assert.ok(dir,'Supply a local corpus directory');
const fixtures={pickle:162.1,'beer-fill':344.8,'beer-outline':344.8,gloves:344.8,soyuz:344.8,portrait:233.8,dragon:270,newspaper:210};
const cases=(process.env.SCREEN_V2_API_CASES??Object.keys(fixtures).join(',')).split(',');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-v2-api-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{
 const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});
 const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;
};
try{
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=['#ff0000','#00ff00','#0000ff','#ffffff','#000000',
 '#a33d13','#531c03','#130501','#4e8125','#669c2d','#e9fed3','#132309','#345b0e','#99d43c','#ac231a','#b2cde4',
 '#9c926e','#9e1104','#003521','#020202','#2c2b2b','#6b252b','#2b0e13','#f3e9cc','#c7b599','#c88229','#71848f','#f9da9d','#e5ad42'].map((hex,i)=>({name:'Diagnostic '+i,hex}));
 await send('/api/admin/screen-printing',{settings},'PUT',true);
 const t0=new Date().toISOString(),piece=randomUUID();
 const p={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:0,screenPrinting:{enabled:true},
 pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:600,height:600,contour:[[0,0],[600,0],[600,600],[0,600]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Чёрный',hex:'#191919',dark:true},{name:'Синий',hex:'#405a80',dark:true}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
 for(const name of cases){
  assert.ok(fixtures[name],'Unknown fixture '+name);
  const local=fs.readdirSync(dir).find(f=>path.parse(f).name===name);assert.ok(local,'Missing '+name);
  const mime=/\.jpe?g$/i.test(local)?'image/jpeg':'image/png';
  const original=fs.readFileSync(path.join(dir,local)),image=await loadImage(original);
  const c=createCanvas(image.width,image.height),cx=c.getContext('2d');cx.drawImage(image,0,0);const rgba=cx.getImageData(0,0,image.width,image.height).data;
  let x0=image.width,y0=image.height,x1=0,y1=0;for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++)if(rgba[(y*image.width+x)*4+3]){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);}
  const sw=x1-x0,sh=y1-y0;assert.ok(sw&&sh);
  // Match the constructor's alpha-trim import without introducing extra pixel resampling.
  const cropped=createCanvas(sw,sh);cropped.getContext('2d').drawImage(image,x0,y0,sw,sh,0,0,sw,sh);
  const bytes=cropped.toBuffer('image/png'),form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),name+'.png');
  const res=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(res.ok,await res.clone().text());const upload=await res.json();
  const width=Math.min(fixtures[name],480*sw/sh,380),height=width*sh/sw;
  const layer={id:randomUUID(),type:'image',file:upload.file,pieceId:piece,cx:300,cy:300,width,height,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
  const geometryVariants=process.env.SCREEN_V2_API_GEOMETRIES==='1'?
    [{tag:'center',cx:300,cy:300,scale:1},{tag:'translated',cx:390,cy:345,scale:1},{tag:'scaled',cx:300,cy:300,scale:.63}]:
    [{cx:300,cy:300,scale:1}];
  const fabrics=process.env.SCREEN_V2_API_GEOMETRIES==='1'?['#ffffff','#191919']:['#ffffff','#191919','#405a80'];
  for(const geometry of geometryVariants)for(const color of fabrics){
    const variantLayer={...layer,cx:geometry.cx,cy:geometry.cy,width:width*geometry.scale,height:height*geometry.scale};
    assert.ok(variantLayer.cx-variantLayer.width/2>=0&&variantLayer.cx+variantLayer.width/2<=600&&
      variantLayer.cy-variantLayer.height/2>=0&&variantLayer.cy+variantLayer.height/2<=600,'Geometry must not clip');
    const design={productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity:60,color,technique:SCREEN_NAME,layers:[variantLayer]};
    const start=performance.now(),quote=await send('/api/price',design),ms=Math.round(performance.now()-start);
    const group=quote.screenGroups?.[0],analysis=group?.analysis;
    assert.equal(group?.hasVisibleArtwork,true,JSON.stringify(quote));
    assert.ok(analysis?.inks.length,JSON.stringify(quote));
    if(analysis.formCountsUnconfirmed||analysis.reviewCodes?.includes('photo')){
      assert.equal(quote.price,null);assert.equal(group.forms,undefined);assert.equal(group.formLimit,undefined);assert.equal(group.formBreakdown,undefined);
    }
    if(name==='portrait'){assert.equal(quote.price,null);assert.ok(analysis.reviewCodes.includes('photo'));assert.equal(group.formLimit,undefined);}
    let diagnostic;
    if(process.env.SCREEN_V2_API_DIAGNOSTIC==='1'){
      const {renderScreenProxy}=await import('../server/lib/export.ts');
      const {diagnoseScreenRgbaV2}=await import('../shared/screenAnalysisV2.ts');
      const proxy=await renderScreenProxy(product,{...design,id:'offline-diagnostic',createdAt:'',updatedAt:''},group,ctx.db.uploadsDir);
      if(process.env.SCREEN_V2_API_PROXY_DIR){
        // Optional offline diagnostic capture; supplied originals remain local.
        const target=process.env.SCREEN_V2_API_PROXY_DIR;fs.mkdirSync(target,{recursive:true});
        const stem=path.join(target,name+'-'+color.slice(1)+(geometry.tag?'-'+geometry.tag:''));
        fs.writeFileSync(stem+'.rgba',Buffer.from(proxy.rgba));
        fs.writeFileSync(stem+'.json',JSON.stringify({width:proxy.width,height:proxy.height}));
      }
      const d=diagnoseScreenRgbaV2(proxy.rgba,proxy.width,proxy.height,{fabricHex:color,technology:'plastisol',maxForms:settings.maxForms,book:settings.book});
      const {masks,...reconstruction}=d.reconstruction??{};
      diagnostic={decision:d.decision,suitability:d.suitability,reconstruction,legacy:d.legacy,regional:d.regional};
    }
    console.log(JSON.stringify({name,color,...(geometry.tag?{geometry:geometry.tag}:{}),diagnostic,source:[sw,sh],size:[variantLayer.width,variantLayer.height],ms,status:analysis.status,referenceCount:analysis.inks.length,
      forms:group.forms,formLimit:group.formLimit,price:quote.price?.printTotal??null,codes:analysis.reviewCodes??[],
      unconfirmed:!!analysis.formCountsUnconfirmed,inference:analysis.inference,
      inks:analysis.inks.map(x=>[x.role,x.sourceHex,x.coverage])}));
  }
 }
}finally{await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
