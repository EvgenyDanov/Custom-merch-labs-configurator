import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import JSZip from 'jszip';
import {PDFDocument} from 'pdf-lib';
import {buildExport,buildPdf} from '../lib/export';
import {garmentViews} from '../lib/garmentViews';
import {orderCaption} from '../lib/telegram';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {calcPrice} from '../../shared/pricing';
import {DTF_NAME,forConstructor} from '../../shared/dtf';
import {FIXED_SIZE,printTechniqueName} from '../../shared/productMode';
import type {Piece,Layer,Product,Project,Order} from '../../shared/types';
import {mugGlb} from './universalFixtures';

const dpi=300/25.4;
const rectangle=(id='wrap',width=200,height=85,side:Piece['side']='other'):Piece=>({
  id,name:id,glbKey:id,side,width,height,contour:[[0,0],[width,0],[width,height],[0,height]],
});
const product=(pieces:Piece[]=[rectangle()],over:Partial<Product>={}):Product=>({
  id:'product',name:'Кружка',status:'published',version:1,patternId:'',pieces,
  sizes:[{name:FIXED_SIZE,scale:1}],baseSize:FIXED_SIZE,productMode:'volume',
  printTechnique:'Сублимация',colors:[{name:'Белый',hex:'#ffffff',dark:false}],
  techniques:[],fabric:'',createdAt:'2026-01-01',updatedAt:'2026-01-01',...over,
});
const textLayer=(id:string,cx:number,cy:number,width:number,height:number,over:Partial<Layer>={}):Layer=>({
  id,pieceId:'wrap',type:'text',text:'TEXT',color:'#003dff',cx,cy,width,height,rotation:0,visible:true,...over,
});
const project=(p:Product,layers:Layer[],over:Partial<Project>={}):Project=>({
  id:'order',productId:p.id,productVersion:1,quantity:1,color:'#ffffff',size:p.sizes[0].name,
  technique:printTechniqueName(p),createdAt:'2026-01-01',updatedAt:'2026-01-01',layers,...over,
});
const quote=(p:Product,pr:Project)=>calcPrice({product:p,project:pr,pricing:DEFAULT_PRICING});
const bounds=(g:{x0:number;y0:number;x1:number;y1:number})=>[g.x0,g.y0,g.x1,g.y1];
const red='12345678-1234-1234-1234-123456789abc.png',green='12345678-1234-1234-1234-123456789def.png';
function uploads(t:TestContext) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-universal-production-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const sources=new Map<string,Buffer>();
  for (const [file,color] of [[red,'#ff0000'],[green,'#00ff00']]) {
    const canvas=createCanvas(200,200),ctx=canvas.getContext('2d');
    ctx.fillStyle=color;ctx.fillRect(0,0,200,200);
    const png=canvas.toBuffer('image/png');sources.set(file,png);fs.writeFileSync(path.join(dir,file),png);
  }
  return {dir,sources};
}
function image(file:string,id:string,cx:number,cy:number,w:number,h:number,over:Partial<Layer>={}) {
  return {...textLayer(id,cx,cy,w,h),type:'image' as const,file,srcWidthPx:1200,srcHeightPx:1200,...over};
}
async function pixels(png:Buffer,points:number[][]) {
  const img=await loadImage(png),c=createCanvas(img.width,img.height),ctx=c.getContext('2d');
  ctx.drawImage(img,0,0);
  return points.map(([x,y])=>[...ctx.getImageData(Math.floor(x*img.width),Math.floor(y*img.height),1,1).data]);
}

test('Объёмное изделие: цена по запросу, один план на зону без форматов и ограничений ДТФ',()=>{
  const p=product([rectangle('wrap',720,100),rectangle('second',100,100)]);
  const pr=project(p,[textLayer('left',-15,50,80,40),textLayer('far',680,50,80,40),
    textLayer('other',50,50,20,20,{pieceId:'second'}),textLayer('outside',-150,50,40,40),
    textLayer('hidden',360,50,300,30,{visible:false})],{quantity:3000,safeMarginMm:0});
  assert.deepEqual(forConstructor(p).techniques,['Сублимация']);
  const result=quote(p,pr);
  assert.equal(result.price,null);
  assert.deepEqual(result.problems,[]);
  assert.equal(result.dtfGroups?.length,2);
  assert.deepEqual(result.dtfGroups?.map(g=>g.layerIndices),[[0,1],[2]]);
  assert.deepEqual(bounds(result.dtfGroups![0]),[0,30,720,70]);
  assert.ok(result.dtfGroups!.every(g=>g.format===undefined));
  assert.ok(result.warnings.some(w=>w.includes('полностью')));
  assert.ok(result.warnings.some(w=>w.includes('менеджер')));
  const empty=quote(p,project(p,[textLayer('outside',-150,50,40,40)]));
  assert.deepEqual(empty.dtfGroups,[]);
  assert.ok(empty.problems.length);
});

