import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage, type Canvas } from '@napi-rs/canvas';
import { PDFDocument, rgb, type PDFImage, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import JSZip from 'jszip';
import type { MultiOrderLine, MultiOrderSnapshot, Pricing } from '../../shared/types';
import type { TypographyFontId } from '../../shared/textTypography';
import { MAX_ORDER_DRAFT_ITEMS, bundledPrintSubtotal } from '../../shared/multiOrder';
import { optionLabel, optionVisual, selectedColorway, optionMenuColor } from '../../shared/productOptions';
import { supplierColorLabel } from '../../shared/supplierPalettes';
import { variants } from '../../shared/sizing';
import { combinedPrintPlans,hasMixedPrintPlans,snapshotTechniqueLabel } from '../../shared/printPlanLabels';
import { groupPrints, layerExtent, sizeScale } from '../../shared/prints';
import { isApparel, printPricingMode } from '../../shared/productMode';
import { printSafeZone, printTouchesMargin, type PrintSafeZone } from '../../shared/printSafeZone';
import { pointInPolygon } from '../../shared/geometry';
import { buildExport, buildPdf, uploadPath } from './export';
import { drawPreviewBrand } from './orderPreview';
import { HttpError } from './guards';

interface MultiOrderExportOptions {
  snapshot: MultiOrderSnapshot;
  pricing: Pricing;
  uploadsDir: string;
  registerCustomFont?: (id:TypographyFontId)=>void;
  pdfLogo?: Buffer;
  order: { id:number;date:string;comment:string };
  includePreview?: boolean;
}
interface MultiOrderPdfResult {
  pdf: Buffer;
  warnings: string[];
  preview?: Buffer;
}
interface MultiOrderExportResult extends MultiOrderPdfResult {
  zip: Buffer;
  /** The exact UTF-8 bytes written to the root ZIP manifest. */
  manifest: Buffer;
}

const FONT=fileURLToPath(new URL('../assets/fonts/DejaVuSans.ttf',import.meta.url));
const MAX_ARCHIVE_BYTES=256*1024*1024;
const MAX_PDF_BYTES=64*1024*1024;
const MAX_PAGES=300;
const MAX_LINE_RENDER_PIXELS=300_000_000, MAX_ORDER_RENDER_PIXELS=1_200_000_000;
const PX_PER_MM=300/25.4, MAX_RASTER_SIDE=12000, MAX_ORIGINAL_PIXELS=32_000_000;
// Только ограничения сводного архива; одиночный экспорт остаётся неизменным.
const archiveLimit=()=>new HttpError(413,'Общий архив превышает безопасный размер 256 МБ. Скачайте сводный PDF или разделите заказ на несколько заявок.');
const pdfLimit=()=>new HttpError(413,'Общее техническое задание слишком велико. Разделите заказ на несколько заявок.');
const rasterLimit=()=>new HttpError(413,'Суммарный объём растровой печати слишком велик. Скачайте сводный PDF или разделите заказ на несколько заявок.');
const number=(n:number)=>String(n).padStart(2,'0');
const rub=(n:number)=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(n)+' ₽';

export function multiOrderFolder(index:number,name:string) {
  // Уникальный префикс позиции предотвращает коллизии одинаковых SKU/имён.
  const part=[...name.normalize('NFC').replace(/[^\p{L}\p{N}\s._-]/gu,' ').trim()
    .replace(/\s+/gu,'_').replace(/^[._-]+|[._-]+$/gu,'')].slice(0,64).join('').replace(/[ ._-]+$/u,'');
  return number(index+1)+'_'+(part||'Изделие');
}
function itemCost(line:MultiOrderLine) {
  const result=line.price.price;
  if (!result) return line.price.knownGarmentTotal!==undefined
    ? {main:'Изделия '+rub(line.price.knownGarmentTotal),sub:'Печать по запросу'}
    : {main:'По запросу',sub:''};
  return result.includesPrint ? {main:rub(result.total),sub:'Нанесение включено'} : result.garmentTotal===null ? {main:rub(result.total),sub:'Изделие по запросу'} : {main:rub(result.total),sub:''};
}
function itemDetail(line:MultiOrderLine) {
  const {product,project}=line;
  const color=project.supplierColor?supplierColorLabel(project.supplierColor):project.color.toUpperCase();
  const way=selectedColorway(product,project.optionId,project.colorwayId);
  const menuColor=way?optionMenuColor(product,project.optionId,way.id,project.colorwayCustomHex):undefined;
  return [optionLabel(product,project.optionId,way?.id,project.colorwayCustomHex),way?'Корпус '+color:color,menuColor?'Цвет сочетания '+menuColor.hex.toUpperCase():undefined,snapshotTechniqueLabel(project,line.price)].filter(Boolean).join(' · ');
}

const W=842,H=595, M=30, ROWS=7;
const ink=rgb(.10,.14,.19), muted=rgb(.32,.37,.43), pale=rgb(.96,.97,.98), border=rgb(.81,.84,.88), orange=rgb(.98,.37,.06);
async function createCover(opts:MultiOrderExportOptions) {
  const document=await PDFDocument.create();
  document.registerFontkit(fontkit);
  document.setTitle('Сводное техническое задание · Заявка №'+opts.order.id);
  const font=await document.embedFont(fs.readFileSync(FONT),{subset:true});
  const charset=new Set(font.getCharacterSet());
  const safe=(s:string)=>[...s].map(c=>charset.has(c.codePointAt(0)!)?c:'?').join('');
  function text(pg:PDFPage,raw:string,x:number,top:number,size=10,color=ink,max=W-M-x) {
    const value=safe(raw.replace(/[\x00-\x1f\x7f]/g,' '));
    if(!value) return;
    const width=font.widthOfTextAtSize(value,size);
    if(width>max) {
      // Не превращаем длинные названия в нечитаемые буквы; полный текст остаётся в ТЗ позиции и manifest.
      const fit=Math.max(8,size*max/width);
      if(font.widthOfTextAtSize(value,fit)<=max) size=fit;
      else {
        const glyphs=[...value];
        while(glyphs.length && font.widthOfTextAtSize(glyphs.join('')+'…',fit)>max)glyphs.pop();
        pg.drawText(glyphs.join('')+'…',{x,y:pg.getHeight()-top,size:fit,font,color});
        return;
      }
    }
    pg.drawText(value,{x,y:pg.getHeight()-top,size,font,color});
  }
  function rect(pg:PDFPage,x:number,top:number,width:number,height:number,color=pale) {
    pg.drawRectangle({x,y:H-top-height,width,height,color});
  }
  let logo:PDFImage|undefined;
  if(opts.pdfLogo) logo=await document.embedPng(opts.pdfLogo);
  const {totals,items}=opts.snapshot;
  const bundled=bundledPrintSubtotal(items);
  const blank=Math.max(0,Math.round((totals.knownGarmentTotal-bundled)*100)/100);
  const coverCount=Math.ceil(items.length/ROWS);
  const covers:PDFPage[]=[];
  for(let i=0;i<coverCount;i++) {
    const pg=document.addPage([W,H]);covers.push(pg);
    rect(pg,M,20,5,39,orange);
    text(pg,'Сводное техническое задание',M+15,43,23,ink,580);
    text(pg,'Заявка №'+opts.order.id+'  ·  '+opts.order.date.slice(0,10).split('-').reverse().join('.'),M+15,60,11,muted,580);
    if(logo) {
      const fit=logo.scaleToFit(140,32);
      pg.drawImage(logo,{...fit,x:W-M-fit.width,y:H-43-fit.height/2});
    } else text(pg,'CUSTOM MERCH',681,44,13,ink,131);
    pg.drawLine({start:{x:M,y:H-73},end:{x:W-M,y:H-73},color:border,thickness:1});
    const cards=[
      {label:'Позиций / изделий',value:items.length+' / '+totals.quantity+' шт.'},
      ...(!bundled?[{label:'Известная стоимость печати',value:rub(totals.knownPrintTotal)},
        {label:'Известная стоимость изделий',value:rub(totals.knownGarmentTotal)}]:[
        ...(totals.knownPrintTotal>0?[{label:'Печать отдельно',value:rub(totals.knownPrintTotal)}]:[]),
        ...(blank>0?[{label:'Изделия без нанесения',value:rub(blank)}]:[]),
        {label:'Изделия с нанесением',value:rub(bundled)},
      ]),
      {label:totals.total===null?'Известная часть суммы':'Итого за заказ',value:rub(totals.total??totals.knownTotal)},
    ];
    const cardW=(W-2*M-(cards.length-1)*7)/cards.length;
    cards.forEach((card,j)=>{
      const x=M+j*(cardW+7);
      rect(pg,x,84,cardW,57);
      text(pg,card.label,x+10,102,9,muted,cardW-20);
      text(pg,card.value,x+10,126,17,ink,cardW-20);
    });
    text(pg,totals.total===null
      ? 'Итог не окончательный: у '+totals.unpricedItems+' поз. требуется уточнить стоимость.'
      : 'Стоимость указана по сохранённому расчёту каждой позиции.',M,160,11,totals.total===null?rgb(.68,.27,.03):muted);
    rect(pg,M,175,W-2*M,24,ink);
    for(const [label,x,width] of [['№',M+9,28],['Изделие / нанесение',M+45,359],
      ['Тираж',M+404,75],['Стоимость',M+490,160],['Листы ТЗ',M+667,95]] as const)
      text(pg,label,x,191,10,rgb(1,1,1),width);
    text(pg,'В архиве каждая позиция вынесена в отдельную нумерованную папку.',M,550,9,muted,700);
    text(pg,'Оглавление '+(i+1)+' / '+coverCount,M,575,9,muted,160);
    text(pg,'Лист '+(i+1),W-M-65,575,9,muted,65);
  }
  function addLine(index:number,line:MultiOrderLine,startPage:number,endPage:number) {
    const page=covers[Math.floor(index/ROWS)], row=index%ROWS, y=199+row*47;
    if(row%2===0) rect(page,M,y,W-2*M,47);
    text(page,number(index+1),M+9,y+19,11,orange,28);
    text(page,line.product.name,M+45,y+17,12,ink,350);
    text(page,itemDetail(line),M+45,y+34,8.5,muted,350);
    text(page,line.project.quantity+' шт.',M+404,y+22,11,ink,75);
    const cost=itemCost(line);
    text(page,cost.main,M+490,y+(cost.sub?16:22),11,ink,160);
    if(cost.sub) text(page,cost.sub,M+490,y+34,9,muted,160);
    text(page,startPage===endPage?String(startPage):startPage+'–'+endPage,M+667,y+22,11,ink,95);
    page.drawLine({start:{x:M,y:H-y-47},end:{x:W-M,y:H-y-47},color:border,thickness:.5});
  }
  function stamp(page:PDFPage,index:number) {
    // Маленькая отметка позиции на сводных листах. Оригинальный PDF позиции не изменяем.
    text(page,'Поз. '+number(index+1),page.getWidth()-190,page.getHeight()-21,9,muted,78);
  }
  return {document,addLine,stamp};
}

async function createPreview(opts:MultiOrderExportOptions) {
  if(!opts.includePreview)return undefined;
  GlobalFonts.registerFromPath(FONT,'DejaVu Sans');
  const cols=opts.snapshot.items.length>4?3:2, rows=Math.ceil(opts.snapshot.items.length/cols);
  const width=1440, tileW=(width-64-16*(cols-1))/cols, tileH=Math.min(300,Math.floor((1600-110-(rows-1)*16)/rows));
  const canvas=createCanvas(width,110+rows*tileH+16*(rows-1));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#edf0f5';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#ff781e';ctx.fillRect(32,26,6,56);
  ctx.fillStyle='#19212e';ctx.font='bold 33px "DejaVu Sans"';ctx.fillText('Заявка №'+opts.order.id,52,54);
  ctx.font='23px "DejaVu Sans"';ctx.fillText(opts.snapshot.items.length+' поз. · '+opts.snapshot.totals.quantity+' шт.',52,83);
  await drawPreviewBrand(ctx,width-32,54,65,opts.pdfLogo);
  let available=0;
  async function add(index:number,line:MultiOrderLine,preview?:Buffer) {
    const x=32+(index%cols)*(tileW+16),y=100+Math.floor(index/cols)*(tileH+16);
    ctx.fillStyle='#ffffff';ctx.fillRect(x,y,tileW,tileH);
    ctx.fillStyle='#19212e';ctx.font='bold 23px "DejaVu Sans"';
    ctx.fillText(number(index+1)+' · '+line.product.name+
      (optionVisual(line.product,line.project.optionId,line.project.colorwayId,line.project.colorwayCustomHex)?' · '+([line.product.options?.find(o=>o.id===line.project.optionId)?.name,selectedColorway(line.product,line.project.optionId,line.project.colorwayId)?.name,line.project.colorwayCustomHex?.toUpperCase()].filter(Boolean).join(' · ')):''),x+13,y+30,tileW-26);
    ctx.fillStyle='#526071';ctx.font='19px "DejaVu Sans"';
    ctx.fillText(line.project.quantity+' шт. · '+itemCost(line).main+
      (line.price.price?.includesPrint?' · с нанесением':'')+
      (hasMixedPrintPlans(line.price)?' · '+snapshotTechniqueLabel(line.project,line.price):''),x+13,y+57,tileW-26);
    if(preview) {
      try {
        const img=await loadImage(preview);
        const sy=Math.round(img.height*.1),sh=img.height-sy;
        const k=Math.min((tileW-24)/img.width,(tileH-71)/sh);
        ctx.drawImage(img,0,sy,img.width,sh,x+(tileW-img.width*k)/2,y+65+(tileH-70-sh*k)/2,img.width*k,sh*k);
        available++;return;
      } catch { /* PDF/архив содержат все позиции независимо от картинки Telegram. */ }
    }
    ctx.fillStyle='#8090a1';ctx.font='18px "DejaVu Sans"';
    ctx.fillText('Макет — в техническом задании',x+13,y+tileH/2,tileW-26);
  }
  return {add,finish:()=>available?canvas.toBuffer('image/jpeg',85):undefined};
}

/** Оценка нагрузки перед тяжёлым рендером ZIP. Считаем только уникальные
 * производственные группы, как buildExport: одинаковые файлы по размерному ряду
 * не завышают лимит. Цена и состав групп берутся исключительно из снимка.
 */
function plannedRasterWork(line:MultiOrderLine) {
  const keys=new Set<string>();
  let pixels=0;
  for(const {product,project} of variants(line.product,line.project)) {
    const scale=sizeScale(product,project.size);
    const forceClip=!isApparel(product), bounded=forceClip||printPricingMode(product)==='quote';
    const margin=project.safeMarginMm??(forceClip?product.printMarginMm:0);
    const marginMm=typeof margin==='number'&&Number.isFinite(margin)&&margin>0?margin:0;
    const zones=new Map<string,PrintSafeZone>();
    const plans=combinedPrintPlans(line.price);
    const groups=plans===undefined
      ? groupPrints(product,project).prints.map(g=>({...g,indices:g.layers.map(l=>project.layers.indexOf(l)),planned:false,screen:false}))
      : plans.filter(g=>g.size===project.size).map(g=>{
        const piece=product.pieces.find(p=>p.id===g.pieceId);
        const layers=g.layerIndices.map(i=>project.layers[i]);
        if(!piece||layers.some(l=>!l)||!layers.length)throw new HttpError(422,'В снимке позиции повреждён план печати.');
        return {...g,piece,layers,indices:g.layerIndices,planned:true,screen:line.price.screenGroups?.some(s=>s===g)??false};
      });
    const mm=(v:number)=>Math.round(v*scale*1e6);
    for(const g of groups) {
      const w=(g.x1-g.x0)*scale,h=(g.y1-g.y0)*scale;
      if(!(w>0&&h>0&&Number.isFinite(w)&&Number.isFinite(h))) throw new HttpError(422,'В снимке позиции повреждён размер нанесения.');
      let crop:PrintSafeZone|undefined;
      if(forceClip||marginMm) {
        let zone=zones.get(g.piece.id);
        if(!zone){zone=printSafeZone(g.piece.contour,marginMm/scale);zones.set(g.piece.id,zone);}
        if(forceClip||g.layers.some(l=>printTouchesMargin(zone!,l)||
          !zone!.inner.reduce((inside,ring)=>inside!==pointInPolygon(l.cx,l.cy,ring),false))) crop=zone;
      }
      const key=createHash('sha256').update(JSON.stringify([g.indices,mm(g.x1-g.x0),mm(g.y1-g.y0),
        g.layers.map(l=>[mm(l.cx-g.x0),mm(l.cy-g.y0),mm(l.width),mm(l.height),l.rotation]),
        ...(crop?[[marginMm,crop.inner.map(r=>r.map(([x,y])=>[mm(x-g.x0),mm(y-g.y0)]))]]:[])])).digest('hex');
      if(keys.has(key))continue;
      keys.add(key);
      // Та же ограниченная плотность крупных универсальных развёрток, что в renderPrint.
      const dpi=bounded||g.screen?Math.min(300,Math.max(1,Math.floor(25.4*Math.min(
        (MAX_RASTER_SIDE-1)/Math.max(w,h),Math.sqrt((MAX_ORIGINAL_PIXELS-100000)/(w*h)))))):300;
      const wp=Math.max(1,Math.round(w*dpi/25.4)),hp=Math.max(1,Math.round(h*dpi/25.4));
      if(wp>MAX_RASTER_SIDE||hp>MAX_RASTER_SIDE)throw rasterLimit();
      pixels+=wp*hp;
      if(g.planned&&crop) {
        // Отдельный неотрезанный композит создаётся, лишь если укладывается в лимиты
        // originals/prints. Считаем и его, чтобы не скрыть дополнительную нагрузку.
        const ext=g.layers.map(layerExtent);
        const ow=Math.round((Math.max(...ext.map(e=>e.x1))-Math.min(...ext.map(e=>e.x0)))*scale*PX_PER_MM);
        const oh=Math.round((Math.max(...ext.map(e=>e.y1))-Math.min(...ext.map(e=>e.y0)))*scale*PX_PER_MM);
        if(ow>0&&oh>0&&ow<=MAX_RASTER_SIDE&&oh<=MAX_RASTER_SIDE&&ow*oh<=MAX_ORIGINAL_PIXELS)pixels+=ow*oh;
      }
      if(pixels>MAX_LINE_RENDER_PIXELS)throw rasterLimit();
    }
  }
  return pixels;
}

function checkSnapshot(opts:MultiOrderExportOptions,archive:boolean) {
  const items=opts.snapshot.items;
  if(!items.length||items.length>MAX_ORDER_DRAFT_ITEMS||items.some(item=>!item.price))
    throw new HttpError(422,'Некорректный снимок состава заказа.');
  if(!archive)return;
  // Предварительно ограничиваем массу исходных загрузок. Считаем отдельно для каждой
  // позиции, потому что одинаковый исходник в разных папках должен сохраняться независимо.
  let size=0;
  for(const item of items) {
    const names=new Set(item.project.layers.filter(l=>l.visible&&l.type==='image'&&l.file).map(l=>l.file!));
    for(const file of names) {
      const source=uploadPath(opts.uploadsDir,file);
      if(source && fs.existsSync(source))size+=fs.statSync(source).size;
    }
  }
  if(size>MAX_ARCHIVE_BYTES)throw archiveLimit();
  let totalPixels=0;
  for(const item of items) {
    totalPixels+=plannedRasterWork(item);
    if(totalPixels>MAX_ORDER_RENDER_PIXELS)throw rasterLimit();
  }
}

async function prepare(opts:MultiOrderExportOptions,archive?:JSZip) {
  checkSnapshot(opts,!!archive);
  const {document,addLine,stamp}=await createCover(opts);
  let preview:Awaited<ReturnType<typeof createPreview>>;
  try {preview=await createPreview(opts);} catch { /* Превью не критично для документов. */ }
  const warnings:string[]=[];
  const manifestItems:unknown[]=[];
  let pdfBytes=0, archiveBytes=0, archiveCompressedBytes=0;
  for(const [index,line] of opts.snapshot.items.entries()) {
    // Один товар за раз. Цена и план печати только из immutable снимка, без повторного расчёта.
    const options={product:line.product,project:line.project,price:line.price,pricing:opts.pricing,
      uploadsDir:opts.uploadsDir,registerCustomFont:opts.registerCustomFont,pdfLogo:opts.pdfLogo,
      order:opts.order,includePreview:!!preview,...(archive?{maxArchiveBytes:MAX_ARCHIVE_BYTES-archiveBytes}:{})};
    const folder=multiOrderFolder(index,line.product.name);
    const result=archive ? await buildExport(options) : await buildPdf(options);
    const {pdf,preview:itemPreview,warnings:itemWarnings}=result;
    pdfBytes+=pdf.byteLength;
    if(pdfBytes>MAX_PDF_BYTES)throw pdfLimit();
    const itemDocument=await PDFDocument.load(pdf);
    if(document.getPageCount()+itemDocument.getPageCount()>MAX_PAGES)throw pdfLimit();
    const startPage=document.getPageCount()+1;
    const pages=await document.copyPages(itemDocument,itemDocument.getPageIndices());
    pages.forEach(page=>{document.addPage(page);stamp(page,index);});
    const endPage=document.getPageCount();
    addLine(index,line,startPage,endPage);
    warnings.push(...itemWarnings.map(message=>folder+': '+message));
    if(preview)await preview.add(index,line,itemPreview);
    if(archive) {
      if(!('zip' in result)||!Buffer.isBuffer(result.zip))throw new Error('Не удалось создать архив позиции.');
      archiveCompressedBytes+=result.zip.byteLength;
      if(archiveCompressedBytes>MAX_ARCHIVE_BYTES) throw archiveLimit();
      // Эти ZIP созданы только buildExport (не загруженные архивы). JSZip 3.x хранит
      // известный uncompressedSize каждого записи. Читаем метаданные ДО распаковки.
      const source=await JSZip.loadAsync(result.zip);
      for(const entry of Object.values(source.files)) {
        if(entry.dir)continue;
        if(entry.name.includes('\\')||entry.name.split('/').some(part=>part==='..'||part==='.'||!part))
          throw new Error('Недопустимый путь в архиве позиции.');
        const bytes=(entry as unknown as {_data?:{uncompressedSize?:number}})._data?.uncompressedSize;
        if(typeof bytes!=='number'||!Number.isSafeInteger(bytes)||bytes<0)throw new Error('Не удалось определить размер файла позиции.');
        archiveBytes+=bytes;
        if(archiveBytes>MAX_ARCHIVE_BYTES)throw archiveLimit();
        // Не держим распакованные файлы всех позиций одновременно. Публичный nodeStream
        // позволяет JSZip перепаковать одну запись за раз во время generateAsync.
        archive.file(folder+'/'+entry.name,entry.nodeStream('nodebuffer'),{
          // PNG/PDF/JPEG уже сжаты. Не тратим CPU на повторное сжатие таких файлов.
          compression:/\.(png|jpe?g|pdf|webp|zip)$/i.test(entry.name)?'STORE':'DEFLATE',
        });
      }
    }
    const way=selectedColorway(line.product,line.project.optionId,line.project.colorwayId);
    const visual=optionVisual(line.product,line.project.optionId,way?.id,line.project.colorwayCustomHex);
    manifestItems.push({position:index+1,id:line.id,folder,productId:line.product.id,productVersion:line.project.productVersion,
      productName:line.product.name,projectId:line.project.id,quantity:line.project.quantity,
      size:line.project.size,sizeQuantities:line.project.sizeQuantities,color:line.project.color,
      supplierColor:line.project.supplierColor,optionId:line.project.optionId,technique:snapshotTechniqueLabel(line.project,line.price),
      ...(way?{
        colorwayId:way.id,
        colorwayName:way.name,
        colorwayCustomHex:line.project.colorwayCustomHex,
        menuColor:optionMenuColor(line.product,line.project.optionId,line.project.colorwayId,line.project.colorwayCustomHex)
      }:{}),
      ...(visual?{optionLabel:optionLabel(line.product,line.project.optionId,way?.id,line.project.colorwayCustomHex),optionVisual:visual}:{}),
      price:line.price,techcard:folder+'/techcard.pdf',pages:{from:startPage,to:endPage}});
  }
  const pdf=Buffer.from(await document.save());
  if(pdf.byteLength>MAX_PDF_BYTES)throw pdfLimit();
  let coverPreview:Buffer|undefined;
  try {coverPreview=preview?.finish();} catch { /* Не препятствуем доставке документов. */ }
  let rootManifest:Buffer|undefined;
  if(archive) {
    const manifest=JSON.stringify({version:1,draftId:opts.snapshot.draftId,orderId:opts.order.id,
      totals:opts.snapshot.totals,techcard:'techcard.pdf',items:manifestItems},null,2);
    const diagnosticText=warnings.length?warnings.join('\n')+'\n':'';
    archiveBytes+=pdf.length+Buffer.byteLength(manifest)+Buffer.byteLength(diagnosticText);
    if(archiveBytes>MAX_ARCHIVE_BYTES)throw archiveLimit();
    archive.file('techcard.pdf',pdf,{compression:'STORE'});
    rootManifest=Buffer.from(manifest,'utf8');
    archive.file('manifest.json',rootManifest);
    if(diagnosticText)archive.file('warnings.txt',diagnosticText);
  }
  return {pdf,warnings,...(coverPreview?{preview:coverPreview}:{}),...(rootManifest?{manifest:rootManifest}:{})};
}

export async function buildMultiOrderPdf(opts:MultiOrderExportOptions):Promise<MultiOrderPdfResult> {
  return prepare(opts);
}
export async function buildMultiOrderExport(opts:MultiOrderExportOptions):Promise<MultiOrderExportResult> {
  const archive=new JSZip();
  const result=await prepare(opts,archive);
  const zip=await archive.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:1},streamFiles:true});
  if(zip.length>MAX_ARCHIVE_BYTES)throw archiveLimit();
  if(!result.manifest)throw new Error('Корневой манифест не создан.');
  return {...result,zip,manifest:result.manifest};
}
