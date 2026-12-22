import fs from 'node:fs';
import { PDFDocument, rgb, type PDFImage, type PDFPage, pushGraphicsState, popGraphicsState,
  concatTransformationMatrix, moveTo, lineTo, closePath, clip, endPath } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import type { Piece, PriceResponse, Product, Project } from '../../shared/types';
import { hexToRgb } from '../../shared/colors';
import { arrange, box } from '../../shared/layout';
import { placement } from './placement';
import type { PrintFile } from './export';

import { sewing, sewingLabel, optionLabel, selectedOption } from '../../shared/productOptions';

interface Card {
  product: Product;
  project: Project;
  prints: PrintFile[];
  warnings: string[];
  priceResp: PriceResponse;
  scale: number;
  textures: Map<string, Canvas>;
  views: Buffer[];
  sideViews: Buffer[];
  order?: { id: number; comment: string; date: string };
}

// Один растр из фирменного SVG на все страницы и размеры заказа.
let logo: Buffer | undefined;
async function brandMark() {
  if (!logo) {
    const svg = await loadImage(fs.readFileSync(new URL('../assets/custom-merch.svg', import.meta.url)));
    const canvas = createCanvas(240,240);
    canvas.getContext('2d').drawImage(svg,0,0,240,240);
    logo = canvas.toBuffer('image/png');
  }
  return logo;
}

const W = 842, H = 595, M = 30;
const ink = rgb(.1,.14,.19), muted = rgb(.32,.37,.43), line = rgb(.81,.84,.88);
const pale = rgb(.96,.97,.98), blue = rgb(.02,.37,.66), orange = rgb(.98,.37,.06);
const mm = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');
const dimensions = (w: number, h: number) => `${mm(w)} × ${mm(h)} мм`;
const pad = (n: number) => String(n).padStart(2, '0');

