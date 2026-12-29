import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import JSZip from 'jszip';
import {PDFDocument} from 'pdf-lib';
import {Db} from '../lib/db';
import {buildExport} from '../lib/export';
import {buildMultiOrderExport} from '../lib/multiOrderExport';
import {garmentViews} from '../lib/garmentViews';
import {orderCaption} from '../lib/telegram';
import {calcPrice} from '../../shared/pricing';
import {aggregateMultiOrder,summarizeMultiOrderLine} from '../../shared/multiOrder';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {FIXED_SIZE} from '../../shared/productMode';
import type {Product,ProductOption,Project,MultiOrderLine} from '../../shared/types';
import {mugGlb} from './universalFixtures';

const white={name:'Белый',hex:'#ffffff',dark:false};
const option=(id:string,name:string,rate:number,visual?:ProductOption['visual']):ProductOption=>({
  id,name,properties:[],colors:[white],rates:[rate,rate-20,null,null],...(visual?{visual}:{}),
});
const plain=option('white','Белая',150);
const colored=option('red','Красная ручка и внутренняя часть',180,{fixedColor:'#ffffff',meshColors:[
  {meshKey:'mug_handle',color:'#c00000'},{meshKey:'mug_inner',color:'#c00000'},{meshKey:'mug_rim',color:'#c00000'},
]});
const thermal=option('magic','Хамелеон',260,{fixedColor:'#ffffff',meshColors:[{meshKey:'mug_handle',color:'#111111'}],
  heatReveal:{meshKeys:['mug_body','mug_print'],coldColor:'#101010',hotColor:'#ffffff'}});
const model='12345678-1234-1234-1234-123456789bbb.glb';
const product:Product={id:'mug',name:'Кружка 330 мл',status:'published',version:1,patternId:'',createdAt:'',updatedAt:'',
  productMode:'volume',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'quote',printTechnique:'Сублимация',fabric:'',techniques:[],
  sizes:[{name:FIXED_SIZE,scale:1}],colors:[white],options:[plain,colored,thermal],glbUrl:'/uploads/'+model,
  pieces:[{id:'wrap',name:'Зона нанесения',glbKey:'wrap',side:'other',width:200,height:85,contour:[[0,0],[200,0],[200,85],[0,85]]}],
  glbBindings:[{mesh:'mug_print',role:'print',pieceId:'wrap'},
    ...['mug_body','mug_handle','mug_inner','mug_rim','mug_bottom'].map(mesh=>({mesh,role:'static' as const}))]};
