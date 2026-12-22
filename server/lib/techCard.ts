import fs from 'node:fs';
import { PDFDocument, rgb, type PDFImage, type PDFPage, pushGraphicsState, popGraphicsState,
  concatTransformationMatrix, moveTo, lineTo, closePath, clip, endPath } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Canvas } from '@napi-rs/canvas';
import type { Piece, PriceResponse, Product, Project } from '../../shared/types';
import { arrange, box } from '../../shared/layout';
import { printMetrics } from '../../shared/measure';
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
  order?: { id: number; comment: string; date: string };
  fontPath: string;
}

const W = 842, H = 595, M = 30;
const ink = rgb(.1,.14,.19), muted = rgb(.32,.37,.43), line = rgb(.81,.84,.88);
const pale = rgb(.96,.97,.98), blue = rgb(.02,.37,.66), orange = rgb(.98,.37,.06);
const mm = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');
const dimensions = (w: number, h: number) => `${mm(w)} × ${mm(h)} мм`;
const pad = (n: number) => String(n).padStart(2, '0');

export async function buildTechCard(data: Card) {
  const { product, project, prints, warnings, priceResp, scale, textures, views, order } = data;
  const pdf = await PDFDocument.create();
  pdf.setTitle('Техническое задание · ' + product.name);
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fs.readFileSync(data.fontPath), { subset: true });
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
  const ref = order ? 'Заявка №' + order.id : 'Проект ' + project.id.slice(0,8);
  const date = (order?.date ?? project.updatedAt).slice(0,10).split('-').reverse().join('.');
  function sheet(title: string) {
    const pg = pdf.addPage([W,H]);
    rect(pg,M,25,5,21,orange);
    text(pg,title,M+15,42,18,ink,project.sizeQuantities ? 468 : 603);
    if (project.sizeQuantities) text(pg,project.size+' × '+project.sizeQuantities[project.size]+' шт.',520,42,13,blue,165);
    text(pg,'CUSTOM MERCH',704,40,13);
    rule(pg,M,61,W-M,61);
    rule(pg,M,555,W-M,555);
    text(pg,`${ref}    /    ${date}    /    ${product.name}    /    Версия ${project.productVersion}`,M,574,9,muted,610);
    return pg;
  }
  const images = new Map<string,PDFImage>();
  for (const [id, canvas] of textures) images.set(id, await pdf.embedPng(canvas.toBuffer('image/png')));
  const fabric = rgb(...([1,3,5].map(i => parseInt(project.color.slice(i,i+2),16) / 255) as [number,number,number]));
  // Рисуем в локальных координатах лекала. Клип ограничивает только превью, PNG для печати остаются целыми.
  function drawPiece(pg: PDFPage, piece: Piece, x: number, top: number, k: number, rotation: 0|90|180|270 = 0) {
    const { dx, dy } = box(piece,rotation);
    const angle = -rotation * Math.PI / 180;
    const c = Math.round(Math.cos(angle)), s = Math.round(Math.sin(angle));
    pg.pushOperators(pushGraphicsState(), concatTransformationMatrix(c,s,-s,c,x+dx*k,H-top-dy*k));
    const d = 'M' + piece.contour.map(([u,v]) => `${(u*k).toFixed(3)} ${(v*k).toFixed(3)}`).join('L') + 'Z';
    const img = images.get(piece.id);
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

  const first = sheet('Техническое задание на производство');
  text(first, product.name, M, 96, 22, ink, 570);
  text(first, ref, 630, 94, 14, muted, 180);
  const info=sewing(product,project);
  const colorName=info.stock?.name;
  const rows = [
    ['Тираж', project.quantity + ' шт.', 110],
    [project.sizeQuantities ? 'На макете' : 'Размер', project.size, 100],
    ['Цвет изделия', [colorName,project.color.toUpperCase()].filter(Boolean).join(' · '), 190],
    [project.optionId ? 'Вариант' : 'Ткань', selectedOption(product,project.optionId)?.name ?? product.fabric, 175],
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
  for (let i=0; i<views.length; i++) {
    const img = await pdf.embedPng(views[i]);
    const {width,height} = img.scaleToFit(366,278);
    const x = M + 391*i;
    first.drawImage(img, { x: x+(391-width)/2, y:H-319-height/2, width,height });
    text(first,i ? 'Спинка' : 'Перед',x,475,11,muted,391,true);
  }
  if (!views.length) text(first,'3D-превью недоступно. Макет на лекалах — на следующем листе.',M,315,14,muted,W-2*M,true);
  rule(first,M,490,W-M,490);
  const breakdown = project.sizeQuantities && Object.entries(project.sizeQuantities).filter(([,n])=>n).map(([size,n])=>size+' × '+n).join(' · ');
  const notes = [optionLabel(product,project.optionId), sewingLabel({madeToOrder:!info.stock,sewingMinimum:info.minimum,needsApproval:info.needsApproval}), breakdown && 'По размерам   '+breakdown, product.description, order?.comment && 'Комментарий к заказу · ' + order.comment].filter(Boolean).join('\n');
  const description = wrap(notes || `${product.name} · ${project.technique} · Количество нанесений на изделие — ${prints.length}`, W-2*M, 10.5);
  description.slice(0,3).forEach((row,i) => text(first,row,M,509+i*15,10.5));
  if (description.length>3) text(first,'Полное описание на листе «Параметры заказа».',M,550,8,blue);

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

  for (const [i,p] of prints.entries()) {
    const piece = product.pieces.find(t => t.id === p.pieceId)!;
    const pg = sheet(`Нанесение ${pad(i+1)}   /   ${p.label}`);
    const k = Math.min(380/piece.width,382/piece.height);
    const ox = 250-piece.width*k/2, oy = 302-piece.height*k/2;
    drawPiece(pg,piece,ox,oy,k);
    if (piece.centerlineX !== undefined) {
      const x = ox+piece.centerlineX*k;
      rule(pg,x,oy-5,x,oy+piece.height*k+5,blue,true);
    }
    if (piece.necklineY !== undefined) {
      const y = oy+piece.necklineY*k;
      rule(pg,ox-5,y,ox+piece.width*k+5,y,blue,true);
    }
    const a = ox+p.x*k/scale, b = oy+p.y*k/scale, w = p.w*k/scale, h = p.h*k/scale;
    // Размерные линии за пределами контура, чтобы не перекрывать макет.
    const bottom = oy + piece.height*k + 15;
    const right = ox + piece.width*k + 14;
    const x1 = Math.max(ox,a), x2 = Math.min(ox+piece.width*k,a+w);
    const y1 = Math.max(oy,b), y2 = Math.min(oy+piece.height*k,b+h);
    pg.drawRectangle({ x:x1, y:H-y2, width:x2-x1, height:y2-y1, borderWidth:.9, borderColor:blue, borderDashArray:[3,2] });
    if (x1 === a && x2 === a+w) {
      rule(pg,a,bottom,a+w,bottom,blue);
      for (const x of [a,a+w]) rule(pg,x,bottom-5,x,bottom+5,blue);
      text(pg,mm(p.w)+' мм',a+w/2-40,bottom+14,9,blue,80,true);
    }
    if (y1 === b && y2 === b+h) {
      rule(pg,right,b,right,b+h,blue);
      for (const y of [b,b+h]) rule(pg,right-5,y,right+5,y,blue);
      text(pg,mm(p.h)+' мм',right+5,b+h/2+3,9,blue,48);
    }
    text(pg,'Контур детали в исходной ориентации · Пунктиром отмечена область нанесения',M,543,9,muted,470);
    const metrics = printMetrics(piece,{cx:(p.x+p.w/2)/scale,cy:(p.y+p.h/2)/scale,width:p.w/scale,height:p.h/scale,rotation:0});
    const rows = [
      ['Деталь',dimensions(piece.width*scale,piece.height*scale)],
      ['От левого края габарита',mm(p.x)+' мм'],
      ['От верха габарита',mm(p.y)+' мм'],
    ];
    const dist = (n: number) => mm(Math.abs(n)*scale)+' мм';
    const {neckline,center} = metrics;
    if (neckline) rows.push(['От линии горловины',dist(neckline.distance)+(neckline.distance < 0 ? ' выше' : ' ниже')]);
    if (center) rows.push(['От центра', center.straddles ? `Влево ${dist(center.toLeft)} · Вправо ${dist(center.toRight)}` :
      dist(center.nearest)+(center.side === 'left' ? ' влево' : ' вправо')]);
    if (p.minDpi != null) rows.push(['Разрешение исходника',p.minDpi+' dpi']);
    text(pg,'Размер нанесения',515,113,11,muted);
    text(pg,dimensions(p.w,p.h),515,144,21,blue);
    let top = 168;
    for (const [label,value] of rows) {
      rule(pg,515,top,W-M,top);
      text(pg,label,515,top+19,9,muted,125);
      text(pg,value,646,top+19,10,ink,165);
      top += 32;
    }
    text(pg,'Файл для печати',515,top+18,9,muted);
    text(pg,p.name,515,top+35,10);
    text(pg,'Цвета макета',515,top+63,9,muted);
    wrap(p.palette.join('   ') || '—',290,9).forEach((row,j)=>text(pg,row,515,top+80+13*j,9));
  }

  // Краткий расчёт помещается рядом с раскладкой. Длинные примечания переносим целиком.
  const price = priceResp.price;
  const blocks: Array<{ value: string; heading: boolean; color: typeof ink }> = [];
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
  const rub = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '\u00a0руб.';
  paragraph(price?.garmentTotal != null ? 'Расчёт стоимости заказа' : 'Расчёт стоимости печати', true);
  if (price) {
    if (price.garmentTotal === null) paragraph('Стоимость изделий не включена и уточняется отдельно.');
    else if (price.garmentTotal !== undefined && price.printTotal !== undefined)
      paragraph('Изделия — ' + rub(price.garmentTotal) + ' · Печать — ' + rub(price.printTotal));
    paragraph(`${rub(price.total)} за тираж · ${rub(price.perItem)}/шт.`);
    for (const l of price.lines) {
      paragraph(`${l.label} · ${mm(l.areaMm2/100)} см² · ${l.format ?? (l.colors ? l.colors+' цв.' : 'полноцвет')}`);
      paragraph(`${rub(l.perItemRub)}/шт.${l.setupRub ? ' · формы '+rub(l.setupRub) : ''}`, false, muted);
    }
    for (const n of price.notes) paragraph(n, false, muted);
  } else paragraph('Стоимость уточняется. ' + priceResp.problems.join(' '));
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
  const pages = pdf.getPages();
  pages.forEach((pg,i) => text(pg,`Лист ${pad(i+1)} / ${pad(pages.length)}`,747,574,9,muted));
  return pdf.save();
}