export async function createTechCard(fontPath:string, productName:string, pdfLogo?:Buffer) {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Техническое задание · ' + productName);
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fs.readFileSync(fontPath), { subset: true });
  const mark = await pdf.embedPng(pdfLogo ?? await brandMark());
  const charset = new Set(font.getCharacterSet());
  const safe = (s: string) => [...s].map(c => charset.has(c.codePointAt(0)!) ? c : '?').join('');
  const measure = (s: string, size: number) => font.widthOfTextAtSize(s, size);
  function text(pg: PDFPage, s: string, x: number, top: number, size = 10, color = ink, max = W-M-x, centered = false) {
    const value = safe(s), width = measure(value, size);
    const fit = width > max ? size * max / width : size;
    pg.drawText(value, { x: centered ? x + (max - measure(value, fit))/2 : x, y: H-top, size: fit, font, color });
  }
  function wrap(s: string, width: number, size: number) {
    const lines: string[] = [];
    for (const paragraph of s.split(/\r?\n/)) {
      let row = '';
      for (const word of safe(paragraph).split(/[ \t]+/)) {
        const next = row ? row + ' ' + word : word;
        if (measure(next,size) <= width) { row = next; continue; }
        if (row) lines.push(row);
        row = '';
        for (const c of word) {
          if (measure(row+c,size) > width) { lines.push(row); row = ''; }
          row += c;
        }
      }
      if (row) lines.push(row);
    }
    return lines;
  }
  const rule = (pg: PDFPage, x: number, y: number, x2: number, y2: number, color = line, dashed = false) =>
    pg.drawLine({ start: { x, y: H-y }, end: { x: x2, y: H-y2 }, thickness: .75, color, dashArray: dashed ? [4,3] : undefined });
  const rect = (pg: PDFPage, x: number, top: number, width: number, height: number, color = pale) =>
    pg.drawRectangle({ x, y: H-top-height, width, height, color });
  async function render(data:Card, sizes:Card[]) {
    const { product, project, warnings, priceResp, scale, textures, views, order } = data;
    const ref = order ? 'Заявка №' + order.id : 'Проект ' + project.id.slice(0,8);
    const date = (order?.date ?? project.updatedAt).slice(0,10).split('-').reverse().join('.');
    function sheet(title: string) {
      const pg = pdf.addPage([W,H]);
      const index = pad(pdf.getPageCount());
      rect(pg,M,20,30,30,ink);
      text(pg,index,M,39,12,rgb(1,1,1),30,true);
      text(pg,title,M+42,41,17,ink,600);
      if (pdfLogo) {
        const fit=mark.scaleToFit(125,40);
        pg.drawImage(mark,{...fit,x:W-M-fit.width,y:H-35-fit.height/2});
      } else {
        pg.drawImage(mark,{x:687,y:H-53,width:36,height:36});
        text(pg,'CUSTOM',731,33,12,ink,68);
        text(pg,'MERCH',731,47,12,ink,68);
        rect(pg,809,21,3,28,orange);
      }
      rule(pg,M,61,W-M,61);
      rule(pg,M,555,W-M,555);
      text(pg,`${ref}    /    ${date}    /    ${product.name}    /    Версия ${project.productVersion}`,M,574,9,muted,610);
      return pg;
    }
    const images = new Map<string,PDFImage>();
    for (const [id, canvas] of textures) images.set(id, await pdf.embedPng(canvas.toBuffer('image/png')));
    const colorOf = (hex:string) => {
      const [r,g,b] = hexToRgb(hex);
      return rgb(r/255,g/255,b/255);
    };
    const fabric = colorOf(project.color);
    // Рисуем в локальных координатах лекала. Клип ограничивает только превью, PNG для печати остаются целыми.
    function drawPiece(pg: PDFPage, piece: Piece, x: number, top: number, k: number, rotation: 0|90|180|270 = 0, withTexture=true) {
      const { dx, dy } = box(piece,rotation);
      const angle = -rotation * Math.PI / 180;
      const c = Math.round(Math.cos(angle)), s = Math.round(Math.sin(angle));
      pg.pushOperators(pushGraphicsState(), concatTransformationMatrix(c,s,-s,c,x+dx*k,H-top-dy*k));
      const d = 'M' + piece.contour.map(([u,v]) => `${(u*k).toFixed(3)} ${(v*k).toFixed(3)}`).join('L') + 'Z';
      const img = withTexture ? images.get(piece.id) : undefined;
      if (img) {
        pg.pushOperators(pushGraphicsState());
        piece.contour.forEach(([u,v],i) => pg.pushOperators((i ? lineTo : moveTo)(u*k,-v*k)));
        pg.pushOperators(closePath(),clip(),endPath());
        pg.drawImage(img, { x: 0, y: -piece.height*k, width: piece.width*k, height: piece.height*k });
        pg.pushOperators(popGraphicsState());
      }
      pg.drawSvgPath(d, { x: 0, y: 0, color: img ? undefined : fabric, borderColor: muted, borderWidth: .65 });
      pg.pushOperators(popGraphicsState());
    }

    const info=sewing(product,project);
    const notes = [optionLabel(product,project.optionId),
      sewingLabel({madeToOrder:!info.stock,sewingMinimum:info.minimum,needsApproval:info.needsApproval}),
      product.description, order?.comment && 'Комментарий к заказу · ' + order.comment].filter(Boolean).join('\n');
    const description = wrap(notes || product.name+' · '+project.technique, W-2*M-16, 10.5);
    const photos=await Promise.all([...views,...data.sideViews].map(buffer=>pdf.embedPng(buffer)));
    {
      const first = sheet('Техническое задание · Описание и макет');
      text(first, product.name, M, 96, 22, ink, 570);
      text(first, ref, 630, 94, 14, muted, 180);
      const colorName=info.stock?.name;
      const rows = [
        ['Тираж', project.quantity + ' шт.', 110],
        ['Цвет изделия', [colorName,project.color.toUpperCase()].filter(Boolean).join(' · '), 225],
        [project.optionId ? 'Вариант' : 'Ткань', selectedOption(product,project.optionId)?.name ?? product.fabric, 240],
        ['Техника нанесения', project.technique, 207],
      ] as const;
      rect(first,M,113,W-2*M,55);
      let edge = M;
      for (const [label,value,w] of rows) {
        text(first,label,edge+12,132,9,muted);
        const swatch = label === 'Цвет изделия' ? 19 : 0;
        if (swatch) first.drawRectangle({x:edge+12,y:H-154,width:13,height:13,color:fabric,borderColor:line,borderWidth:1});
        text(first,value,edge+12+swatch,154,12,ink,w-20-swatch);
        edge += w;
      }
      const sizes = project.sizeQuantities
        ? product.sizes.map(s=>[s.name,project.sizeQuantities![s.name]] as const).filter(([,n])=>n>0)
        : [[project.size,project.quantity] as const];
      // До 30 размеров. Таблица растёт вверх за счёт свободного места под 3D.
      const columns=Math.min(10,sizes.length);
      const tableTop=479-40*Math.ceil(sizes.length/columns);
      const cell=Math.min(110,(W-2*M-110)/columns);
      sizes.forEach(([name,n],index)=>{
        const col=index%columns, y=tableTop+40*Math.floor(index/columns);
        if (!col) {
          rect(first,M,y,110,36,ink);
          text(first,'Размер',M+12,y+13,9,rgb(1,1,1));
          text(first,'Количество, шт.',M+12,y+29,9,rgb(1,1,1));
        }
        const x=M+110+col*cell;
        rect(first,x,y,cell-1,36,pale);
        text(first,name,x+3,y+13,10,muted,cell-6,true);
        text(first,String(n),x+3,y+30,12,ink,cell-6,true);
      });
      const imageHeight=tableTop-200;
      for (let i=0; i<views.length; i++) {
        const img = photos[i];
        const {width,height} = img.scaleToFit(366,imageHeight);
        const x = M + 391*i;
        first.drawImage(img, { x: x+(391-width)/2, y:H-175-(imageHeight+height)/2, width,height });
        text(first,i ? 'СПИНКА' : 'ПЕРЕД',x,tableTop-9,10,muted,391,true);
      }
      if (!views.length) text(first,'3D-превью недоступно. Макет на лекалах — на следующем листе.',M,175+imageHeight/2,14,muted,W-2*M,true);
      rect(first,M,490,3,53,orange);
      description.slice(0,3).forEach((row,i) => text(first,row,M+13,503+i*15,10.5));
      if (description.length>3) text(first,'Полное описание на листе «Параметры заказа».',M,550,8,blue);
    }

    const layout = arrange(product.pieces);
    const rack = sheet('Макет на лекалах');
    const k = Math.min(484/layout.width,420/layout.height);
    const x = M+(484-layout.width*k)/2, y = 316-layout.height*k/2;
    const sorted = [...layout.items].sort((a,b) => a.y-b.y || a.x-b.x);
    const count = 13;
    let legend = rack;
    sorted.forEach(({piece,x:px,y:py,w,h,rotation},i) => {
      const ox = x+(px-layout.left)*k, oy = y+(py-layout.top)*k;
      drawPiece(rack,piece,ox,oy,k,rotation);
      text(rack,pad(i+1),ox,oy-5,9,blue,w*k,true);
      if (i && i%count === 0) legend = sheet('Перечень деталей');
      const left = legend === rack ? 542 : M;
      const ty = 101 + i%count*34;
      text(legend,pad(i+1),left,ty,10,blue);
      text(legend,piece.name,left+25,ty,11,ink,240);
      text(legend,dimensions(w*scale,h*scale)+(images.has(piece.id) ? '   /   с нанесением' : ''),left+25,ty+13,9,muted);
      rule(legend,left,ty+20,W-M,ty+20);
    });
    text(rack,'Общая раскладка · Размер ' + project.size + ' · Схема не в масштабе 1:1',M,543,9,muted,490);

    // На коротких отрезках выносим наконечники наружу. Цифры всегда за пределами макета.
    const blocks: Array<{ value: string; heading: boolean; color: typeof ink }> = [];
    const gapColor = rgb(.76,.27,.03);
    function dimension(pg:PDFPage, from:number, to:number, axis:number, vertical:boolean,
                       side:1|-1, label:string, color:typeof ink) {
      const lo=Math.min(from,to), hi=Math.max(from,to), mid=(lo+hi)/2;
      const point=(v:number,d=0):[number,number]=>vertical ? [axis+d,v] : [v,axis+d];
      const short=hi-lo<14;
      const start=short ? lo-10 : lo, end=short ? hi+10 : hi;
      rule(pg,...point(start),...point(end),color);
      for (const [v,sign] of [[lo,1],[hi,-1]]) {
        const base=v+sign*(short?-5:5);
        const [x,y]=point(v), [x1,y1]=point(base,-2.3), [x2,y2]=point(base,2.3);
        pg.drawSvgPath('M'+x+' '+y+' L'+x1+' '+y1+' L'+x2+' '+y2+' Z',{x:0,y:H,color});
      }
      if (vertical) text(pg,label,axis+(side===1 ? 5 : -65),mid+3,10,color,60,true);
      else text(pg,label,mid-57,axis+(side===1 ? 15 : -7),10,color,114,true);
    }

    // Один лист на состав слоёв. Если при градации группа разделилась, файлы не смешиваем.
    function measurements(card:Card, file:PrintFile) {
      const piece=card.product.pieces.find(t=>t.id===file.pieceId)!;
      const name=card.project.size;
      const count=card.project.sizeQuantities?.[name] ?? card.project.quantity;
      const length=card.product.sizes.find(s=>s.name===name)?.sleeveCm;
      return {piece,name,count,file,...placement(piece,file,card.scale,length)};
    }
    type Row=ReturnType<typeof measurements>;
    const groups=new Map<string,Row[]>();
    for (const card of sizes) for (const file of card.prints) {
      const rows=groups.get(file.layerKey) ?? [];
      rows.push(measurements(card,file));
      groups.set(file.layerKey,rows);
    }
    const shift=(n:number)=>Math.abs(n)<.05 ? 'По центру' : mm(Math.abs(n))+(n<0?' влево':' вправо');
    let index=0;
    for (const group of groups.values()) {
      index++;
      const sample=group.find(row=>row.name===project.size) ?? group[0];
      const {piece,file:p,sleeve}=sample;
      const neck=!sleeve && piece.necklineY!==undefined;
      const origin=sleeve?'От низа рукава до низа принта':neck?'От шва горловины до верха принта':'От верха детали до верха принта';
      const center=sleeve?'От середины сложенного рукава':'От середины изделия';
      const view=piece.side==='front'?photos[0]:piece.side==='back'?photos[1]:
        piece.side==='left'?photos[2]:piece.side==='right'?photos[3]:undefined;
      const thumbnail=await pdf.embedPng(p.thumbnail);
      const angle=-sample.rotation*Math.PI/180;
      const c=Math.round(Math.cos(angle)),s=Math.round(Math.sin(angle));
      function printAt(pg:PDFPage,x:number,y:number,k:number) {
        pg.pushOperators(pushGraphicsState(),concatTransformationMatrix(c,s,-s,c,x,H-y));
        pg.drawImage(thumbnail,{x:-p.w*k/2,y:-p.h*k/2,width:p.w*k,height:p.h*k});
        pg.pushOperators(popGraphicsState());
      }
      if (p.palette.length>6) paragraph('Нанесение '+pad(index)+' · Все цвета макета — '+p.palette.join('   '));
      for (let start=0; start<group.length; start+=8) {
        const rows=group.slice(start,start+8);
        const pg=sheet('Нанесение '+pad(index)+'   /   '+p.label+(start?'   ·   продолжение':''));
        const {left,top,pw,ph,width,height,axis,baseline,rotation}=sample;
        const x0=Math.min(0,left), y0=Math.min(0,top);
        const spanX=Math.max(width,left+pw)-x0, spanY=Math.max(height,top+ph)-y0;
        const k=Math.min(285/spanX,196/spanY);
        const ox=293-(spanX/2+x0)*k, oy=223-(spanY/2+y0)*k;
        const a=ox+left*k, b=oy+top*k, endX=a+pw*k, endY=b+ph*k;
        const cx=ox+axis*k, mid=(a+endX)/2;
        const refY=oy+baseline*k, edge=sleeve?endY:b;
        const west=ox+x0*k-15, east=ox+(x0+spanX)*k+12;
        const upper=oy+y0*k-12, lower=oy+(y0+spanY)*k+12;
        const uncertain=!!sample.uncertain || rows.some(row=>row.uncertain);
        text(pg,'А   '+origin+', мм',M,86,12,gapColor,245);
        text(pg,'Б   '+center,301,86,11,ink,194);
        // Показать одну и ту же ориентацию осей на схеме и в размерной таблице.
        if (sample.name===project.size) drawPiece(pg,piece,ox,oy,k,rotation);
        else {
          // Группа есть только в другой градации. Не подставляем чужую текстуру.
          drawPiece(pg,piece,ox,oy,k,rotation,false);
          printAt(pg,mid,(b+endY)/2,k);
        }
        rule(pg,cx,upper-4,cx,oy+height*k,gapColor,true);
        rule(pg,mid,upper-4,mid,b,gapColor,true);
        rule(pg,west-4,refY,ox+width*k,refY,gapColor,true);
        rule(pg,west-4,edge,a,edge,gapColor,true);
        if (!uncertain) dimension(pg,cx,mid,upper,false,-1,Math.abs(sample.offset)<.05?'По центру':'Б',gapColor);
        dimension(pg,edge,refY,west,true,-1,'',gapColor);
        const listTop=Math.max(108,Math.min((edge+refY)/2-rows.length*9-10,348-rows.length*18-20));
        const listMid=listTop+10+rows.length*9;
        rule(pg,116,listMid,west,(edge+refY)/2,gapColor);
        rect(pg,M,listTop,86,20+18*rows.length,rgb(1,.95,.9));
        text(pg,'А   /   мм',M+8,listTop+13,9,gapColor);
        rows.forEach((row,j)=>{
          text(pg,row.name,M+8,listTop+29+j*18,10,ink,33);
          text(pg,uncertain?'—':mm(row.gap),M+44,listTop+29+j*18,11,gapColor,39);
        });
        for (const x of [a,endX]) rule(pg,x,endY,x,lower+4,blue,true);
        for (const y of [b,endY]) rule(pg,endX,y,east+4,y,blue,true);
        pg.drawRectangle({x:a,y:H-endY,width:endX-a,height:endY-b,borderWidth:1,borderColor:blue,borderDashArray:[3,2]});
        dimension(pg,a,endX,lower,false,1,mm(pw)+' мм',blue);
        dimension(pg,b,endY,east,true,1,mm(ph)+' мм',blue);
        text(pg,'Схема · '+sample.name+'   /   '+(uncertain?'Проверьте низ рукава':rotation?'Файл повёрнут на '+rotation+'° по часовой стрелке':'Вид снаружи'),M,363,10,muted,435,true);

        rect(pg,508,75,304,33,ink);
        text(pg,project.technique,518,96,12,rgb(1,1,1),144);
        text(pg,'На изделии   '+dimensions(pw,ph),660,96,11,rgb(1,1,1),143,true);
        const photo=sample.name===project.size && view;
        if (photo) {
          const fit=photo.scaleToFit(155,146);
          pg.drawImage(photo,{...fit,x:586-fit.width/2,y:H-189-fit.height/2});
          text(pg,'На изделии',508,275,9,muted,156,true);
        }
        const frameX=photo?670:508, frameW=812-frameX;
        rect(pg,frameX,117,frameW,144,fabric);
        printAt(pg,frameX+frameW/2,189,Math.min((frameW-18)/pw,126/ph));
        text(pg,'Ориентация при нанесении',frameX,275,9,muted,frameW,true);
        p.palette.slice(0,6).forEach((hex,j)=>{
          const x=510+(j%3)*98, y=293+Math.floor(j/3)*14;
          pg.drawRectangle({x,y:H-y-1,width:9,height:9,color:colorOf(hex),borderColor:line,borderWidth:.5});
          text(pg,hex,x+13,y,9);
        });
        const instruction=uncertain?'Низ рукава не определён. Сверьте ориентацию и отступ на образце.':
          sleeve?'Сложите рукав швом вниз. Совместите центр принта с серединой рукава с учётом смещения Б.':
          neck?'Разложите изделие ровно. Измерьте А от шва горловины по центру. Сместите центр принта на Б.':
          'Линия горловины не задана. Отступ А дан от верха габарита лекала. Проверьте на образце.';
        wrap(instruction,303,10).forEach((s,j)=>text(pg,s,508,326+13*j,10,uncertain?gapColor:ink));
        const columns=[30,100,154,289,430];
        rect(pg,M,373,W-2*M,21,ink);
        ['Размер','Шт.','Б · смещение, мм','Файл · Ш × В, мм','Путь в папке prints'].forEach((s,i)=>text(pg,s,columns[i]+7,387,9,rgb(1,1,1)));
        rows.forEach((row,j)=>{
          const y=394+j*17;
          if (j%2===0) rect(pg,M,y,W-2*M,17,pale);
          const f=row.file;
          [row.name,String(row.count),row.uncertain?'—':shift(row.offset),mm(f.w)+' × '+mm(f.h),f.name].forEach((s,i)=>
            text(pg,s,columns[i]+7,y+12,i===4?8.5:10,i===2?gapColor:ink,(columns[i+1]??W-M)-columns[i]-12));
        });
        const dpi=p.minDpi==null?'':'   /   '+p.minDpi+' dpi';
        text(pg,'Расчёт по лекалам без поправки на припуски. Сверьте на первом изделии. Направление Б — как на схеме.'+dpi,M,546,9,muted);
      }
    }

    // Краткий расчёт помещается рядом с раскладкой. Длинные примечания переносим целиком.
    const price = priceResp.price;
    function paragraph(value: string, heading = false, color = ink) {
      blocks.push({ value, heading, color });
    }
    if (description.length > 3) {
      paragraph(product.name, true);
      paragraph(notes);
    }
    if (warnings.length) {
      paragraph('Проверить перед печатью', true, rgb(.74,.22,.03));
      for (const warning of warnings) paragraph('• ' + warning);
    }
    {
      const rub = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '\u00a0руб.';
      paragraph(price?.garmentTotal != null ? 'Расчёт стоимости заказа' : 'Расчёт стоимости печати', true);
      if (price) {
        if (price.garmentTotal === null) paragraph('Стоимость изделий не включена и уточняется отдельно.');
        else if (price.garmentTotal !== undefined && price.printTotal !== undefined)
          paragraph('Изделия — ' + rub(price.garmentTotal) + ' · Печать — ' + rub(price.printTotal));
        paragraph(`${rub(price.total)} за тираж · ${rub(price.perItem)}/шт.`);
        const rates=new Map<string,string[]>();
        for (const l of price.lines) {
          const rate=(l.format ?? (l.colors ? l.colors+' цв.' : 'полноцвет'))+' · '+rub(l.perItemRub)+'/шт.'+(l.setupRub?' · формы '+rub(l.setupRub):'');
          const names=rates.get(rate) ?? [];
          names.push(l.label);
          rates.set(rate,names);
        }
        for (const [rate,names] of rates) paragraph(rate+' — '+names.join(', '),false,muted);
        for (const n of price.notes) paragraph(n, false, muted);
      } else paragraph('Стоимость уточняется. ' + priceResp.problems.join(' '));
    }
    const summaryTop = 113 + sorted.length * 34;
    const summaryHeight = blocks.reduce((sum,b) => sum + (b.heading ? 30 : wrap(b.value,270,10).length * 15), 0);
    const compact = description.length <= 3 && summaryTop + summaryHeight <= 540;
    let page = compact ? rack : sheet('Параметры заказа');
    let top = compact ? summaryTop : 91;
    const left = compact ? 542 : M;
    for (const {value,heading,color} of blocks) {
      const size = heading ? 12 : 10;
      if (heading) top += 9;
      for (const row of wrap(value,W-M-left,size)) {
        if (top > (heading ? 506 : 541)) { page = sheet('Параметры заказа'); top = 91; }
        text(page,row,left,top,size,color);
        top += heading ? 21 : 15;
      }
    }
  }

  async function save() {
    const pages = pdf.getPages();
    pages.forEach((pg,i) => text(pg,`Лист ${pad(i+1)} / ${pad(pages.length)}`,747,574,9,muted));
    return pdf.save();
  }
  return {render,save};
}