const art='12345678-1234-1234-1234-123456789ccc.png';
function project(optionId:string,quantity=2):Project {return {
  id:'design-'+optionId,productId:product.id,productVersion:1,optionId,color:'#ffffff',size:FIXED_SIZE,quantity,
  technique:'Сублимация',createdAt:'',updatedAt:'',layers:[{id:'art',type:'image',pieceId:'wrap',file:art,
    srcWidthPx:400,srcHeightPx:200,cx:100,cy:42.5,width:150,height:65,rotation:0,visible:true}],
};}
function line(optionId:string,quantity:number):MultiOrderLine {
  const pr=project(optionId,quantity);
  return {id:pr.id,product,project:pr,price:calcPrice({product,project:pr,pricing:DEFAULT_PRICING})};
}
const base=()=>mugGlb();
async function counts(png:Buffer) {
  const img=await loadImage(png),c=createCanvas(img.width,img.height),ctx=c.getContext('2d');
  ctx.drawImage(img,0,0);
  const px=ctx.getImageData(0,0,c.width,c.height).data;
  let red=0,blue=0,dark=0,white=0;
  for(let i=0;i<px.length;i+=4) if(px[i+3]) {
    const [r,g,b]=px.subarray(i,i+3);
    if(r>100&&r>2*g&&r>2*b)red++;
    if(b>100&&b>2*g&&b>2*r)blue++;
    if(Math.max(r,g,b)<65)dark++;
    if(Math.min(r,g,b)>100&&Math.max(r,g,b)-Math.min(r,g,b)<15)white++;
  }
  return {red,blue,dark,white};
}
test('Складские варианты объёмного изделия: отдельные тарифы, сублимация и итог остаются по запросу',()=>{
  const a=line('white',2),b=line('red',26),c=line('magic',1),unknown=line('magic',101),empty=line('red',0);
  for(const l of [a,b,c,unknown,empty])assert.equal(l.price.price,null);
  assert.deepEqual([a.price.knownGarmentTotal,b.price.knownGarmentTotal,c.price.knownGarmentTotal],[300,4160,260]);
  assert.equal(unknown.price.knownGarmentTotal,undefined);
  assert.equal(empty.price.knownGarmentTotal,undefined);
  assert.equal(b.price.dtfGroups?.length,1);
  assert.deepEqual(aggregateMultiOrder([a,b,c,unknown]),{quantity:130,knownTotal:4720,knownPrintTotal:0,
    knownGarmentTotal:4720,total:null,unpricedItems:4});
  assert.equal(summarizeMultiOrderLine(c).optionLabel,'Хамелеон');
});
test('3D ТЗ: цвет ручки и канта из выбранного варианта, хамелеон показан проявленным; карточка каталога холодная',async()=>{
  const texture=createCanvas(400,170),ctx=texture.getContext('2d');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,400,170);
  ctx.fillStyle='#0055ff';ctx.fillRect(80,30,240,110);
  const textures=new Map([['wrap',texture]]);
  const glb=base();
  const [normal]=garmentViews(glb,product,'#ffffff',textures,false,'white');
  const [red]=garmentViews(glb,product,'#ffffff',textures,false,'red');
  const [hot]=garmentViews(glb,product,'#ffffff',textures,false,'magic');
  const [cold]=garmentViews(glb,{...product,options:[thermal]},'#ffffff',new Map(),true);
  const [hotCount,redCount,normalCount,coldCount]=await Promise.all([hot,red,normal,cold].map(counts));
  assert.equal(normalCount.red,0);
  assert.ok(redCount.red>1000);
  assert.ok(hotCount.dark>1000);
  assert.ok(hotCount.blue>5000); // Full artwork visible despite heat coating.
  assert.ok(hotCount.white>5000);
  assert.ok(coldCount.dark>5000);
  assert.equal(coldCount.blue,0);
});
test('Неизменяемый заказ, ZIP, PDF и подпись Telegram сохраняют вариант и известную стоимость изделий',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-volume-variant-production-'));
  const db=new Db(dir);
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  fs.writeFileSync(path.join(db.uploadsDir,model),base());
  const c=createCanvas(400,200),ctx=c.getContext('2d');
  ctx.fillStyle='#0055ff';ctx.fillRect(0,0,400,200);
  const bytes=c.toBuffer('image/png');fs.writeFileSync(path.join(db.uploadsDir,art),bytes);
  const pr=project('magic'),price=calcPrice({product,project:pr,pricing:DEFAULT_PRICING});
  const customer={name:'Тест',phone:'+70000000000',email:'',comment:''};
  const id=db.insertOrder(pr.id,customer,{product,project:pr,price},'2026-01-01');
  const order=db.getOrder(id)!;
  assert.equal(order.price,null);
  assert.equal(order.knownGarmentTotal,520);
  assert.match(orderCaption(order),/Хамелеон/);
  assert.match(orderCaption(order),/520 ₽/);
  assert.match(orderCaption(order),/Печать и итоговая стоимость по запросу/);
  const snap=db.getOrderSnapshot(id)!;
  const opts={...snap,pricing:DEFAULT_PRICING,uploadsDir:db.uploadsDir,includePreview:true,order:{id,date:'2026-01-01',comment:''}};
  const result=await buildExport(opts),archive=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await archive.file('originals/manifest.json')!.async('string'));
  assert.equal(manifest.productOption.id,'magic');
  assert.equal(manifest.productOption.knownGarmentTotal,520);
  assert.deepEqual(manifest.productOption.visual,thermal.visual);
  assert.deepEqual(await archive.file('originals/uploads/'+art)!.async('nodebuffer'),bytes);
  const exported=await loadImage(result.prints[0].png),cv=createCanvas(exported.width,exported.height),cx=cv.getContext('2d');
  cx.drawImage(exported,0,0);
  assert.deepEqual([...cx.getImageData(Math.floor(exported.width/2),Math.floor(exported.height/2),1,1).data],[0,85,255,255]);
  assert.ok((await PDFDocument.load(result.pdf)).getPageCount()>=3);
  assert.ok(result.preview);
  assert.ok(!result.warnings.some(w=>w.includes('3D-превью недоступно')));
});

