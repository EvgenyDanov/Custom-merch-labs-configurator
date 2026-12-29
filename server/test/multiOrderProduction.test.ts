import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import JSZip from 'jszip';
import {PDFArray,PDFDict,PDFDocument,PDFName,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
import {buildExport} from '../lib/export';
import {buildMultiOrderExport,buildMultiOrderPdf,multiOrderFolder} from '../lib/multiOrderExport';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {calcPrice} from '../../shared/pricing';
import {aggregateMultiOrder} from '../../shared/multiOrder';
import {DTF_NAME,initialRates} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import type {Layer,Piece,Product,Project,MultiOrderLine,MultiOrderSnapshot,Pricing} from '../../shared/types';
import {mugGlb,toteGlb} from './universalFixtures';

const red='12345678-4321-1234-4321-123456789abc.png',green='12345678-4321-1234-4321-123456789def.png';
const flatModel='12345678-4321-1234-4321-123456789aaa.glb',cupModel='12345678-4321-1234-4321-123456789bbb.glb';
const dpi=300/25.4;
const piece=(id:string,name:string,width:number,height:number,side:Piece['side']='other'):Piece=>({
  id,name,glbKey:id,side,width,height,contour:[[0,0],[width,0],[width,height],[0,height]],
});
function fixture(t:TestContext) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-multi-production-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const sources=new Map<string,Buffer>();
  for(const [file,color] of [[red,'#ff0000'],[green,'#00ff00']]) {
    const canvas=createCanvas(200,200),ctx=canvas.getContext('2d');
    ctx.fillStyle=color;ctx.fillRect(0,0,200,200);
    const png=canvas.toBuffer('image/png');sources.set(file,png);fs.writeFileSync(path.join(dir,file),png);
  }
  fs.writeFileSync(path.join(dir,flatModel),toteGlb());
  fs.writeFileSync(path.join(dir,cupModel),mugGlb());
  const colors=[{name:'Белый',hex:'#ffffff',dark:false}];
  const base:Product={id:'apparel',name:'Футболка',status:'published',version:1,patternId:'pat',baseSize:'M',
    pieces:[{...piece('front','Перед',300,360,'front'),centerlineX:150,necklineY:10}],
    sizes:[{name:'M',widthCm:38,lengthCm:42,scale:1}],colors,
    glbUrl:'/uploads/'+flatModel,glbBindings:[{mesh:'tote_front',role:'print',pieceId:'front'}],
    options:[{id:'priced',name:'В наличии',colors,properties:[],rates:[970,970,970,970]},
      {id:'unpriced',name:'На заказ',colors,properties:[],rates:[null,null,null,null]}],
    techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
  const mug:Product={...base,id:'mug',name:'Кружка',productMode:'volume',sizeMode:'fixed',baseSize:FIXED_SIZE,
    printPricing:'quote',printTechnique:'Сублимация',printMarginMm:5,techniques:['Сублимация'],fabric:'',options:undefined,
    pieces:[piece('wrap','Развёртка',200,85)],sizes:[{name:FIXED_SIZE,scale:1}],glbUrl:'/uploads/'+cupModel,
    glbBindings:[{mesh:'mug_print',role:'print',pieceId:'wrap'}]};
  const img=(id:string,file:string,pieceId:string,cx:number,cy:number,width:number,height:number,rotation=0):Layer=>({
    id,type:'image',file,pieceId,cx,cy,width,height,rotation,visible:true,srcWidthPx:1200,srcHeightPx:1200,
  });
  const pr=(id:string,p:Product,quantity:number,layers:Layer[],optionId?:string):Project=>({
    id,productId:p.id,productVersion:1,optionId,quantity,size:p.sizes[0].name,color:'#ffffff',
    technique:p.techniques[0],layers,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',
  });
  // Одинаковый SKU, имя, id слоя и имена исходников: разные композиции/тиражи/цены.
  const projects=[pr('a',base,2,[img('same',red,'front',8,60,30,50,90)],'priced'),
    pr('b',base,3,[img('same',red,'front',120,150,30,50,0)],'unpriced'),
    pr('c',mug,4,[img('m',green,'wrap',-10,42,50,90,90)])];
  const products=[base,base,mug];
  const items:MultiOrderLine[]=projects.map((project,i)=>({
    id:'line-'+i,project,product:products[i],price:calcPrice({project,product:products[i],pricing:DEFAULT_PRICING}),
  }));
  const snapshot:MultiOrderSnapshot={kind:'multi',draftId:'draft',items,totals:aggregateMultiOrder(items)};
  // Подменяем текущий прайс после того, как сохранены точные расчёты.
  const changed:Pricing={...DEFAULT_PRICING,dtf:Object.fromEntries(Object.entries(DEFAULT_PRICING.dtf??initialRates).map(([k,row])=>
    [k,row.map(()=>99999)])) as Pricing['dtf']};
  const order={id:123,date:'2026-01-01',comment:'Комментарий ко всему заказу'};
  return {dir,snapshot,sources,opts:{snapshot,pricing:changed,uploadsDir:dir,order}};
}
function coverText(document:PDFDocument,pageIndex=0) {
  const page=document.getPage(pageIndex), fontMaps=new Map<string,Map<string,string>>();
  const fonts=page.node.Resources()?.lookup(PDFName.of('Font'),PDFDict);
  for(const [name,value] of fonts?.entries()??[]) {
    const font=document.context.lookup(value,PDFDict);
    const cmap=document.context.lookup(font.get(PDFName.of('ToUnicode')));
    if(!(cmap instanceof PDFRawStream))continue;
    const source=Buffer.from(decodePDFRawStream(cmap).decode()).toString('ascii');
    const map=new Map<string,string>();
    for(const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for(const pair of block[1].matchAll(/<([\dA-Fa-f]+)>\s*<([\dA-Fa-f]+)>/g)) {
        const chars=pair[2].match(/.{4}/g)??[];
        map.set(pair[1].toUpperCase(),String.fromCharCode(...chars.map(ch=>parseInt(ch,16))));
      }
    }
    fontMaps.set(name.toString(),map);
  }
  const contents=page.node.Contents();
  const streams=contents instanceof PDFArray?contents.asArray().map(ref=>document.context.lookup(ref)).filter((v):v is PDFRawStream=>v instanceof PDFRawStream):
    contents instanceof PDFRawStream?[contents]:[];
  const result:string[]=[];
  for(const stream of streams) {
    const content=Buffer.from(decodePDFRawStream(stream).decode()).toString('ascii');
    let map:Map<string,string>|undefined;
    for(const match of content.matchAll(/(\/[\S]+)\s+[\d.]+\s+Tf|<([\dA-Fa-f]+)>\s*Tj/g)) {
      if(match[1])map=fontMaps.get(match[1]);
      else if(map)result.push((match[2].match(/.{4}/g)??[]).map(g=>map!.get(g.toUpperCase())??'?').join(''));
    }
  }
  return result.join('\n');
}
async function pixels(png:Buffer,points:number[][]) {
  const img=await loadImage(png),c=createCanvas(img.width,img.height),ctx=c.getContext('2d');
  ctx.drawImage(img,0,0);
  return points.map(([x,y])=>[...ctx.getImageData(Math.floor(x*img.width),Math.floor(y*img.height),1,1).data]);
}

test('Смешанный заказ: отдельные папки по позиции, точный замороженный прайс, обрезанные PNG/исходники и общее ТЗ',async t=>{
  const {opts,dir,snapshot,sources}=fixture(t);
  assert.equal(snapshot.totals.quantity,9);
  assert.equal(snapshot.totals.unpricedItems,2);
  assert.equal(snapshot.totals.total,null);
  assert.equal(snapshot.totals.knownTotal,snapshot.items[0].price.price!.total+snapshot.items[1].price.price!.total);
  assert.equal(snapshot.items[2].price.price,null);
  const logo=createCanvas(400,100),logoCtx=logo.getContext('2d');
  logoCtx.fillStyle='#ff00ff';logoCtx.fillRect(0,0,400,100);
  const result=await buildMultiOrderExport({...opts,includePreview:true,pdfLogo:logo.toBuffer('image/png')});
  assert.ok(result.preview);
  const preview=await loadImage(result.preview!);
  assert.ok(preview.width<=1440&&preview.height<=1600);
  const previewCtx=createCanvas(preview.width,preview.height).getContext('2d');previewCtx.drawImage(preview,0,0);
  const logoArea=previewCtx.getImageData(1000,18,440,72).data;
  let left=440,right=-1,top=72,bottom=-1;
  for(let y=0;y<72;y++)for(let x=0;x<440;x++){
    const i=(y*440+x)*4;
    if(logoArea[i]>220&&logoArea[i+1]<40&&logoArea[i+2]>220){
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
  }
  assert.ok(right>left&&bottom>top,'Общая карточка Telegram содержит логотип ТЗ');
  assert.ok(Math.abs((right-left+1)/(bottom-top+1)-4)<.15,'Пропорции логотипа не искажены');
  const zip=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await zip.file('manifest.json')!.async('string'));
  assert.deepEqual(manifest.totals,snapshot.totals);
  assert.deepEqual(manifest.items.map((item:{folder:string})=>item.folder),['01_Футболка','02_Футболка','03_Кружка']);
  assert.deepEqual(await zip.file('techcard.pdf')!.async('nodebuffer'),result.pdf);
  let page=2;
  for(const [i,item] of snapshot.items.entries()) {
    const folder=manifest.items[i].folder;
    assert.deepEqual(manifest.items[i].price,item.price);
    assert.deepEqual(manifest.items[i].quantity,item.project.quantity);
    const card=await PDFDocument.load(await zip.file(folder+'/techcard.pdf')!.async('nodebuffer'));
    assert.equal(manifest.items[i].pages.from,page);
    assert.equal(manifest.items[i].pages.to,page+card.getPageCount()-1);
    page+=card.getPageCount();
    const files=Object.keys(zip.files).filter(name=>name.startsWith(folder+'/prints/')&&name.endsWith('.png'));
    assert.equal(files.length,1);
    const png=await zip.file(files[0])!.async('nodebuffer');
    const image=await loadImage(png),plan=item.price.dtfGroups![0];
    assert.deepEqual([image.width,image.height],[Math.round((plan.x1-plan.x0)*dpi),Math.round((plan.y1-plan.y0)*dpi)]);
    const phys=png.indexOf('pHYs');assert.equal(png.readUInt32BE(phys+4),11811);
    const originalFile=item.project.layers[0].file!;
    assert.deepEqual(await zip.file(folder+'/originals/uploads/'+originalFile)!.async('nodebuffer'),sources.get(originalFile));
    const layers=JSON.parse(await zip.file(folder+'/originals/manifest.json')!.async('string'));
    assert.deepEqual(layers.groups,item.price.dtfGroups);
    assert.equal(layers.layers[0].layer.rotation,item.project.layers[0].rotation);
    assert.deepEqual(await pixels(png,[[.5,.5]]),[i===2?[0,255,0,255]:[255,0,0,255]]);
    // Одинаковый SKU не сливается и не переиспользует файлы соседней позиции.
    assert.equal(item.price.dtfGroups![0].size,item.project.size);
  }
  assert.notDeepEqual(snapshot.items[0].price.dtfGroups?.[0],snapshot.items[1].price.dtfGroups?.[0]);
  const combined=await PDFDocument.load(result.pdf);
  assert.match(combined.getTitle()!,/Сводное техническое задание/);
  assert.equal(combined.getPageCount(),page-1);
  const cover=coverText(combined);
  assert.match(cover,/Футболка/);assert.match(cover,/Кружка/);
  assert.match(cover,/По запросу/);assert.match(cover,/Изделие по запросу/);
  assert.match(cover,/Известная часть суммы/);
  assert.match(cover,/Итог не окончательный/);
  assert.ok(result.warnings.every(w=>/^0[1-3]_/.test(w)));
  // Старый одиночный экспорт остаётся с прежней структурой, без общей обложки и новых префиксов.
  const first=snapshot.items[0];
  const single=await buildExport({product:first.product,project:first.project,price:first.price,
    pricing:opts.pricing,uploadsDir:dir,order:opts.order});
  const old=await JSZip.loadAsync(single.zip);
  assert.ok(old.file('techcard.pdf'));assert.equal(old.file('manifest.json'),null);
  const standaloneName=single.prints[0].name;
  assert.deepEqual(await zip.file('01_Футболка/prints/'+standaloneName)!.async('nodebuffer'),single.prints[0].png);
  assert.equal((await PDFDocument.load(single.pdf)).getPageCount(),manifest.items[0].pages.to-manifest.items[0].pages.from+1);
});

test('Сводный PDF без ZIP независимо от архивного ограничения, безопасные уникальные имена и многостраничное оглавление',async t=>{
  const {opts,snapshot,dir}=fixture(t);
  // 8 позиций обеспечивают 2 страницы оглавления; дешёвые текстовые модели без GLB.
  const repeated=snapshot.items[0];
  const items=Array.from({length:8},(_,i):MultiOrderLine=>{
    const product={...repeated.product,glbUrl:undefined,name:i===0?'../Футболка / ?':repeated.product.name};
    const project={...repeated.project,id:'repeat-'+i,layers:[{...repeated.project.layers[0],
      file:undefined,type:'text' as const,text:'TEXT',color:'#003dff'}]};
    return {id:'repeat-'+i,product,project,price:calcPrice({product,project,pricing:DEFAULT_PRICING})};
  });
  const many={...snapshot,items,totals:aggregateMultiOrder(items)};
  const pdfOnly=await buildMultiOrderPdf({...opts,snapshot:many});
  assert.equal('zip' in pdfOnly,false);
  const pdf=await PDFDocument.load(pdfOnly.pdf);
  assert.ok(pdf.getPageCount()>16);
  assert.match(coverText(pdf,0),/Оглавление 1 \/ 2/);
  assert.match(coverText(pdf,1),/Оглавление 2 \/ 2/);
  assert.equal(many.totals.total,many.totals.knownTotal);
  assert.match(coverText(pdf),/Итого за заказ/);
  assert.equal(multiOrderFolder(0,'../../Футболка / ?'),'01_Футболка');
  assert.equal(multiOrderFolder(1,'../../Футболка / ?'),'02_Футболка');
  // Эмулируем очень большую загрузку без многосотмегабайтного временного файла.
  const original=fs.statSync;
  const source=path.join(dir,red);
  t.mock.method(fs,'statSync',(file:fs.PathLike,...args:unknown[])=>{
    if(String(file)===source)return {...original(file),size:257*1024*1024};
    return Reflect.apply(original,fs,[file,...args]);
  });
  await assert.rejects(buildMultiOrderExport(opts),/256 МБ/);
  // Только PDF не использует архивный лимит и по-прежнему включает все позиции.
  const smallPdf=await buildMultiOrderPdf(opts);
  assert.ok((await PDFDocument.load(smallPdf.pdf)).getPageCount()>=10);
});

test('Архив с чрезмерным растровым планом отклоняется до рендера',async t=>{
  const {opts,snapshot}=fixture(t);
  const base=snapshot.items[0];
  const pieces=Array.from({length:13},(_,i)=>piece('zone'+i,'Деталь '+i,380,480,'other'));
  const product:Product={...base.product,pieces,glbUrl:undefined,glbBindings:undefined};
  const project:Project={...base.project,layers:pieces.map((p,i)=>({
    id:'layer'+i,pieceId:p.id,type:'text',text:'TEXT',color:'#003dff',cx:190,cy:240,
    width:380,height:480,rotation:0,visible:true,
  })),safeMarginMm:0};
  const line:MultiOrderLine={...base,product,project,price:calcPrice({product,project,pricing:DEFAULT_PRICING})};
  assert.equal(line.price.dtfGroups?.length,13);
  assert.ok(line.price.dtfGroups!.every(p=>p.x1-p.x0===380&&p.y1-p.y0===480));
  const oversized={...snapshot,items:[line],totals:aggregateMultiOrder([line])};
  await assert.rejects(buildMultiOrderExport({...opts,snapshot:oversized}),/объём растровой печати слишком велик/);
});

test('Ограничение байтов позиции прекращает рендер раньше накопления PNG, обычный одиночный экспорт не ограничен новым бюджетом',async t=>{
  const {opts,snapshot,dir}=fixture(t);
  const first=snapshot.items[0];
  const options={product:first.product,project:first.project,price:first.price,
    pricing:opts.pricing,uploadsDir:dir,order:opts.order};
  await assert.rejects(buildExport({...options,maxArchiveBytes:1}),
    (error:unknown)=>error instanceof Error && (error as Error&{status?:number}).status===413 && /безопасный размер/.test(error.message));
  const ordinary=await buildExport(options);
  assert.ok(ordinary.zip.length>1);
});

test('ТЗ и архив для включённой сублимации: отдельной цены печати нет, план и файлы неизменны',async t=>{
  const {opts,snapshot,dir,sources}=fixture(t);
  const old=snapshot.items[2];
  const product:Product={...old.product,quotePriceIncludesPrint:true,garmentRates:[660,660,660,660]};
  const bundled:MultiOrderLine={...old,product,price:calcPrice({product,project:old.project,pricing:DEFAULT_PRICING})};
  assert.equal(bundled.price.price?.includesPrint,true);
  assert.equal(bundled.price.price?.total,2640);
  assert.deepEqual(bundled.price.dtfGroups,old.price.dtfGroups);
  const items=[snapshot.items[0],bundled];
  const together={...snapshot,items,totals:aggregateMultiOrder(items)};
  const result=await buildMultiOrderExport({...opts,snapshot:together});
  const doc=await PDFDocument.load(result.pdf),cover=coverText(doc);
  assert.match(cover,/Печать отдельно/);
  assert.match(cover,/Изделия без нанесения/);
  assert.match(cover,/Изделия с нанесением/);
  assert.match(cover,/Нанесение включено/);
  const zip=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await zip.file('manifest.json')!.async('string'));
  assert.deepEqual(manifest.items[1].price,bundled.price);
  const folder=multiOrderFolder(1,product.name);
  const singleManifest=JSON.parse(await zip.file(folder+'/originals/manifest.json')!.async('string'));
  assert.deepEqual(singleManifest.price,bundled.price.price);
  assert.deepEqual(singleManifest.groups,old.price.dtfGroups);
  const itemPdf=await PDFDocument.load(await zip.file(folder+'/techcard.pdf')!.async('uint8array'));
  const itemText=itemPdf.getPages().map((_,i)=>coverText(itemPdf,i)).join('\n');
  assert.match(itemText,/Нанесение включено в стоимость изделий/);
  assert.doesNotMatch(itemText,/Печать — 0|Печать и итоговая стоимость уточняются|Стоимость нанесения уточнит менеджер/);
  // The trusted prior quote planning remains the production source of truth.
  const legacy=await buildExport({product:old.product,project:old.project,price:old.price,
    pricing:opts.pricing,uploadsDir:dir,order:opts.order});
  assert.deepEqual(await zip.file(folder+'/prints/'+legacy.prints[0].name)!.async('nodebuffer'),legacy.prints[0].png);
  const original=old.project.layers[0].file!;
  assert.deepEqual(await zip.file(folder+'/originals/uploads/'+original)!.async('nodebuffer'),sources.get(original));
  const allBundled={...snapshot,items:[bundled],totals:aggregateMultiOrder([bundled])};
  const justBundled=await buildMultiOrderPdf({...opts,snapshot:allBundled});
  const justCover=coverText(await PDFDocument.load(justBundled.pdf));
  assert.match(justCover,/Изделия с нанесением/);
  assert.doesNotMatch(justCover,/Печать отдельно|Известная стоимость печати|Изделия без нанесения/);
});
