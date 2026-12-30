import {test} from 'node:test';
import {DTF_NAME} from '../../shared/dtf';
import {fitRasterGradient,hasCompressedRamp} from '../lib/screenRasterGradient';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createCanvas} from '@napi-rs/canvas';
import {createApp} from '../app';
import {Transformer} from '@napi-rs/image';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {FIXED_SIZE} from '../../shared/productMode';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,PriceResponse} from '../../shared/types';
const product=():Product=>({id:'native-gradient-audit',name:'Тест',status:'draft',version:0,patternId:'',productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,
 printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]]}],
 colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'});
const layer=(file:string,w:number,h:number,overrides:Partial<Layer>={}):Layer=>({id:'fixed-layer',pieceId:'front',type:'image',file,cx:200,cy:200,width:76,height:76*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h,application:{technique:'screen',technology:'plastisol'},...overrides});


const w=320,h=160;
function raster(field:(x:number,y:number)=>number,spot=false){
  const rgba=new Uint8Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const t=Math.max(0,Math.min(1,field(x/(w-1),y/(h-1))));
    const rgb=spot&&x>30&&x<80&&y>35&&y<95?[140,95,95]:
      [Math.round(40+200*t),Math.round(60+70*t),Math.round(150-110*t)];
    rgba.set([...rgb,255],4*(y*w+x));
  }
  return rgba;
}
const expected=['#283c96','#8c5f5f','#f08228'];
const exact=()=>raster(x=>x,true);
const keys=(rgba:Uint8Array)=>fitRasterGradient(rgba,w,h)?.pigments.map(p=>'#'+Buffer.from(p.rgb).toString('hex')).sort();

test('Линейный переход сохраняет плашку на той же цветовой оси',()=>{
  assert.deepEqual(keys(exact()),expected);
  assert.deepEqual(keys(raster((x,y)=>.65*x+.75*y-.2,true)),expected);
  const a=exact();
  a.set([12,90,35,255],4*(w*57+210));
  assert.equal(keys(a),undefined,'isolated opaque accent');
  a.set([12,90,35,127],4*(w*57+210));
  assert.equal(keys(a),undefined,'isolated translucent accent');
});
test('Ступени, повторяющаяся текстура и скрытый край не доказывают две краски',()=>{
  for(const a of [raster(x=>Math.floor(x*6)/6),raster((x,y)=>x+.06*Math.sin(y*63)),raster(x=>Math.abs(x-.5)*2)]){
    assert.equal(keys(a),undefined);
  }
  const clipped=exact();
  for(let y=0;y<h;y++)for(let x=0;x<160;x++)clipped.set([15,80,40,255],4*(w*y+x));
  assert.equal(keys(clipped),undefined);
});
test('Радиальный переход проверяется от действительно видимого центра',()=>{
  const side=256,rgba=new Uint8Array(side*side*4);
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const r=Math.min(1,Math.hypot((x+.5)/side-.5,(y+.5)/side-.5)*2);
    rgba.set([50,110+Math.round(60*r),180-Math.round(30*r),255],4*(y*side+x));
  }
  assert.deepEqual(fitRasterGradient(rgba,side,side)?.pigments.map(p=>p.rgb),[[50,110,180],[50,170,150]]);
  rgba.set([40,90,30,255],4*(128*side+128));
  assert.equal(fitRasterGradient(rgba,side,side),undefined);
});
test('Раздельные переходы с общей краской дают три независимые опоры',()=>{
  const top=raster(x=>x),bottom=raster(x=>1-x);
  for(let i=0;i<bottom.length;i+=4)bottom[i+1]=130-bottom[i+1]+130;
  const both=new Uint8Array((h*2+10)*w*4);
  both.set(top);both.set(bottom,(h+10)*w*4);
  const fit=fitRasterGradient(both,w,h*2+10);
  assert.ok(fit);
  assert.deepEqual(fit.pigments.map(p=>p.rgb),[[40,60,150],[240,130,40],[40,200,150]]);
  both.set([0,5,20,255],4*((h+5)*w+30));
  assert.equal(fitRasterGradient(both,w,h*2+10),undefined);
});
test('Сжатие допускает подсказку, но не подтверждает палитру по приближению',()=>{
  const noisy=raster(x=>x);
  for(let i=0;i<w*h;i++)noisy[i*4]+=i%3;
  assert.ok(hasCompressedRamp(noisy,w,h));
  assert.equal(keys(noisy),undefined);
  assert.equal(hasCompressedRamp(exact(),w,h),false);
});