test('Сочетания одной модели: выбранная схема, свободный цвет ручки и неизменный корпус в снимке и производстве', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-volume-colorway-production-'));
  const db=new Db(dir);
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  fs.writeFileSync(path.join(db.uploadsDir,model),base());
  const c=createCanvas(400,200),ctx=c.getContext('2d');
  ctx.fillStyle='#22aa55';ctx.fillRect(0,0,400,200);
  const bytes=c.toBuffer('image/png');fs.writeFileSync(path.join(db.uploadsDir,art),bytes);
  const way=(id:string,name:string,color:string)=>({id,name,visual:{fixedColor:'#ffffff',menuColorMeshKey:'mug_handle',
    meshColors:['mug_handle','mug_inner','mug_rim'].map(meshKey=>({meshKey,color}))}});
  const parent:ProductOption={...option('combo','Цветная кружка',180),colorways:[
    way('red','Красная','#c00000'),way('blue','Синяя','#0000cc')],
    colorwaySettings:{locked:false,customTargets:{meshKeys:['mug_handle','mug_inner','mug_rim']}}};
  const p={...product,options:[parent]};
  const red:Project={...project('combo'),colorwayId:'red'};
  const custom:Project={...red,colorwayId:'blue',colorwayCustomHex:'#aa00aa'};
  const price=calcPrice({product:p,project:custom,pricing:DEFAULT_PRICING});
  assert.equal(price.knownGarmentTotal,360);
  assert.equal(calcPrice({product:p,project:red,pricing:DEFAULT_PRICING}).knownGarmentTotal,360);
  const orderId=db.insertOrder(custom.id,{name:'Тест',phone:'+70000000000',email:'',comment:''},
    {product:p,project:custom,price},'2026-01-01');
  const order=db.getOrder(orderId)!;
  assert.equal(order.color,'#ffffff');
  assert.equal(order.colorName,undefined);
  assert.equal(order.colorwayId,'blue');
  assert.equal(order.colorwayCustomHex,'#aa00aa');
  assert.equal(order.menuColor?.hex,'#aa00aa');
  assert.equal(order.optionVisual?.meshColors?.[0].color,'#aa00aa');
  assert.match(orderCaption(order),/Синяя/);
  assert.match(orderCaption(order),/Цвет корпуса/);
  assert.match(orderCaption(order),/#AA00AA/);
  const summary=summarizeMultiOrderLine({id:'line',product:p,project:custom,price});
  assert.equal(summary.color,order.color);
  assert.deepEqual(summary.optionVisual,order.optionVisual);
  const snap=db.getOrderSnapshot(orderId)!;
  const opts={...snap,pricing:DEFAULT_PRICING,uploadsDir:db.uploadsDir,includePreview:true,order:{id:orderId,date:'2026-01-01',comment:''}};
  const result=await buildExport(opts),archive=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await archive.file('originals/manifest.json')!.async('string')).productOption;
  assert.equal(manifest.color,'#ffffff');
  assert.equal(manifest.colorwayId,'blue');
  assert.equal(manifest.colorwayName,'Синяя');
  assert.equal(manifest.colorwayCustomHex,'#aa00aa');
  assert.deepEqual(manifest.visual,order.optionVisual);
  assert.deepEqual(await archive.file('originals/uploads/'+art)!.async('nodebuffer'),bytes);
  const alternate=await buildExport({...opts,project:red});
  assert.deepEqual(result.prints[0].png,alternate.prints[0].png);
  assert.ok(result.preview&&alternate.preview);
  assert.notDeepEqual(result.preview,alternate.preview);
  assert.equal(result.warnings.some(w=>w.includes('3D-превью недоступно')),false);
  const [normal]=garmentViews(base(),p,'#ffffff',new Map(),true,'combo','red');
  const [defaultThumb]=garmentViews(base(),p,'#ffffff',new Map(),true);
  assert.deepEqual(normal,defaultThumb);
  const [blueThumb]=garmentViews(base(),p,'#ffffff',new Map(),true,'combo','blue');
  assert.ok((await counts(normal)).red>1000);
  assert.ok((await counts(blueThumb)).blue>1000);
  const items:MultiOrderLine[]=[{id:'colorway',project:custom,product:p,price}];
  const multi=await buildMultiOrderExport({snapshot:{kind:'multi',draftId:'draft',items,totals:aggregateMultiOrder(items)},
    pricing:DEFAULT_PRICING,uploadsDir:db.uploadsDir,order:opts.order});
  const multiArchive=await JSZip.loadAsync(multi.zip);
  const position=JSON.parse(await multiArchive.file('manifest.json')!.async('string')).items[0];
  assert.equal(position.colorwayId,'blue');
  assert.equal(position.color,'#ffffff');
  assert.equal(position.colorwayCustomHex,'#aa00aa');
  assert.deepEqual(position.optionVisual,order.optionVisual);
  assert.match(position.optionLabel,/Синяя.*#AA00AA/);
  // Existing orders never acquire metadata for a variant without schemes.
  const legacy=db.insertOrder('old',{name:'Тест',phone:'+70000000000',email:'',comment:''},
    {product,project:project('red'),price:line('red',2).price},'2026-01-01');
  assert.equal(db.getOrder(legacy)?.colorwayId,undefined);
});
