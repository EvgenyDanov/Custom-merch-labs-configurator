import fs from 'node:fs';
import { PDFDocument, rgb, type PDFImage, type PDFPage, pushGraphicsState, popGraphicsState,
  concatTransformationMatrix, moveTo, lineTo, closePath, clip, endPath } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import type { Piece, PriceResponse, Product, Project } from '../../shared/types';
import { isApparel, productMode, sizeMode, quotePriceIncludesPrint } from '../../shared/productMode';
import { hexToRgb } from '../../shared/colors';
import { supplierColorLabel } from '../../shared/supplierPalettes';
import {screenInkColors} from '../../shared/screenColorEffects';
import {screenTonalRoleLabel} from '../../shared/screenTonalLabels';
import {snapshotTechniqueLabel,screenGroupTechniqueLabel,hasMixedPrintPlans} from '../../shared/printPlanLabels';
import {DTF_NAME} from '../../shared/dtf';
import {SCREEN_NAME} from '../../shared/screenSettings';
import { arrange, box } from '../../shared/layout';
import { placement } from './placement';
import type { PrintFile } from './export';

import { sewing, sewingLabel, optionLabel, selectedOption, optionVisual, selectedColorway, optionMenuColor } from '../../shared/productOptions';
import { meshDisplayName } from '../../shared/meshDisplayName';

interface Card {
  product: Product;
  project: Project;
  prints: PrintFile[];
  warnings: string[];
  priceResp: PriceResponse;
  scale: number;
  textures: Map<string, Canvas>;
  views: Buffer[];
  sideViews: Map<string,Buffer>;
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
    const techniqueLabel=snapshotTechniqueLabel(project,priceResp);
    const mixed=hasMixedPrintPlans(priceResp);
    const individual=project.layers.some(layer=>layer.application!==undefined);
    const fileTechnique=(p:PrintFile)=>p.screen&&(mixed||individual)?screenGroupTechniqueLabel(p.screen):p.mixedPlan?DTF_NAME:techniqueLabel;
    const apparel=isApparel(product), fixed=sizeMode(product)==='fixed';
    const dimensionMode=sizeMode(product)==='dimensions';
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
    // Рисуем в локальных координатах лекала. Текстура уже соответствует производственной версии;
    // внешний контур ограничивает только вид на макете.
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
    const visual=optionVisual(product,project.optionId,project.colorwayId,project.colorwayCustomHex);
    const way=selectedColorway(product,project.optionId,project.colorwayId);
    const menuColor=way?optionMenuColor(product,project.optionId,way.id,project.colorwayCustomHex):undefined;
    const visibleMeshColors=visual?.meshColors?.filter(c=>!visual?.glitter?.meshKeys.includes(c.meshKey));
    const notes = [project.supplierColor && 'Цвет поставщика · '+supplierColorLabel(project.supplierColor), optionLabel(product,project.optionId,way?.id,project.colorwayCustomHex),
      menuColor?'Цвет сочетания в меню · '+menuColor.name+' '+menuColor.hex.toUpperCase():'',
      visibleMeshColors?.length?'Цвета деталей · '+visibleMeshColors.map(({meshKey,color})=>meshDisplayName(product,meshKey)+' '+color.toUpperCase()).join(' · '):'',
      visual?.glitter?'Покрытие с блёстками · '+visual.glitter.color.toUpperCase()+' · '+visual.glitter.meshKeys.map(key=>meshDisplayName(product,key)).join(', ')+'. В ТЗ эффект покрытия показан схематично; в производственных PNG его нет.':'',
      visual?.heatReveal?'Термохромное покрытие: '+visual.heatReveal.coldColor.toUpperCase()+' → '+visual.heatReveal.hotColor.toUpperCase()+'. В ТЗ показан полностью проявленный принт.':'',
      sewingLabel({madeToOrder:!info.stock,sewingMinimum:info.minimum,needsApproval:info.needsApproval,productMode:productMode(product)}),
      product.description, order?.comment && 'Комментарий к заказу · ' + order.comment].filter(Boolean).join('\n');
    const description = wrap(notes || product.name+' · '+techniqueLabel, W-2*M-16, 10.5);
    const photos=await Promise.all(views.map(buffer=>pdf.embedPng(buffer)));
    const sidePhotos=new Map<Buffer,PDFImage>();
    {
      const first = sheet('Техническое задание · Описание и макет');
      text(first, product.name, M, 96, 22, ink, 570);
      text(first, ref, 630, 94, 14, muted, 180);
      const colorName=project.supplierColor?.code ?? (way?undefined:info.stock?.name);
      const rows = [
        ['Тираж', project.quantity + ' шт.', 110],
        [way?'Цвет корпуса':'Цвет изделия', [colorName,project.color.toUpperCase()].filter(Boolean).join(' · '), 225],
        [project.optionId ? 'Вариант' : apparel?'Ткань':'Материал', selectedOption(product,project.optionId)?.name ?? (apparel?product.fabric:'—'), 240],
        ['Техника нанесения', techniqueLabel, 207],
      ] as const;
      rect(first,M,113,W-2*M,55);
      let edge = M;
      for (const [label,value,w] of rows) {
        text(first,label,edge+12,132,9,muted);
        const swatch = label === 'Цвет изделия' || label === 'Цвет корпуса' ? 19 : 0;
        if (swatch) first.drawRectangle({x:edge+12,y:H-154,width:13,height:13,color:fabric,borderColor:line,borderWidth:1});
        text(first,value,edge+12+swatch,154,12,ink,w-20-swatch);
        edge += w;
      }
      const sizes = project.sizeQuantities
        ? product.sizes.map(s=>[s.name,project.sizeQuantities![s.name]] as const).filter(([,n])=>n>0)
        : [[project.size,project.quantity] as const];
      // До 30 размеров. Таблица растёт вверх за счёт свободного места под 3D.
      const columns=Math.max(1,Math.min(10,sizes.length));
      const tableTop=fixed?479:479-40*Math.ceil(sizes.length/columns);
      const cell=Math.min(110,(W-2*M-110)/columns);
      if(!fixed) sizes.forEach(([name,n],index)=>{
        const col=index%columns, y=tableTop+40*Math.floor(index/columns);
        if (!col) {
          rect(first,M,y,110,36,ink);
          text(first,dimensionMode?'Габариты':'Размер',M+12,y+13,9,rgb(1,1,1));
          text(first,'Количество, шт.',M+12,y+29,9,rgb(1,1,1));
        }
        const x=M+110+col*cell;
        rect(first,x,y,cell-1,36,pale);
        const row=dimensionMode?product.sizes.find(s=>s.name===name):undefined;
        const label=row?.widthCm && row.lengthCm ? `${name} · ${mm(row.widthCm)} × ${mm(row.lengthCm)} см` : name;
        text(first,label,x+3,y+13,10,muted,cell-6,true);
        text(first,String(n),x+3,y+30,12,ink,cell-6,true);
      });
      const imageHeight=tableTop-200;
      for (let i=0; i<views.length; i++) {
        const img = photos[i];
        const {width,height} = img.scaleToFit(366,imageHeight);
        const x = M + 391*i;
        first.drawImage(img, { x: x+(391-width)/2, y:H-175-(imageHeight+height)/2, width,height });
        text(first,apparel ? (i ? 'СПИНКА' : 'ПЕРЕД') : (i?'ВИД СЗАДИ':'ВИД СПЕРЕДИ'),x,tableTop-9,10,muted,391,true);
      }
      if (!views.length) text(first,apparel?'3D-превью недоступно. Макет на лекалах — на следующем листе.':'3D-превью недоступно. Зоны нанесения — на следующем листе.',M,175+imageHeight/2,14,muted,W-2*M,true);
      rect(first,M,490,3,53,orange);
      description.slice(0,3).forEach((row,i) => text(first,row,M+13,503+i*15,10.5));
      if (description.length>3) text(first,'Полное описание на листе «Параметры заказа».',M,550,8,blue);
    }