test('Загрузка и цена PNG и WebP, лимит форм, поворот, ткань и исходные байты',async t=>{
  if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-ramp-')),token='test-raster-gradient';
  const ctx=createApp({dataDir:dir,adminToken:token}),server=ctx.app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();ctx.close();fs.rmSync(dir,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const p=product();ctx.db.insertProduct(p);
  const pub=ctx.db.publishProduct(p,p.createdAt),settings=defaultScreenSettings();
  settings.enabled=true;settings.book=expected.map((hex,i)=>({name:'Test '+i,hex}));
  for(const format of settings.formats){
    while(format.rates.length<12)format.rates.push([...format.rates[format.rates.length-1]]);
  }
  const canvas=createCanvas(w,h),cx=canvas.getContext('2d'),image=cx.createImageData(w,h);
  image.data.set(exact());cx.putImageData(image,0,0);
  const png=canvas.toBuffer('image/png'),webp=new Transformer(png).webpLosslessSync();
  for(const [kind,bytes] of [['png',png],['webp',webp]] as const){
    const form=new FormData();
    form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/'+kind}),'test.'+kind);
    const upload=await fetch(url+'/api/uploads',{method:'POST',body:form});
    assert.equal(upload.status,200);
    const {file,widthPx,heightPx}=await upload.json();
    const l=layer(file,widthPx,heightPx,{rotation:kind==='png'?17:0});
    const stored=path.join(ctx.db.uploadsDir,file),before=fs.readFileSync(stored);
    for(const maxForms of [2,6,12]){
      settings.maxForms=maxForms;
      const config=await fetch(url+'/api/admin/screen-printing',{method:'PUT',headers:{'content-type':'application/json','x-admin-token':token},body:JSON.stringify({settings})});
      assert.equal(config.status,200);
      for(const color of ['#ffffff','#191919']){
        const input={productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color,technique:SCREEN_NAME,layers:[l]};
        const response=await fetch(url+'/api/price',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
        assert.equal(response.status,200);
        const q:PriceResponse=await response.json(),g=q.screenGroups?.[0];
        assert.ok(g?.analysis);
        assert.deepEqual(screenSourceInks(g.analysis.inks).map(c=>c.sourceHex).sort(),expected,JSON.stringify({kind,maxForms,color,analysis:g.analysis}));
        const count=color==='#ffffff'?3:4;
        if(maxForms<count){
          assert.equal(q.price,null);
          assert.deepEqual(g.formLimit,{estimatedForms:count,maxForms,atLeast:false});
        }else{
          assert.equal(g.forms,count);
          assert.ok(q.price?.printTotal);
        }
      }
    }
    assert.deepEqual(fs.readFileSync(stored),before);
  }
  image.data.set(raster(x=>x));cx.putImageData(image,0,0);
  for(const [kind,bytes] of [['jpeg',canvas.toBuffer('image/jpeg',92)],['webp',canvas.toBuffer('image/webp',90)]] as const){
    const form=new FormData();
    form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/'+kind}),'compressed.'+kind);
    const up=await fetch(url+'/api/uploads',{method:'POST',body:form});
    assert.equal(up.status,200);
    const {file,widthPx,heightPx}=await up.json();
    const input={productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color:'#ffffff',technique:SCREEN_NAME,layers:[layer(file,widthPx,heightPx)]};
    const res=await fetch(url+'/api/price',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    assert.equal(res.status,200);
    const q:PriceResponse=await res.json(),g=q.screenGroups?.[0];
    assert.ok(g?.analysis);
    assert.ok(!g.analysis.reason?.includes('рассчитан по двум опорным краскам'));
    assert.deepEqual(fs.readFileSync(path.join(ctx.db.uploadsDir,file)),bytes);
  }
});