test('Шопер: тариф ДТФ сохранился, частичный принт за границей зоны обрезан даже при нулевом отступе',()=>{
  const p=product([rectangle('wrap',300,360,'front')],{
    productMode:'flat',sizeMode:'fixed',printPricing:'dtf',printTechnique:undefined,printMarginMm:0});
  const pr=project(p,[textLayer('cross',-20,110,220,180)],{technique:DTF_NAME,safeMarginMm:0});
  const result=quote(p,pr);
  assert.equal(result.price?.printTotal,320); // clipped 90 × 180 fits A5, not full A3.
  assert.equal(result.price?.lines[0].format,'A5');
  assert.deepEqual(bounds(result.dtfGroups![0]),[0,20,90,200]);
  const legacy=product(p.pieces,{productMode:undefined,sizeMode:undefined,printPricing:undefined});
  const old=quote(legacy,{...pr,technique:DTF_NAME});
  assert.equal(old.price,null);assert.deepEqual(old.dtfGroups,[]); // legacy centre-outside remains rejected.
});

test('Размерные варианты шопера: зоны масштабируются один раз и смешанный тираж сохраняет физический план',()=>{
  const p=product([rectangle('wrap',200,300,'left')],{productMode:'flat',sizeMode:'dimensions',printPricing:'dtf',
    baseSize:'Small',sizes:[{name:'Small',widthCm:30,lengthCm:40,scale:1},{name:'Large',widthCm:45,lengthCm:40,scale:1}]});
  const pr=project(p,[textLayer('one',180,100,100,80)],{size:'Small',quantity:2,sizeQuantities:{Small:1,Large:1}});
  const result=quote(p,pr);
  assert.equal(result.dtfGroups?.length,2);
  assert.deepEqual(result.dtfGroups!.map(g=>bounds(g)),[[130,60,200,140],[220,60,300,140]]);
  assert.equal(result.price?.qty,2);
  // Single-size request already stores layer position in the selected row's coordinates.
  const only=quote(p,{...pr,size:'Large',quantity:1,sizeQuantities:undefined,layers:[{...pr.layers[0],cx:270}]});
  assert.deepEqual(bounds(only.dtfGroups![0]),[220,60,300,140]);
});

test('Развёртка кружки: PNG, альфа, отдельные исходники, PDF и реальный цилиндрический GLB',async t=>{
  const {dir,sources}=uploads(t);
  const model='12345678-1234-1234-1234-123456789aaa.glb';
  fs.writeFileSync(path.join(dir,model),mugGlb());
  const p=product(undefined,{glbUrl:'/uploads/'+model,glbBindings:[{mesh:'mug_print',role:'print',pieceId:'wrap'}]});
  const pr=project(p,[image(red,'r',-10,42,100,40),image(green,'g',185,42,70,40)],{safeMarginMm:5});
  const calculated=quote(p,pr);
  assert.deepEqual(calculated.problems,[]);
  assert.deepEqual(bounds(calculated.dtfGroups![0]),[5,22,195,62]);
  const opts={product:p,project:pr,pricing:DEFAULT_PRICING,uploadsDir:dir,price:calculated};
  const result=await buildExport({...opts,includePreview:true,order:{id:123,date:'2026-01-01',comment:''}});
  assert.equal(result.prints.length,1);
  const print=result.prints[0];
  assert.deepEqual([print.x,print.y,print.w,print.h],[5,22,190,40]);
  assert.equal(print.format,undefined);
  assert.deepEqual(await pixels(print.png,[[.05,.5],[.4,.5],[.9,.5]]),[[255,0,0,255],[0,0,0,0],[0,255,0,255]]);
  const raster=await loadImage(print.png);
  assert.deepEqual([raster.width,raster.height],[Math.round(190*dpi),Math.round(40*dpi)]);
  const phys=print.png.indexOf('pHYs');assert.equal(print.png.readUInt32BE(phys+4),11811);
  const zip=await JSZip.loadAsync(result.zip);
  for (const [file,source] of sources)
    assert.deepEqual(await zip.file('originals/uploads/'+file)!.async('nodebuffer'),source);
  assert.equal(zip.file(/^originals\/layers\/.+\.png$/).length,2);
  const manifest=JSON.parse(await zip.file('originals/manifest.json')!.async('string'));
  assert.deepEqual(manifest.groups,calculated.dtfGroups);
  assert.ok((await PDFDocument.load(result.pdf)).getPageCount()>=3);
  assert.ok(result.preview);
  assert.ok(!result.warnings.some(w=>w.includes('3D-превью недоступно')));
  const pdf=await buildPdf(opts);
  assert.deepEqual(await pixels(pdf.prints[0].thumbnail,[[.05,.5],[.4,.5],[.9,.5]]),[[255,0,0,255],[0,0,0,0],[0,255,0,255]]);
});

test('Непрямоугольная зона: вырез в форме сохраняется в PNG без дополнительного отступа',async t=>{
  const {dir}=uploads(t);
  const piece=rectangle('wrap',100,100);
  piece.contour=[[0,0],[100,0],[100,40],[40,40],[40,100],[0,100]];
  const p=product([piece]); const pr=project(p,[image(red,'r',50,50,100,100)],{safeMarginMm:0});
  const price=quote(p,pr);
  assert.deepEqual(bounds(price.dtfGroups![0]),[0,0,100,100]);
  const result=await buildExport({product:p,project:pr,price,pricing:DEFAULT_PRICING,uploadsDir:dir});
  assert.deepEqual(await pixels(result.prints[0].png,[[.2,.2],[.8,.2],[.2,.8],[.8,.8]]),
    [[255,0,0,255],[255,0,0,255],[255,0,0,255],[0,0,0,0]]);
  assert.equal(result.prints[0].safeCropMm,0);
});