    const layout = arrange(product.pieces,apparel);
    const rack = sheet(apparel?'Макет на лекалах':'Зоны нанесения');
    const k = Math.min(484/layout.width,420/layout.height);
    const x = M+(484-layout.width*k)/2, y = 316-layout.height*k/2;
    const sorted = [...layout.items].sort((a,b) => a.y-b.y || a.x-b.x);
    const count = 13;
    let legend = rack;
    sorted.forEach(({piece,x:px,y:py,w,h,rotation},i) => {
      const ox = x+(px-layout.left)*k, oy = y+(py-layout.top)*k;
      drawPiece(rack,piece,ox,oy,k,rotation);
      text(rack,pad(i+1),ox,oy-5,9,blue,w*k,true);
      if (i && i%count === 0) legend = sheet(apparel?'Перечень деталей':'Перечень зон нанесения');
      const left = legend === rack ? 542 : M;
      const ty = 101 + i%count*34;
      text(legend,pad(i+1),left,ty,10,blue);
      text(legend,piece.name,left+25,ty,11,ink,240);
      text(legend,dimensions(w*scale,h*scale)+(images.has(piece.id) ? '   /   с нанесением' : ''),left+25,ty+13,9,muted);
      rule(legend,left,ty+20,W-M,ty+20);
    });
    text(rack,'Общая раскладка'+(fixed?'':(dimensionMode?' · Габариты ':' · Размер ')+project.size)+' · Схема не в масштабе 1:1',M,543,9,muted,490);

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
      return {piece,name,count,file,scale:card.scale,
        ...placement(apparel?piece:{...piece,side:'other',name:'Зона',necklineY:undefined,centerlineX:undefined},file,card.scale,length)};
    }
    type Row=ReturnType<typeof measurements>;
    const groups=new Map<string,Row[]>();
    for (const card of sizes) for (const file of card.prints) {
      // Для разных градаций с разной маской показываем отдельный лист.
      // Незатронутые безопасной зоной нанесения сохраняют прежнюю группировку.
      const key=file.planned || file.safeCropMm ? file.layerKey+'|'+file.name : file.layerKey;
      const rows=groups.get(key) ?? [];
      rows.push(measurements(card,file));
      groups.set(key,rows);
    }
    const shift=(row:Row)=>Math.abs(row.offset)<.05 ? (row.reference==='центр'?'По центру':'Край на оси') :
      mm(Math.abs(row.offset))+(row.offset<0?' влево':' вправо');
    // Совмещаем два самостоятельных принта по разные стороны оси, если во всех
    // размерах сохраняются состав, файл и сторона каждого нанесения.
    const byPiece=new Map<string,Row[][]>();
    for (const group of groups.values()) {
      const id=group[0].piece.id;
      const list=byPiece.get(id) ?? [];
      list.push(group);
      byPiece.set(id,list);
    }
    async function paired(left:Row[],right:Row[],index:number) {
      const refIndex=Math.max(0,left.findIndex(r=>r.name===project.size));
      const sample=left[refIndex], {piece,width,height,axis,baseline}=sample;
      const pair=[sample,right[refIndex]];
      const photo=photos[piece.side==='front'?0:1];
      const thumbs=await Promise.all(pair.map(r=>pdf.embedPng(r.file.thumbnail)));
      const white=rgb(1,1,1);
      const k=Math.min(270/width,194/height);
      const ox=215-width*k/2, oy=223-height*k/2, cx=ox+axis*k;
      for (let start=0;start<left.length;start+=8) {
        const pg=sheet('Нанесения '+pad(index)+' и '+pad(index+1)+'   /   '+piece.name+(start?'   ·   продолжение':''));
        text(pg,'А   От горловины до верха принта',M,85,11,gapColor,213);
        text(pg,'Б   От оси до ближнего края',258,85,11,ink,164);
        drawPiece(pg,piece,ox,oy,k);
        rule(pg,cx,oy-25,cx,oy+height*k,gapColor,true);
        rect(pg,428,73,384,26,ink);
        text(pg,techniqueLabel,438,90,11,white,155);
        text(pg,'Вид снаружи'+(fixed?'':'   /   '+sample.name),620,90,10,white,181,true);
        if (photo) {
          const fit=photo.scaleToFit(165,200);
          pg.drawImage(photo,{...fit,x:513-fit.width/2,y:H-205-fit.height/2});
        }
        pair.forEach((r,i)=>{
          const n=i+1, x=ox+r.left*k, y=oy+r.top*k, w=r.pw*k, h=r.ph*k;
          const end=cx+r.offset*k, side=i?ox+width*k+15:ox-15;
          const lineY=oy-(i?12:26), neckY=oy+baseline*k;
          rule(pg,end,lineY,end,y,gapColor,true);
          dimension(pg,cx,end,lineY,false,-1,'',gapColor);
          text(pg,'Б'+n,i?end+13:end-34,lineY+3,10,gapColor,21,true);
          rule(pg,cx,neckY,side,neckY,gapColor,true);
          rule(pg,side,y,i?x+w:x,y,gapColor,true);
          dimension(pg,neckY,y,side,true,i?1:-1,'А'+n,gapColor);
          pg.drawRectangle({x,y:H-y-h,width:w,height:h,borderWidth:1,borderColor:blue,borderDashArray:[3,2]});
          const labelY=oy+height*k+13;
          rule(pg,x,y+h,x,labelY,blue,true);
          rule(pg,x+w,y+h,x+w,labelY,blue,true);
          dimension(pg,x,x+w,labelY,false,1,'',blue);
          text(pg,n+' · '+dimensions(r.pw,r.ph),i?cx+3:cx-128,labelY+16,10,blue,125,true);
          const top=108+i*105, f=r.file;
          rect(pg,606,top,82,88,fabric);
          const fit=thumbs[i].scaleToFit(74,80);
          pg.drawImage(thumbs[i],{...fit,x:647-fit.width/2,y:H-top-44-fit.height/2});
          text(pg,n+(i?'   Справа':'   Слева'),698,top+14,11,ink,114);
          text(pg,dimensions(f.w,f.h),698,top+32,10,blue,114);
          text(pg,'Б'+n+' до '+(i?'левого':'правого')+' края',698,top+49,9,ink,114);
          if (f.minDpi!=null) text(pg,f.minDpi+' dpi',698,top+65,9,muted);
          f.palette.slice(0,2).forEach((hex,j)=>{
            const x=698+j*57;
            pg.drawRectangle({x,y:H-top-84,width:9,height:9,color:colorOf(hex),borderColor:line,borderWidth:.5});
            text(pg,hex,x+11,top+83,8,ink,44);
          });
          if (!start && f.palette.length>2) paragraph('Нанесение '+pad(index+i)+' · Все цвета макета — '+f.palette.join('   '));
          text(pg,i?'Справа':'Слева',428,327+i*17,10,muted);
          text(pg,'prints/'+f.name,479,327+i*17,10,ink,333);
        });
        const cols=[M,112,191,327,503,640,W-M];
        rect(pg,M,373,W-2*M,21,ink);
        ['Размер','Шт.','А1 · вниз, мм','Б1 · влево, мм','А2 · вниз, мм','Б2 · вправо, мм'].forEach((v,i)=>
          text(pg,v,cols[i]+9,387,10,white));
        left.slice(start,start+8).forEach((l,j)=>{
          const r=right[start+j], y=394+j*17;
          if (j%2===0) rect(pg,M,y,W-2*M,17,pale);
          [fixed?'—':l.name,String(l.count),mm(l.gap),mm(-l.offset),mm(r.gap),mm(r.offset)].forEach((v,i)=>
            text(pg,v,cols[i]+9,y+12,10,i===3||i===5?gapColor:ink,cols[i+1]-cols[i]-12));
        });
        const crop=pair.find(r=>r.file.safeCropMm)?.file.safeCropMm;
        text(pg,crop ? 'Принты в prints ограничены безопасной зоной '+mm(crop)+' мм. Габариты и отступы — исходные. Сверьте на образце.' : 'Направления указаны как на схеме. Расчёт по лекалам без поправки на припуски. Сверьте на первом изделии.',M,546,9,muted);
      }
    }
    let index=0;
    const combined=new Set<string>();
    for (const group of groups.values()) {
      const sample=group.find(row=>row.name===project.size) ?? group[0];
      const {piece,file:p,sleeve}=sample;
      if (combined.has(piece.id)) continue;
      index++;
      const siblings=byPiece.get(piece.id)!;
      if (!apparel) {
        // Для произвольной зоны абсолютные координаты X/Y от её левого верхнего угла.
        // Они не зависят от поворота раскладки и не предполагают швов, рукавов или горловины.
        const thumb=await pdf.embedPng(p.thumbnail);
        const {width,height,left,top,pw,ph}=sample;
        const k=Math.min(350/width,194/height);
        const ox=250-width*k/2, oy=218-height*k/2;
        for(let start=0;start<group.length;start+=8) {
          const rows=group.slice(start,start+8);
          const title=p.format ? p.label+' · '+p.format : p.label;
          const pg=sheet('Нанесение '+pad(index)+'   /   '+title+(start?'   ·   Продолжение':''));
          text(pg,'Начало координат: левый верхний угол зоны',M,85,11,ink,420);
          drawPiece(pg,piece,ox,oy,k*sample.scale,0,false);
          pg.drawImage(thumb,{x:ox+left*k,y:H-oy-(top+ph)*k,width:pw*k,height:ph*k});
          pg.drawRectangle({x:ox+left*k,y:H-oy-(top+ph)*k,width:pw*k,height:ph*k,
            borderWidth:1,borderColor:blue,borderDashArray:[3,2]});
          const leftX=ox+left*k,topY=oy+top*k;
          rule(pg,ox,oy-5,ox,oy+height*k,gapColor,true);
          rule(pg,leftX,oy-5,leftX,topY,gapColor,true);
          dimension(pg,ox,leftX,oy-11,false,-1,'X',gapColor);
          rule(pg,ox-10,oy,ox+width*k,oy,gapColor,true);
          rule(pg,ox-10,topY,leftX,topY,gapColor,true);
          dimension(pg,oy,topY,ox-17,true,-1,'Y',gapColor);
          text(pg,'Зона: '+dimensions(width,height),M,346,10,muted,420,true);
          rect(pg,508,75,304,33,ink);
          text(pg,fileTechnique(p),519,96,12,rgb(1,1,1),280);
          rect(pg,508,117,304,142,fabric);
          const fit=thumb.scaleToFit(280,124);
          pg.drawImage(thumb,{...fit,x:660-fit.width/2,y:H-188-fit.height/2});
          text(pg,'Файл нанесения · '+dimensions(p.w,p.h),508,275,10,muted,304,true);
          text(pg,'Слоёв: '+(p.memberCount??1),508,296,10,ink,304);
          text(pg,'Смещение X = '+mm(left)+' мм, Y = '+mm(top)+' мм',508,313,10,ink,304);
          text(pg,'Развёртка в физических размерах. Ориентация согласно UV 3D.',508,330,10,muted,304);
          const columns=[30,120,176,265,350,482];
          rect(pg,M,373,W-2*M,21,ink);
          [fixed?'Изделие':dimensionMode?'Габариты':'Размер','Шт.','X, мм','Y, мм','Файл, мм','Файл в папке prints'].forEach((s,i)=>text(pg,s,columns[i]+7,387,9,rgb(1,1,1)));
          rows.forEach((row,j)=>{
            const y=394+j*17;
            if(j%2===0) rect(pg,M,y,W-2*M,17,pale);
            const f=row.file;
            [fixed?'—':row.name,String(row.count),mm(row.left),mm(row.top),mm(f.w)+' × '+mm(f.h),f.name].forEach((s,i)=>
              text(pg,s,columns[i]+7,y+12,i===5?9:10,ink,(columns[i+1]??W-M)-columns[i]-12));
          });
          const note='Границы зоны учтены в производственном файле. Исходники слоёв в originals.'+
            (p.rasterDpi?' PNG '+p.rasterDpi+' dpi; проверьте качество по исходникам.':'');
          text(pg,note,M,546,9,muted);
        }
        continue;
      }
      if (!p.planned && siblings.length===2 && (piece.side==='front'||piece.side==='back') && piece.necklineY!==undefined &&
          siblings.every(g=>g.length===sizes.length && g.every(r=>r.file.name===g[0].file.name &&
            r.left>=0 && r.left+r.pw<=r.width && r.gap>=0 && r.top+r.ph<=r.height))) {
        const [left,right]=[...siblings].sort((a,b)=>a[0].left-b[0].left);
        if (left.every(r=>r.left+r.pw<r.axis) && right.every(r=>r.left>r.axis)) {
          await paired(left,right,index);
          combined.add(piece.id);
          index++;
          continue;
        }
      }
      const neck=!sleeve && piece.necklineY!==undefined;
      const origin=sleeve?'От низа рукава до низа принта':neck?'От шва горловины до верха принта':'От верха детали до верха принта';
      const center=sleeve?'От середины сложенного рукава':'От середины изделия';
      const byEdge=sample.reference!=='центр';
      const centered=!byEdge && Math.abs(sample.offset)<.05;
      const reference=sample.reference==='левый край'?'левого края':'правого края';
      const profile=sleeve ? data.sideViews.get(piece.id) : undefined;
      if (profile && !sidePhotos.has(profile)) sidePhotos.set(profile,await pdf.embedPng(profile));
      const view=profile ? sidePhotos.get(profile) :
        piece.side==='front'?photos[0]:piece.side==='back'?photos[1]:undefined;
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
        const title=p.planned && p.format ? p.label+' · '+p.format : p.label;
        const pg=sheet('Нанесение '+pad(index)+'   /   '+title+(start?'   ·   продолжение':''));
        const {left,top,pw,ph,width,height,axis,baseline,rotation}=sample;
        const x0=Math.min(0,left), y0=Math.min(0,top);
        const spanX=Math.max(width,left+pw)-x0, spanY=Math.max(height,top+ph)-y0;
        const k=Math.min(285/spanX,196/spanY);
        const ox=293-(spanX/2+x0)*k, oy=223-(spanY/2+y0)*k;
        const a=ox+left*k, b=oy+top*k, endX=a+pw*k, endY=b+ph*k;
        const cx=ox+axis*k, mid=(a+endX)/2;
        const target=cx+sample.offset*k;
        const refY=oy+baseline*k, edge=sleeve?endY:b;
        const west=ox+x0*k-15, east=ox+(x0+spanX)*k+12;
        const upper=oy+y0*k-12, lower=oy+(y0+spanY)*k+12;
        const uncertain=!!sample.uncertain || rows.some(row=>row.uncertain);
        text(pg,'А   '+origin+', мм',M,86,12,gapColor,245);
        text(pg,'Б   '+(byEdge?'От оси до '+reference+' принта':center),301,86,11,ink,194);
        // Показать одну и ту же ориентацию осей на схеме и в размерной таблице.
        if (sample.name===project.size && siblings.length===1) drawPiece(pg,piece,ox,oy,k,rotation);
        else {
          // Группа есть только в другой градации. Не подставляем чужую текстуру.
          drawPiece(pg,piece,ox,oy,k,rotation,false);
          printAt(pg,mid,(b+endY)/2,k);
        }
        rule(pg,cx,upper-4,cx,oy+height*k,gapColor,true);
        if (!centered) rule(pg,target,upper-4,target,b,gapColor,true);
        rule(pg,west-4,refY,ox+width*k,refY,gapColor,true);
        rule(pg,west-4,edge,a,edge,gapColor,true);
        if (!uncertain) dimension(pg,cx,target,upper,false,-1,centered?'По центру':'Б',gapColor);
        dimension(pg,edge,refY,west,true,-1,'',gapColor);
        const listTop=Math.max(108,Math.min((edge+refY)/2-rows.length*9-10,348-rows.length*18-20));
        const listMid=listTop+10+rows.length*9;
        rule(pg,116,listMid,west,(edge+refY)/2,gapColor);
        rect(pg,M,listTop,86,20+18*rows.length,rgb(1,.95,.9));
        text(pg,'А   /   мм',M+8,listTop+13,9,gapColor);
        rows.forEach((row,j)=>{
          text(pg,fixed?'—':row.name,M+8,listTop+29+j*18,10,ink,33);
          text(pg,uncertain?'—':mm(row.gap),M+44,listTop+29+j*18,11,gapColor,39);
        });
        for (const x of [a,endX]) rule(pg,x,endY,x,lower+4,blue,true);
        for (const y of [b,endY]) rule(pg,endX,y,east+4,y,blue,true);
        pg.drawRectangle({x:a,y:H-endY,width:endX-a,height:endY-b,borderWidth:1,borderColor:blue,borderDashArray:[3,2]});
        dimension(pg,a,endX,lower,false,1,mm(pw)+' мм',blue);
        dimension(pg,b,endY,east,true,1,mm(ph)+' мм',blue);
        text(pg,'Схема'+(fixed?'':' · '+sample.name)+'   /   '+(uncertain?'Проверьте низ рукава':rotation?'Файл повёрнут на '+rotation+'° по часовой стрелке':'Вид снаружи'),M,363,10,muted,435,true);

        rect(pg,508,75,304,33,ink);
        text(pg,fileTechnique(p),518,96,12,rgb(1,1,1),144);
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
        text(pg,p.planned && (p.memberCount??0)>1 ? 'Ориентация · слоёв: '+p.memberCount : 'Ориентация при нанесении',frameX,275,9,muted,frameW,true);
        p.palette.slice(0,6).forEach((hex,j)=>{
          const x=510+(j%3)*98, y=293+Math.floor(j/3)*14;
          pg.drawRectangle({x,y:H-y-1,width:9,height:9,color:colorOf(hex),borderColor:line,borderWidth:.5});
          text(pg,hex,x+13,y,9);
        });
        const align=centered?'Расположите принт по центру.':byEdge?
          'От середины изделия отмерьте Б до '+reference+' принта.':'Сместите центр принта на Б.';
        const instruction=uncertain?'Низ рукава не определён. Сверьте ориентацию и отступ на образце.':
          sleeve?'Сложите рукав швом вниз. Совместите центр принта с серединой рукава с учётом смещения Б.':
          neck?'Измерьте А от шва горловины по центру. '+align:
          'Линия горловины не задана. Отступ А дан от верха габарита лекала. Проверьте на образце.';
        wrap(instruction,303,10).forEach((s,j)=>text(pg,s,508,326+13*j,10,uncertain?gapColor:ink));
        const columns=[30,100,154,289,430];
        const common=rows.length>1 && rows.every(r=>r.file.name===rows[0].file.name);
        rect(pg,M,373,W-2*M,21,ink);
        const sameRef=rows.every(r=>r.reference===sample.reference);
        const heading=sameRef && byEdge?'Б · '+sample.reference+', мм':'Б · смещение, мм';
        ['Размер','Шт.',heading,'Файл · Ш × В, мм',common?'Общий файл в папке prints':'Путь в папке prints'].forEach((s,i)=>text(pg,s,columns[i]+7,387,9,rgb(1,1,1)));
        rows.forEach((row,j)=>{
          const y=394+j*17;
          if (j%2===0) rect(pg,M,y,common?columns[4]-M:W-2*M,17,pale);
          const f=row.file;
          [fixed?'—':row.name,String(row.count),row.uncertain?'—':(sameRef?'':row.reference+' · ')+shift(row),mm(f.w)+' × '+mm(f.h),common?'':f.name].forEach((s,i)=>
            text(pg,s,columns[i]+7,y+12,i===4?8.5:10,i===2?gapColor:ink,(columns[i+1]??W-M)-columns[i]-12));
        });
        if (common) {
          const x=columns[4], height=rows.length*17;
          rect(pg,x,394,W-M-x,height,pale);
          text(pg,rows[0].file.name,x+7,394+height/2-2,10,ink,W-M-x-14);
          text(pg,'На указанные размеры — '+rows.reduce((n,r)=>n+r.count,0)+' шт.',x+7,394+height/2+11,9,muted);
        }
        const dpi=p.minDpi==null?'':'   /   '+p.minDpi+' dpi';
        const note=p.safeCropMm ? 'Файл ограничен безопасной зоной '+mm(p.safeCropMm)+' мм. '+(p.planned?'Габарит и смещение производственные.':'Габарит и смещение исходные.')+' Сверьте на образце.' : 'Расчёт по лекалам без поправки на припуски. Сверьте на первом изделии. Направление Б — как на схеме.';
        text(pg,note+dpi,M,546,9,muted);
      }
    }

    // Краски и формы шелкографии берём исключительно из снимка заявки.
    // Отдельные листы не вытесняют разметку и размеры нанесений. Старые ТЗ,
    // в которых этого плана нет, остаются в прежнем виде.
    if(priceResp.screenGroups?.length) {
      const byDesign=new Map<string,Array<{file:PrintFile;group:NonNullable<PrintFile['screen']>}>>();
      for(const size of sizes) for(const file of size.prints) if(file.screen) {
        const g=file.screen;
        // Один и тот же файл может печататься на нескольких размерах. Объединяем
        // отображение только когда и фактические краски, и технологии совпадают.
        const key=JSON.stringify([file.name,g.format,g.technology,g.technologyName,g.effects,g.effectNames,g.analysis,g.designKey,g.sharedRunQty,g.forms,g.effectOperations,g.formBreakdown,g.effectPlanProblem]);
        const list=byDesign.get(key)??[];
        list.push({file,group:g});
        byDesign.set(key,list);
      }
      const technologies:Record<string,string>={plastisol:'Пластизоль',water:'Водные краски',discharge:'Вытравка'};
      let pg=sheet('Шелкография · Краски и формы');
      let top=111;
      const note=() => {
        text(pg,'Приблизительное совпадение цвета по экранным образцам, не гарантия оттенка оттиска.',M,83,10,muted);
        text(pg,'В папке prints — цветной макет; маски форм не сформированы. Согласуйте с дизайнером.',M,97,10,muted);
      };
      note();
      const nextPage=()=>{pg=sheet('Шелкография · Краски и формы');top=111;note();};
      const hexColor=(hex:string)=>/^#[0-9a-f]{6}$/i.test(hex)?colorOf(hex):pale;
      for(const groupRows of byDesign.values()) {
        const {file,group:g}=groupRows[0];
        const rows=g.analysis?.inks??[];
        const photo=!!g.analysis?.reviewCodes?.includes('photo');
        const unconfirmed=photo||g.analysis?.formCountsUnconfirmed===true;
        const qty=groupRows.reduce((n,r)=>n+r.group.quantity,0);
        const sizesText=groupRows.map(r=>fixed?'':r.group.size+' · '+r.group.quantity+' шт.').filter(Boolean).join(', ');
        const rescued=g.forms!==undefined&&!!g.formBreakdown&&g.analysis?.status==='manual'&&g.analysis.reviewCodes?.every(code=>code==='form-limit');
        const status=photo?'Полноцветное изображение: требуется отдельное цветоделение':rescued?'Предварительный план с учётом замены красок':g.analysis?.status==='ok'?(g.analysis.mode==='tonal'?'Предварительный растровый план':'Предварительный подбор'):g.analysis?.status==='empty'?'Нет краски в зоне':'Требуется проверка дизайнером';
        const formCount=unconfirmed?undefined:g.forms??g.formBreakdown?.total??(g.analysis?.status==='ok'?rows.length:undefined);
        const rub=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' руб.';
        const money=[g.setupRub!==undefined?'Формы (доля): '+rub(groupRows.reduce((n,r)=>n+(r.group.setupRub??0),0)): '',
          g.printRub!==undefined?'Итого печать с формами: '+rub(groupRows.reduce((n,r)=>n+(r.group.printRub??0),0)): ''].filter(Boolean).join(' · ');
        const info=[g.technologyName??technologies[g.technology]??g.technology,
          g.effectNames?.length?'Эффекты: '+g.effectNames.join(', '):'',
          g.format??g.formatId,dimensions(file.w,file.h), 'На позицию: '+qty+' шт.',
          g.sharedRunQty!==undefined?'Общий тираж форм: '+g.sharedRunQty+' шт.':'',
          formCount!==undefined?(g.forms===undefined&&g.formBreakdown?'Оценка форм: ':'Форм: ')+formCount:'Формы: уточнить',
          !unconfirmed&&g.formBreakdown?'До эффектов: '+g.formBreakdown.original+'; после: '+g.formBreakdown.total:'',
          g.designKey?'Комплект: '+g.designKey.slice(0,12):''].filter(Boolean).join(' · ');
        const message=[status,rescued?'Исходный лимит пересчитан после замены красок.':g.analysis?.reason,g.effectPlanProblem,money].filter(Boolean).join(' · ');
        const details=wrap(sizesText||'Без размерного ряда',W-2*M-16,9);
        const lines=wrap(info,W-2*M-16,10);
        const statusLines=wrap(message,W-2*M-16,10);
        const rowHeight=23;
        const headerHeight=25+12*details.length+13*lines.length+13*statusLines.length;
        const header=(continued=false)=>{
          rect(pg,M,top,W-2*M,23,ink);
          text(pg,file.label+' · prints/'+file.name+(continued?' · продолжение':''),M+8,top+15,10,rgb(1,1,1),W-2*M-16);
          top+=25;
          for(const row of details){text(pg,row,M+8,top+10,9,muted);top+=12;}
          for(const row of lines){text(pg,row,M+8,top+11,10,ink);top+=13;}
          for(const row of statusLines){text(pg,row,M+8,top+11,10,g.analysis?.status==='ok'||rescued?muted:gapColor);top+=13;}
          rect(pg,M,top,W-2*M,20,pale);
          text(pg,'Исходный оттенок',M+10,top+14,9,muted);
          text(pg,unconfirmed?'Цветовой ориентир / Pantone':'Приблизительная краска / Pantone',M+194,top+14,9,muted);
          text(pg,'Совпадение',M+570,top+14,9,muted);
          text(pg,'ΔE',M+700,top+14,9,muted);
          top+=20;
        };
        // Не создаём пустую страницу для группы, если её первая строка ещё
        // помещается; длинные таблицы продолжаем на следующем листе.
        if(top+headerHeight+20+rowHeight>540 && top>111)nextPage();
        header();
        if(!rows.length) {
          text(pg,'Подбор красок не выполнен. Требуется ручное согласование.',M+10,top+15,10,muted);
          top+=28;
        }
        for(const [i,paint] of rows.entries()) {
          if(top+rowHeight>540){nextPage();header(true);}
          if(i%2===0)rect(pg,M,top,W-2*M,rowHeight,pale);
          const base=paint.role==='underbase';
          if(!base||paint.whiteArtwork)pg.drawRectangle({x:M+10,y:H-top-18,width:13,height:13,color:hexColor(paint.sourceHex),borderColor:line,borderWidth:.5});
          text(pg,base?(paint.whiteArtwork?.sourceHex??'—'):paint.sourceHex,M+30,top+15,10,ink,146);
          pg.drawRectangle({x:M+194,y:H-top-18,width:13,height:13,color:hexColor(paint.hex),borderColor:line,borderWidth:.5});
          const role=screenTonalRoleLabel(paint.tonalRole);
          const replaced=!base&&g.effectOperations?.some(op=>op.mode==='replace'&&op.colors.includes(paint.sourceHex.toLowerCase()));
          text(pg,base?(paint.name||'Белая подложка')+' · '+paint.hex:[role,paint.name||'Краска не подобрана',paint.hex,replaced?'заменяется эффектом':''].filter(Boolean).join(' · '),M+214,top+15,10,replaced?muted:ink,350);
          text(pg,base||paint.matchPercent===null?'—':mm(paint.matchPercent)+' %',M+570,top+15,10,ink,112);
          text(pg,base||paint.deltaE===null?'—':mm(paint.deltaE),M+700,top+15,10,muted,70);
          top+=rowHeight;
        }
        if(g.effectOperations?.length){
          const modes={modify:'Добавка к краске',replace:'Вместо краски',overlay:'Поверх краски'};
          const continued=()=>{
            if(top+35>540){nextPage();rect(pg,M,top,W-2*M,23,ink);text(pg,file.label+' · prints/'+file.name+' · спецэффекты',M+8,top+15,10,rgb(1,1,1),W-2*M-16);top+=25;}
          };
          continued();
          text(pg,'Спецэффекты по областям · чёрное на схеме — выбранная область (не фотоплёнка)',M+8,top+15,10,ink);
          top+=22;
          for(const [operationIndex,op] of g.effectOperations.entries()){
            const region=file.effectRegions?.find(r=>r.operationIndex===operationIndex);
            const selected=op.colors.map(hex=>{const paint=screenInkColors(g.analysis).find(p=>p.sourceHex.toLowerCase()===hex.toLowerCase());return hex+(paint?.name?' ('+paint.name+')':'');});
            const label=op.name+' · '+modes[op.mode];
            const counts=unconfirmed?'Формы уточнит технолог':['Форм: +'+op.formsAdded+' / −'+op.formsRemoved,op.extraForms?'доп. формы: '+op.extraForms:'',op.merged?'общая форма вместо нескольких цветов':''].filter(Boolean).join(' · ');
            const lines=wrap([label+' · '+counts,'Цветовые области: '+selected.join(', '),region?.note].filter(Boolean).join(String.fromCharCode(10)),W-2*M-108,9);
            // Long color lists can exceed an entire page. Keep them intact
            // and paginate bounded chunks, showing the reference image once.
            for(let offset=0;offset<lines.length;offset+=22){
              const part=lines.slice(offset,offset+22),showRegion=offset===0&&region?.bytes;
              const height=Math.max(showRegion?64:30,part.length*12+12);
              if(top+height>540){
                nextPage();rect(pg,M,top,W-2*M,23,ink);
                text(pg,file.label+' · prints/'+file.name+' · спецэффекты',M+8,top+15,10,rgb(1,1,1),W-2*M-16);
                top+=25;
              }
              rect(pg,M,top,W-2*M,height,pale);
              for(const [i,row] of part.entries())text(pg,row,M+10,top+13+i*12,9,ink,W-2*M-108);
              if(showRegion){
                const image=await pdf.embedPng(showRegion),fit=image.scaleToFit(82,52);
                pg.drawRectangle({x:W-M-91,y:H-top-59,width:85,height:54,color:rgb(1,1,1),borderColor:line,borderWidth:.5});
                pg.drawImage(image,{...fit,x:W-M-49-fit.width/2,y:H-top-32-fit.height/2});
              }
              top+=height+4;
            }
          }
        }
        top+=10;
      }
      if(!byDesign.size)text(pg,'Нет подтверждённых нанесений для подбора красок.',M,top+15,11,muted);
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
      paragraph(priceResp.knownGarmentTotal!==undefined?'Расчёт стоимости изделий':price?.garmentTotal != null || quotePriceIncludesPrint(product) ? 'Расчёт стоимости заказа' : 'Расчёт стоимости печати', true);
      if (price) {
        if (price.includesPrint) paragraph('Нанесение включено в стоимость изделий.');
        else if (price.garmentTotal === null) paragraph('Стоимость изделий не включена и уточняется отдельно.');
        else if (price.garmentTotal !== undefined && price.printTotal !== undefined)
          paragraph('Изделия — ' + rub(price.garmentTotal) + ' · Печать — ' + rub(price.printTotal));
        paragraph(`${rub(price.total)} за тираж · ${rub(price.perItem)}/шт.`);
        const rates=new Map<string,string[]>();
        for (const l of price.lines) {
          const rate=(mixed?(l.screenGroup?SCREEN_NAME:DTF_NAME)+' · ':'')+(l.format ?? (l.colors ? l.colors+' цв.' : 'полноцвет'))+' · '+rub(l.perItemRub)+'/шт.'+(l.setupRub?' · формы '+rub(l.setupRub):'');
          const names=rates.get(rate) ?? [];
          names.push(mixed?l.label.replace(/^(?:ДТФ(?:-печать)?|Шелкография) · /,''):l.label);
          rates.set(rate,names);
        }
        for (const [rate,names] of rates) paragraph(rate+' — '+names.join(', '),false,muted);
        for (const n of price.notes) if (!price.includesPrint || n!=='Нанесение включено в стоимость изделия.') paragraph(n, false, muted);
      } else {
        if(priceResp.knownGarmentTotal!==undefined) {
          paragraph('Изделия — '+rub(priceResp.knownGarmentTotal)+' за тираж.');
          paragraph('Печать и итоговая стоимость уточняются.');
          if(priceResp.problems.length)paragraph(priceResp.problems.join(' '));
        } else paragraph((quotePriceIncludesPrint(product)?'Стоимость изделия с нанесением уточняется. ':'Стоимость уточняется. ') + priceResp.problems.join(' '));
      }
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