test('GLB кружки: ручная UV-привязка рисует цвет печати, непривязанные меши сохраняют собственный цвет',async()=>{
  const p=product(undefined,{glbBindings:[{mesh:'mug_print',role:'print',pieceId:'wrap'}]});
  const texture=createCanvas(200,85),ctx=texture.getContext('2d');
  ctx.fillStyle='#ff0000';ctx.fillRect(0,0,100,85);
  ctx.fillStyle='#00ff00';ctx.fillRect(100,0,100,85);
  const views=garmentViews(mugGlb(),p,'#0000ff',new Map([['wrap',texture]]));
  assert.equal(views.length,2);
  let redCount=0,greenCount=0,whiteCount=0,blueCount=0;
  for(const png of views) {
    const img=await loadImage(png),c=createCanvas(img.width,img.height),cctx=c.getContext('2d');
    cctx.drawImage(img,0,0);
    const data=cctx.getImageData(0,0,c.width,c.height).data;
    for(let i=0;i<data.length;i+=4) if(data[i+3]) {
      const [r,g,b]=data.subarray(i,i+3);
      if(r>100&&r>2*g&&r>2*b)redCount++;
      if(g>100&&g>2*r&&g>2*b)greenCount++;
      if(b>100&&b>2*r&&b>2*g)blueCount++;
      if(Math.min(r,g,b)>100&&Math.max(r,g,b)-Math.min(r,g,b)<15)whiteCount++;
    }
  }
  assert.ok(redCount>1000&&greenCount>1000&&whiteCount>1000);
  assert.equal(blueCount,0);
});

test('Telegram для безразмерного изделия показывает тираж без внутреннего размера',()=>{
  const order:Order={id:1,projectId:'p',customer:{name:'Тест',phone:'+70000000000',email:'',comment:''},
    productName:'Кружка',status:'new',productMode:'volume',sizeMode:'fixed',size:FIXED_SIZE,quantity:5,
    sizeQuantities:{[FIXED_SIZE]:5},color:'#ffffff',technique:'Сублимация',price:null,problems:[],warnings:[],
    webhook:'none',webhookError:'',telegram:'none',telegramError:'',createdAt:'2026-01-01'};
  const message=orderCaption(order);
  assert.match(message,/5 шт\./);
  assert.match(message,/Сублимация/);
  assert.match(message,/Стоимость по запросу/);
  assert.doesNotMatch(message,/Единый|ДТФ|Размер/);
});

test('Большая развёртка по запросу (в том числе одежда): физический масштаб и архив исходников при ограничении растра',async t=>{
  const {dir,sources}=uploads(t);
  const piece=rectangle('wrap',1300,90,'front');
  const p=product([piece],{productMode:'apparel',sizeMode:'fixed',printPricing:'quote'});
  const pr=project(p,[image(red,'wide',650,45,1200,20)]);
  const price=quote(p,pr);
  assert.deepEqual(price.problems,[]);
  assert.equal(price.dtfGroups?.[0].format,undefined);
  const result=await buildExport({product:p,project:pr,price,pricing:DEFAULT_PRICING,uploadsDir:dir});
  const f=result.prints[0];
  assert.deepEqual([f.w,f.h],[1200,20]);
  assert.ok(f.rasterDpi && f.rasterDpi<300);
  const raster=await loadImage(f.png);
  assert.ok(raster.width<=12000);
  assert.equal(raster.width,Math.round(1200*f.rasterDpi!/25.4));
  const phys=f.png.indexOf('pHYs');assert.equal(f.png.readUInt32BE(phys+4),Math.round(f.rasterDpi!/.0254));
  const zip=await JSZip.loadAsync(result.zip);
  assert.deepEqual(await zip.file('originals/uploads/'+red)!.async('nodebuffer'),sources.get(red));
  assert.ok(zip.file('originals/manifest.json'));
  assert.ok(result.warnings.some(w=>w.includes(f.rasterDpi+' dpi')));
});

test('Запрос стоимости: пустая зона хотя бы одного заказанного габарита отражается в проблемах',()=>{
  const p=product([rectangle('wrap',100,100)],{productMode:'flat',sizeMode:'dimensions',printPricing:'quote',printMarginMm:20,
    baseSize:'Large',sizes:[{name:'Large',scale:1,widthCm:40,lengthCm:40},{name:'Small',scale:1,widthCm:16,lengthCm:16}]});
  const pr=project(p,[textLayer('one',50,50,5,5)],{size:'Large',quantity:2,sizeQuantities:{Large:1,Small:1}});
  const result=quote(p,pr);
  assert.equal(result.dtfGroups?.length,1);
  assert.equal(result.dtfGroups![0].size,'Large');
  assert.match(result.problems.join(' '),/Small/);
});
