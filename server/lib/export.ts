import { MAX_PRINT_UPLOAD_BYTES,MAX_PRINT_UPLOAD_SIDE,MAX_PRINT_UPLOAD_PIXELS,PRINT_UPLOAD_NAME } from '../../shared/printUpload';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSleeve, variants } from '../../shared/sizing';
import { isApparel, printPricingMode } from '../../shared/productMode';
import { optionVisual, optionLabel, fixedOptionColor, selectedOption, selectedColorway, optionMenuColor } from '../../shared/productOptions';
import JSZip from 'jszip';
import { createCanvas, GlobalFonts, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import { createTechCard } from './techCard';
import {screenInkColors} from '../../shared/screenColorEffects';
import {buildScreenEffectRegions,type ScreenEffectRegion} from './screenEffectRegions';
import { garmentSideViews, garmentViews } from './garmentViews';
import { orderPreview } from './orderPreview';
import { HttpError } from './guards';
import type { DtfGroupPlan, Layer, PriceResponse, Pricing, Product, Project, Pt } from '../../shared/types';
import { pointInPolygon } from '../../shared/geometry';
import { printSafeZone, printTouchesMargin, type PrintSafeZone } from '../../shared/printSafeZone';
import { calcPrice } from '../../shared/pricing';
import { combinedPrintPlans, hasMixedPrintPlans, snapshotTechniqueLabel } from '../../shared/printPlanLabels';
import { effectiveDpi, groupPrints, isPrintable, isPrintPlaced, layerExtent, sizeScale, type PrintGroup } from '../../shared/prints';
import { printPalette } from '../../shared/colors';
import { CUSTOM_FONT_ID, drawStyledText, TYPOGRAPHY_FONTS, type TypographyFontId } from '../../shared/textTypography';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONT_PATH = path.join(HERE, '..', 'assets', 'fonts', 'DejaVuSans.ttf');
const FONT_FAMILY = 'DejaVu Sans';
const DPI = 300;
const PX_PER_MM = DPI / 25.4;
const MAX_SIDE_PX = 12000;
// Дополнительные исходники не должны требовать сотни мегабайт на один растр.
// Большой исходник сохраняется как точная загрузка или как текст в манифесте.
// 38×48 см при 300 dpi — около 25,5 млн пикселей: любой штатный формат помещается.
const MAX_ORIGINAL_PIXELS=32_000_000;

let fontRegistered = false;
function ensureFont() {
  if (!fontRegistered) {
    GlobalFonts.registerFromPath(FONT_PATH, FONT_FAMILY);
    fontRegistered = true;
  }
}

let typographyFontsRegistered = false;
function ensureTypographyFonts() {
  if (typographyFontsRegistered) return;
  for (const face of TYPOGRAPHY_FONTS) {
    const file = path.join(HERE, '..', 'assets', 'fonts', face.file);
    const registered = GlobalFonts.registerFromPath(file, face.family, {weight: face.weight, style: face.italic ? 'italic' : 'normal'});
    if (!registered) throw new Error('Не удалось зарегистрировать шрифт ' + face.file);
  }
  typographyFontsRegistered = true;
}

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function slug(s: string): string {
  const t = s
    .toLowerCase()
    .split('')
    .map((c) => TRANSLIT[c] ?? c)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return t || 'part';
}

// ---- PNG: запись метаданных 300 DPI (чанк pHYs) ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function withDpi(png: Buffer, dpi: number): Buffer {
  const ppm = Math.round(dpi / 0.0254);
  const data = Buffer.alloc(9);
  data.writeUInt32BE(ppm, 0);
  data.writeUInt32BE(ppm, 4);
  data[8] = 1; // метры
  const type = Buffer.from('pHYs');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(9);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  const chunk = Buffer.concat([len, type, data, crc]);
  const IHDR_END = 8 + 25;
  return Buffer.concat([png.subarray(0, IHDR_END), chunk, png.subarray(IHDR_END)]);
}

export function uploadPath(uploadsDir: string, file: string): string | null {
  const base = path.basename(file);
  return PRINT_UPLOAD_NAME.test(base) ? path.join(uploadsDir, base) : null;
}

export interface PrintFile {
  pieceId: string;
  layerKey: string;
  name: string;
  pieceName: string;
  label: string;
  /** Положение и размер принта на изделии выбранного размера, мм. */
  x: number;
  y: number;
  w: number;
  h: number;
  palette: string[];
  thumbnail: Buffer;
  minDpi: number | null;
  png: Buffer;
  /** Безопасная зона применялась к этому нанесению; исходный габарит и смещение сохранены. */
  safeCropMm?: number;
  emptyAfterCrop?: boolean;
  originalPng?: Buffer;
  originalSize?: {w:number;h:number};
  originalFiles?: string[];
  /** Новые заявки: группа и её габарит точно соответствуют снимку расчёта. */
  planned?: boolean;
  memberCount?: number;
  format?: string;
  /** Информация о красках из зафиксированного расчёта шелкографии. */
  screen?: NonNullable<PriceResponse['screenGroups']>[number];
  /** Optional low-resolution reference only, never production films. */
  effectRegions?:ScreenEffectRegion[];
  /** План конкретного размера в смешанном заказе, для списка файлов по технологиям. */
  mixedPlan?: DtfGroupPlan;
  /** Only supplied if a very large non-apparel layout is rasterized below 300 dpi. */
  rasterDpi?: number;
}

export interface ExportResult {
  zip: Buffer;
  pdf: Uint8Array;
  preview?: Buffer;
  prints: PrintFile[];
  warnings: string[];
}

/** Общий рендер прозрачного композита, без кодирования PNG и без растра 300 dpi
 * при анализе. Путь отрисовки слоёв и маски один и тот же для оценки и ТЗ. */
function printPainter(g:PrintGroup,scale:number,density:number,wPx:number,hPx:number,uploadsDir:string,
  imgCache:Map<string,Image>,warnings:string[],registerCustomFont?: (id:TypographyFontId)=>void,strict=false,imageSmoothingEnabled=true,decodedSources?:Map<string,ScreenDecodedSourceInfo>) {
  ensureFont();
  const canvas = createCanvas(wPx, hPx);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = imageSmoothingEnabled;
  ctx.imageSmoothingQuality = 'high';
  // Дальше рисуем в миллиметрах лекала; scale переводит их в размер выбранного изделия.
  const k = density * scale;
  let minDpi: number | null = null;
  // Several optional proxies within one analysis job may share this cache.
  // Count existing entries as well, so every pass obeys the same 4 MP cap.
  let cachePixels=strict?[...imgCache.values()].reduce((sum,img)=>sum+img.width*img.height,0):0;
  if(strict&&cachePixels>4_000_000)throw new Error('Слишком большой кэш изображений для анализа красок.');

  const draw = async (mask:Pt[][]|undefined, diagnostics:boolean) => {
    ctx.save();
    if (mask) {
      // В координатах исходной детали; для PNG начало локально сдвинуто на габарит группы.
      ctx.setTransform(k,0,0,k,-g.x0*k,-g.y0*k);
      ctx.beginPath();
      for (const ring of mask) {
        if (!ring.length) continue;
        ctx.moveTo(...ring[0]);
        for (let i=1;i<ring.length;i++) ctx.lineTo(...ring[i]);
        ctx.closePath();
      }
      ctx.clip('evenodd');
    }
    for (const l of g.layers) {
      ctx.save();
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.translate(l.cx - g.x0, l.cy - g.y0);
      ctx.rotate((l.rotation * Math.PI) / 180);
      if(strict && l.type==='image' && !l.file)throw new Error('Файл слоя для анализа цвета не найден.');
      if (l.type === 'image' && l.file) {
        const p = uploadPath(uploadsDir, l.file);
        if (!p || !fs.existsSync(p)) {
          if (strict) throw new Error('Файл слоя для анализа цвета не найден.');
          if (diagnostics) warnings.push(`Файл слоя на детали «${g.piece.name}» не найден, слой пропущен.`);
        } else {
          if(strict && ((l.srcWidthPx??0)*(l.srcHeightPx??0)>MAX_PRINT_UPLOAD_PIXELS ||
              fs.statSync(p).size>MAX_PRINT_UPLOAD_BYTES)) throw new Error('Слишком большое изображение для автоматического анализа красок.');
          let img = imgCache.get(p);
          if (!img) {
            img = await loadImage(p);
            if(strict && (img.width>MAX_PRINT_UPLOAD_SIDE || img.height>MAX_PRINT_UPLOAD_SIDE || img.width*img.height>MAX_PRINT_UPLOAD_PIXELS))
              throw new Error('Слишком большое изображение для автоматического анализа красок.');
            // При анализе держим небольшой кэш декодированных изображений; иначе несколько
            // больших загруженных слоёв удерживали бы в памяти все растры одновременно.
            if(!strict || cachePixels+img.width*img.height<=4_000_000) {
              imgCache.set(p,img);
              cachePixels+=img.width*img.height;
            }
          } else if(strict && (img.width>MAX_PRINT_UPLOAD_SIDE || img.height>MAX_PRINT_UPLOAD_SIDE || img.width*img.height>MAX_PRINT_UPLOAD_PIXELS)) {
            throw new Error('Слишком большое изображение для автоматического анализа красок.');
          }
          ctx.drawImage(img, -l.width / 2, -l.height / 2, l.width, l.height);
          if(strict&&decodedSources)decodedSources.set(p,{width:img.width,height:img.height});
          if (diagnostics && l.srcWidthPx && !p.endsWith('.svg')) {
            const dpi = effectiveDpi(l.srcWidthPx, l.width * scale);
            minDpi = minDpi === null ? dpi : Math.min(minDpi, dpi);
          }
        }
      } else if (l.type === 'text' && l.text && l.typography) {
        ensureTypographyFonts();
        if (CUSTOM_FONT_ID.test(l.typography.font)) {
          if (!registerCustomFont) throw new Error('Шрифт заказа не найден.');
          registerCustomFont(l.typography.font);
        }
        drawStyledText(ctx, l);
      } else if (l.type === 'text' && l.text) {
        ctx.font = `${l.height}px "${FONT_FAMILY}"`;
        ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(l.color ?? '') ? l.color! : '#000000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const mw = ctx.measureText(l.text).width;
        if (mw > 0 && l.width > 0) ctx.scale(l.width / mw, 1);
        ctx.fillText(l.text, 0, 0);
      }
      ctx.restore();
    }
    ctx.restore();
  };

  return {canvas,ctx,draw,get minDpi(){return minDpi;}};
}

async function renderPrint(g: PrintGroup, layerKey:string, scale: number, uploadsDir: string, imgCache: Map<string, Image>, warnings: string[], texture: Canvas|undefined, pdfOnly: boolean, registerCustomFont?: (id:TypographyFontId)=>void, crop?: {marginMm:number; inner:Pt[][]}, plan?:DtfGroupPlan, boundedRaster=false): Promise<PrintFile> {
  const w = (g.x1 - g.x0) * scale, h = (g.y1 - g.y0) * scale;
  // Для крупной нефутболочной развёртки не превышаем лимит памяти. DPI записывается
  // фактический, масштаб в мм и исходники слоёв сохранены; обычные файлы - 300 dpi.
  const rasterDpi=boundedRaster ? Math.min(DPI,Math.max(1,Math.floor(25.4*Math.min(
    (MAX_SIDE_PX-1)/Math.max(w,h),Math.sqrt((MAX_ORIGINAL_PIXELS-100000)/(w*h)))))) : DPI;
  const density = pdfOnly ? Math.min(PX_PER_MM, 1800 / Math.max(w, h)) : rasterDpi/25.4;
  const wPx = Math.max(1, Math.round(w * density)), hPx = Math.max(1, Math.round(h * density));
  if (wPx > MAX_SIDE_PX || hPx > MAX_SIDE_PX) {
    throw new Error(`Принт на детали «${g.piece.name}» слишком большой для экспорта (${Math.round(w)}×${Math.round(h)} мм).`);
  }
  const painter=printPainter(g,scale,density,wPx,hPx,uploadsDir,imgCache,warnings,registerCustomFont);
  const {canvas,ctx,draw}=painter;

  // Сохраняем uncut PNG до обрезки. Повторно рисуем в той же плоскости, чтобы
  // обрезка совпадала с 2D/3D, включая прозрачность и повороты всех слоёв.
  let originalPng:Buffer|undefined, originalSize:PrintFile['originalSize'];
  if (crop && !pdfOnly && !plan) {
    await draw(undefined,true);
    originalPng=withDpi(canvas.toBuffer('image/png'),DPI);
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,wPx,hPx);
    await draw(crop.inner,false);
  } else await draw(crop?.inner,true);
  // Новый габарит уже включает обрезку. Исходник группы рисуем отдельно
  // с полным габаритом: иначе часть исходного изображения будет потеряна.
  // Если полный файл слишком велик, исходные загрузки и отдельные слои остаются в архиве.
  if (plan && crop && !pdfOnly) {
    const original={...g,...layerBounds(g.layers)};
    if (renderable(original,scale)) {
      const source=await renderPrint(original,layerKey,scale,uploadsDir,imgCache,[],undefined,false,registerCustomFont);
      originalPng=source.png;
      originalSize={w:source.w,h:source.h};
    }
  }
  const emptyAfterCrop=!!crop && !hasInk(canvas);

  // В ТЗ и на модели показываем тот же отрисованный принт, включая поворот и прозрачность.
  if (texture) {
    const sx = texture.width / g.piece.width, sy = texture.height / g.piece.height;
    texture.getContext('2d').drawImage(canvas, g.x0 * sx, g.y0 * sy, (g.x1 - g.x0) * sx, (g.y1 - g.y0) * sy);
  }
  // Миниатюра конкретного файла без размерных линий и соседних нанесений.
  const ratio = Math.min(1,800/wPx,360/hPx);
  const thumb = createCanvas(Math.max(1,Math.round(wPx*ratio)),Math.max(1,Math.round(hPx*ratio)));
  thumb.getContext('2d').drawImage(canvas,0,0,thumb.width,thumb.height);
  const thumbnail = thumb.toBuffer('image/png');
  const png = pdfOnly ? Buffer.alloc(0) : withDpi(canvas.toBuffer('image/png'), rasterDpi);
  const name = `${slug(g.piece.name)}_${Math.round(w)}x${Math.round(h)}mm.png`;
  if (originalPng?.equals(png)) originalPng=undefined; // нет видимой разницы — не дублируем файл
  const originalFiles=crop ? [...new Set(g.layers.flatMap(l=>l.type==='image' && l.file && uploadPath(uploadsDir,l.file) ? [l.file] : []))] : undefined;
  return { name, layerKey, pieceId: g.piece.id, pieceName: g.piece.name, label: g.label, x: g.x0 * scale, y: g.y0 * scale, w, h, palette: printPalette(g.layers), minDpi:painter.minDpi, png, thumbnail,
    ...(crop ? {safeCropMm:crop.marginMm,emptyAfterCrop,originalPng,originalFiles,...(originalPng && originalSize?{originalSize}:{})} : {}),
    ...(plan ? {planned:true,memberCount:g.layers.length,format:plan.format} : {}),
    ...(rasterDpi<DPI ? {rasterDpi} : {}) };
}

function layerBounds(layers:Layer[]) {
  const ext=layers.map(layerExtent);
  return {x0:Math.min(...ext.map(e=>e.x0)),y0:Math.min(...ext.map(e=>e.y0)),
    x1:Math.max(...ext.map(e=>e.x1)),y1:Math.max(...ext.map(e=>e.y1))};
}
function originalPixels(g:Pick<PrintGroup,'x0'|'x1'|'y0'|'y1'>,scale:number) {
  const w=Math.round((g.x1-g.x0)*scale*PX_PER_MM), h=Math.round((g.y1-g.y0)*scale*PX_PER_MM);
  return w>0 && h>0 && w<=MAX_SIDE_PX && h<=MAX_SIDE_PX && w*h<=MAX_ORIGINAL_PIXELS ? w*h : Infinity;
}
function renderable(g:Pick<PrintGroup,'x0'|'x1'|'y0'|'y1'>,scale:number) {
  return Number.isFinite(originalPixels(g,scale));
}

/** Снимок расчёта — единственный источник состава групп новых заявок.
 * Старые снимки не получили dtfGroups и сохраняют прежнюю группировку.
 */
function plannedGroups(product:Product,project:Project,plans:DtfGroupPlan[]) {
  const used=new Set<number>();
  return plans.filter(p=>p.size===project.size).map(plan=>{
    const piece=product.pieces.find(p=>p.id===plan.pieceId);
    if (!piece || !isPrintable(piece) || !plan.layerIndices.length ||
        plan.layerIndices.length!==plan.layerIds.length ||
        ![plan.x0,plan.y0,plan.x1,plan.y1].every(Number.isFinite) ||
        plan.x1<=plan.x0 || plan.y1<=plan.y0) throw new Error('В снимке заявки повреждён план печати.');
    const layers=plan.layerIndices.map((i,j)=>{
      const l=project.layers[i];
      if (!Number.isInteger(i) || used.has(i) || !l || !l.visible || l.id!==plan.layerIds[j] ||
          l.pieceId!==piece.id || (isApparel(product) && !isPrintPlaced(piece,l)) || (j && i<=plan.layerIndices[j-1]))
        throw new Error('В снимке заявки повреждён состав нанесения.');
      used.add(i);
      return l;
    });
    const group:PrintGroup={piece,layers,label:plan.label,x0:plan.x0,y0:plan.y0,x1:plan.x1,y1:plan.y1,outsideRatio:0};
    return {group,plan};
  });
}

/** Обрезка используется одинаково при анализе красок и экспорте.
 * Для старых снимков без safeMarginMm прежнее поведение сохраняется. */
function groupCrop(product:Product,project:Project,g:PrintGroup,scale:number,zones:Map<string,PrintSafeZone>) {
  const forceClip=!isApparel(product);
  const margin=project.safeMarginMm ?? (forceClip?product.printMarginMm:0);
  const marginMm=typeof margin==='number' && Number.isFinite(margin) && margin>0 ? margin : 0;
  if (!forceClip && !marginMm) return undefined;
  let zone=zones.get(g.piece.id);
  if(!zone) { zone=printSafeZone(g.piece.contour,marginMm/scale); zones.set(g.piece.id,zone); }
  const outside=g.layers.some(l=>printTouchesMargin(zone!,l) || !zone!.inner.reduce((inside,ring)=>inside!==pointInPolygon(l.cx,l.cy,ring),false));
  return forceClip || outside ? {marginMm,inner:zone.inner} : undefined;
}

/** Те же физические границы обрезки для консервативного ключа формы. */
export function screenGroupCrop(product:Product,project:Project,plan:DtfGroupPlan) {
  const entry=plannedGroups(product,project,[plan])[0];
  if(!entry)throw new Error('Размер группы для анализа не совпадает с проектом.');
  return groupCrop(product,project,entry.group,sizeScale(product,project.size),new Map());
}

/** A flat product always installs its safe-zone clip, even on a group
 * entirely inside it. A clip object alone is not evidence that the actual
 * rendered artwork is clipped. Existing source proofs may treat that
 * particular geometry as uncut only if the WHOLE proxy frame, buffered by
 * two pixels, is strictly in the even-odd safe zone. A concavity, separate
 * island, inner hole or boundary contact makes this witness unavailable.
 * The actual painter still uses the original clip and replays ALL pixels.
 */
export function screenGroupIsUnclippedForProof(product:Product,project:Project,plan:DtfGroupPlan,maxSide=512):boolean {
  try {
    const crop=screenGroupCrop(product,project,plan);
    if(!crop)return true; // Keep existing no-clip behavior.
    const {x0,y0,x1,y1}=plan,scale=sizeScale(product,project.size);
    if(![x0,y0,x1,y1,scale].every(Number.isFinite)||x1<=x0||y1<=y0||scale<=0||
      !Number.isInteger(maxSide)||maxSide<1||maxSide>1024)return false;
    const rings=crop.inner;
    if(!rings.length||rings.reduce((n,r)=>n+r.length,0)>4096||
      rings.some(r=>r.length<3||r.some(p=>p.length!==2||!p.every(Number.isFinite))))return false;
    // In coordinates of the same group painter: density <= 300 dpi and
    // <= maxSide pixels along the longer axis. The buffer conservatively
    // excludes antialias fringe and geometry-rounding uncertainty.
    const pad=2*Math.max(1/(PX_PER_MM*scale),Math.max(x1-x0,y1-y0)/maxSide,0.001),a=x0-pad,b=y0-pad,c=x1+pad,d=y1+pad;
    if(![a,b,c,d].every(Number.isFinite))return false;
    if(![[a,b],[a,d],[c,b],[c,d]].every(([x,y])=>rings.reduce((inside,r)=>inside!==pointInPolygon(x,y,r),false)))return false;
    const touches=(u:Pt,v:Pt)=>{
      let lo=0,hi=1;const dx=v[0]-u[0],dy=v[1]-u[1];
      for(const [p,q] of [[-dx,u[0]-a],[dx,c-u[0]],[-dy,u[1]-b],[dy,d-u[1]]]){
        if(p===0){if(q<0)return false;continue;}
        const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);
        if(lo>hi)return false;
      }
      return true;
    };
    return !rings.some(r=>r.some((p,i)=>touches(p,r[(i+1)%r.length])));
  }catch{return false;}
}

export type ScreenDecodedSourceInfo={width:number;height:number};
export interface ScreenProxyOptions {
  /** Nearest sampling is optional evidence, not the production raster. */
  imageSmoothingEnabled?:boolean;
  /** Empty cache created and reused only within a single worker job for these sources. */
  imageCache?:Map<string,Image>;
  /** Successful primary draws only; no retained decoded raster. */
  decodedSources?:Map<string,ScreenDecodedSourceInfo>;
}

/** Прозрачная уменьшенная копия именно производственной группы. product/project
 * должны относиться к выбранному размеру, как результат variants(). По умолчанию
 * 512×512 со сглаживанием, дополнительный проход не более 1024×1024, без
 * промежуточного полноразмерного композита или кодирования PNG.
 * Отсутствие исходника — ошибка анализа, а не повод молча пропускать цвет. */
export async function renderScreenProxy(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,
  registerCustomFont?: (id:TypographyFontId)=>void,maxSide=512,options:ScreenProxyOptions={}):Promise<{rgba:Uint8ClampedArray;width:number;height:number}> {
  if(!Number.isInteger(maxSide)||maxSide<1||maxSide>1024) throw new Error('Некорректный размер копии для анализа красок.');
  const entry=plannedGroups(product,project,[plan])[0];
  if(!entry)throw new Error('Размер группы для анализа не совпадает с проектом.');
  const g=entry.group, scale=sizeScale(product,project.size);
  const w=(g.x1-g.x0)*scale,h=(g.y1-g.y0)*scale;
  if(!(Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0))throw new Error('Некорректные размеры группы для анализа красок.');
  const density=Math.min(PX_PER_MM,maxSide/Math.max(w,h));
  const width=Math.max(1,Math.round(w*density)),height=Math.max(1,Math.round(h*density));
  const crop=groupCrop(product,project,g,scale,new Map());
  const painter=printPainter(g,scale,density,width,height,uploadsDir,options.imageCache??new Map(),[],registerCustomFont,true,options.imageSmoothingEnabled??true,options.decodedSources);
  await painter.draw(crop?.inner,false);
  return {rgba:painter.ctx.getImageData(0,0,width,height).data,width,height};
}

// Читаем небольшими полосами: не создаём дополнительный буфер всей картинки 300 dpi.
function hasInk(canvas:Canvas) {
  const ctx=canvas.getContext('2d');
  for(let y=0;y<canvas.height;y+=64) {
    const pixels=ctx.getImageData(0,y,canvas.width,Math.min(64,canvas.height-y)).data;
    for(let i=3;i<pixels.length;i+=4) if(pixels[i]) return true;
  }
  return false;
}

interface ExportOptions {
  includePreview?: boolean;
  /** Необязательный лимит только для общего архива: обычный экспорт не меняется. */
  maxArchiveBytes?: number;
  pdfLogo?: Buffer;
  product: Product;
  project: Project;
  pricing: Pricing;
  uploadsDir: string;
  registerCustomFont?: (id:TypographyFontId)=>void;
  price?: PriceResponse;
  order?: { id: number; comment: string; date: string };
}

interface ArchiveBudget { max:number; used:number }
function archiveBudgetExceeded() {
  return new HttpError(413,'Общий архив превышает безопасный размер. Скачайте сводный PDF или разделите заказ на несколько заявок.');
}
function reserveArchive(budget:ArchiveBudget|undefined,bytes:number) {
  if(!budget)return;
  if(!Number.isSafeInteger(bytes)||bytes<0||budget.used+bytes>budget.max)throw archiveBudgetExceeded();
  budget.used+=bytes;
}

async function prepare(opts: ExportOptions, pdfOnly: boolean,budget?:ArchiveBudget) {
  const rows = variants(opts.product,opts.project);
  if (!rows.length) throw new Error('В заказе не указаны размеры.');
  const price = opts.price ?? calcPrice(opts);
  const card = await createTechCard(FONT_PATH,opts.product.name,opts.pdfLogo);
  const files = new Map<string,PrintFile>(), warnings: string[] = [];
  // Отступы остаются индивидуальными, файлы печати общие для всего тиража.
  const reference = Math.max(0,rows.findIndex(r=>r.project.size===opts.project.size));
  const sizes: Awaited<ReturnType<typeof prepareSize>>[]=[];
  for (const [i,row] of rows.entries()) {
    const main=i===reference;
    const data = await prepareSize({...opts,product:row.product,project:row.project,price,
      includePreview:main && opts.includePreview},pdfOnly,files,main,budget);
    sizes.push(data);
    warnings.push(...data.warnings);
  }
  // Freeze region previews from the same clipped artwork and saved effect plan.
  // Limit work for large multi-size/multi-item orders; hash-equivalent rows reuse
  // the same preview. Existing ordinary/DТФ files never take this extra path.
  const regionBudget={remainingPixels:12_000_000,remainingFiles:64};
  const regionCache=new Map<string,{name:string;regions:ScreenEffectRegion[]}>();
  for(const size of sizes)for(const print of size.prints){
    if(!print.screen?.effectOperations?.length)continue;
    const key=JSON.stringify([print.name,print.screen.analysis?.inks,print.screen.effectOperations]);
    let cached=regionCache.get(key);
    if(!cached){
      cached={name:String(regionCache.size+1).padStart(3,'0')+'_'+print.name.replace(/\.png$/i,''),regions:await buildScreenEffectRegions(print.thumbnail,print.screen,regionBudget)};
      regionCache.set(key,cached);
    }
    print.effectRegions=cached.regions;
  }
  const source=sizes[reference];
  const unique=[...new Set(warnings)];
  await card.render({...source,warnings:unique},sizes);
  const screenFiles=price.screenGroups!==undefined?sizes.flatMap(size=>size.prints.flatMap(p=>p.screen?
    [{file:'prints/'+p.name,group:p.screen,...(p.effectRegions?{effectRegions:p.effectRegions.map(r=>{
      const key=JSON.stringify([p.name,p.screen!.analysis?.inks,p.screen!.effectOperations]);
      return {operationIndex:r.operationIndex,width:r.width,height:r.height,...(r.bytes?{file:'effect-regions/'+regionCache.get(key)!.name+'_'+String(r.operationIndex+1).padStart(2,'0')+'.png'}:{note:r.note})};
    })}:{})}]:[])):undefined;
  const mixedFiles=hasMixedPrintPlans(price)?sizes.flatMap(size=>size.prints.flatMap(p=>p.mixedPlan?
    [{file:'prints/'+p.name,technique:p.screen?'screen' as const:'dtf' as const,group:p.mixedPlan}]:[])):undefined;
  return {prints:[...files.values()],pdf:await card.save(),preview:source.preview,warnings:unique,
    ...(screenFiles!==undefined?{screenFiles}:{}),...(mixedFiles!==undefined?{mixedFiles}:{}),regionCache};
}

// В пределах проекта индексы однозначно задают исходные слои. При градации может
// измениться расстояние между ними. Убираем лишь погрешность вычислений в мм.
function printKey(g:PrintGroup, layers:string, scale:number, crop?: {marginMm:number;inner:Pt[][]}) {
  const mm = (v:number)=>Math.round(v*scale*1e6);
  return JSON.stringify([layers,mm(g.x1-g.x0),mm(g.y1-g.y0),
    g.layers.map(l=>[mm(l.cx-g.x0),mm(l.cy-g.y0),mm(l.width),mm(l.height),l.rotation]),
    // Маска в координатах PNG, одинаковый габарит не означает одинаковую обрезку.
    ...(crop ? [[crop.marginMm,crop.inner.map(r=>r.map(([x,y])=>[mm(x-g.x0),mm(y-g.y0)]))]] : [])]);
}

async function prepareSize(opts: ExportOptions, pdfOnly: boolean,files:Map<string,PrintFile>,first:boolean,budget?:ArchiveBudget) {
  const { product, project, pricing, uploadsDir } = opts;
  const scale = sizeScale(product, project.size);
  const priceResp = opts.price ?? calcPrice({ project, product, pricing });
  const warnings: string[] = first ? [...priceResp.warnings] : [];
  const prints: PrintFile[] = [];
  const imgCache = new Map<string, Image>();

  const textures = new Map<string, Canvas>();
  const productionPlans=combinedPrintPlans(priceResp);
  const mixed=hasMixedPrintPlans(priceResp);
  const entries: {group:PrintGroup;plan?:DtfGroupPlan}[] = productionPlans===undefined
    ? groupPrints(product, project).prints.map(group=>({group}))
    : plannedGroups(product,project,productionPlans);
  const groups=entries.map(e=>e.group);
  // У старых снимков нет safeMarginMm: экспорт и архив остаются прежними.
  const forceClip=!isApparel(product);
  const margin=project.safeMarginMm ?? (forceClip?product.printMarginMm:0);
  const marginMm=typeof margin==='number' && Number.isFinite(margin) && margin>0 ? margin : 0;
  const zones=new Map<string,PrintSafeZone>();
  const resolution = Math.min(1400, Math.floor(4000 / Math.sqrt(new Set(groups.map(g => g.piece.id)).size)));
  for (const {group:g,plan} of entries) {
    const piece = g.piece;
    const screen=priceResp.screenGroups?.find(group=>group===plan);
    let texture = textures.get(piece.id);
    if (!texture && first) {
      const k = resolution / Math.max(piece.width, piece.height);
      texture = createCanvas(Math.max(1, Math.round(piece.width * k)), Math.max(1, Math.round(piece.height * k)));
      const ctx = texture.getContext('2d');
      ctx.fillStyle = fixedOptionColor(product,project.optionId,project.colorwayId,project.colorwayCustomHex)??project.color;
      ctx.fillRect(0, 0, texture.width, texture.height);
      textures.set(piece.id, texture);
    }
    // Сортировка нанесений и состав групп могут различаться после градации.
    const layerKey=g.layers.map(l=>project.layers.indexOf(l)).join(',');
    const crop=groupCrop(product,project,g,scale,zones);
    const key=printKey(g,layerKey,scale,crop);
    const shared=files.get(key);
    if (shared && !texture) {
      prints.push({...shared,x:g.x0*scale,y:g.y0*scale,label:g.label,...(plan?{format:plan.format}:{}),...(mixed&&plan?{mixedPlan:plan}:{}),...(screen?{screen,palette:screenInkColors(screen.analysis).map(ink=>ink.sourceHex)}: {})});
      if (shared.emptyAfterCrop) warnings.push(`Размер ${project.size}: «${shared.name}» полностью скрыт безопасной зоной, проверьте размещение до печати.`);
      continue;
    }
    const pf = await renderPrint(g, layerKey, scale, uploadsDir, imgCache, warnings, texture, pdfOnly, opts.registerCustomFont,crop,plan,forceClip||printPricingMode(product)==='quote'||!!screen);
    if(screen){
      pf.screen=screen;
      pf.palette=screenInkColors(screen.analysis).map(ink=>ink.sourceHex);
    }
    if(mixed&&plan)pf.mixedPlan=plan;
    pf.name=shared?.name ?? String(files.size+1).padStart(2,'0')+'_'+(mixed?(screen?'screen_':'dtf_'):'')+pf.name;
    if (!shared) {
      reserveArchive(budget,pf.png.length+(pf.originalPng?.length??0));
      files.set(key,pf);
    }
    prints.push(pf);
    if (pf.rasterDpi && !shared) warnings.push(`Нанесение «${pf.name}»: большая зона; PNG сохранён в физическом размере при ${pf.rasterDpi} dpi. Для производства проверьте качество по исходникам в originals.`);
    if (pf.safeCropMm!==undefined && !shared && forceClip &&
        (pf.originalPng || g.layers.some(l=>layerExtent(l).x0<0 || layerExtent(l).y0<0 ||
          layerExtent(l).x1>g.piece.width || layerExtent(l).y1>g.piece.height))) {
      warnings.push(`Нанесение «${pf.name}» ограничено границей зоны печати${marginMm?' с отступом '+marginMm+' мм':''}. Исходники слоёв - originals.`);
    }
    if (pf.safeCropMm && !shared && !forceClip) warnings.push(plan
      ? `Нанесение «${pf.name}»: принт ограничен безопасным отступом ${pf.safeCropMm} мм. Габариты и положение соответствуют производственному файлу в prints; исходники — originals.`
      : `Нанесение «${pf.name}»: за безопасным отступом ${pf.safeCropMm} мм принт скрыт. Габариты и положение относятся к исходному файлу. В папке prints — производственная версия; оригинал, если он отличается, — originals/prints.`);
    if (pf.emptyAfterCrop) warnings.push(`Размер ${project.size}: «${pf.name}» полностью скрыт безопасной зоной, проверьте размещение до печати.`);
    if (pf.minDpi !== null && pf.minDpi < 150) warnings.push(`Низкое разрешение у принта «${pf.name}»: ${pf.minDpi} dpi (нужно не меньше 150, лучше 300).`);
    else if (pf.minDpi !== null && pf.minDpi < 300) warnings.push(`Разрешение принта «${pf.name}» ${pf.minDpi} dpi: ниже 300, печать может быть мягче.`);
  }

  let views: Buffer[] = [];
  let sideViews = new Map<string,Buffer>();
  if (first && product.glbUrl && /^\/uploads\/[a-f0-9-]{36}\.glb$/i.test(product.glbUrl)) {
    try {
      const file = path.join(uploadsDir, path.basename(product.glbUrl));
      const glb=await fs.promises.readFile(file);
      views = garmentViews(glb, product, project.color, textures,false,project.optionId,project.colorwayId,project.colorwayCustomHex);
      if (isApparel(product) && groups.some(g=>isSleeve(g.piece))) {
        sideViews=garmentSideViews(glb,product,project.color,textures);
      }
    } catch (e) {
      console.warn('Не удалось построить 3D-превью для ТЗ:', e);
    }
  }
  if (first && !views.length) warnings.push('3D-превью недоступно. Проверьте файл модели и привязки деталей.');
  let preview: Buffer | undefined;
  if (opts.includePreview && opts.order) {
    try {
      const visual=optionVisual(product,project.optionId,project.colorwayId,project.colorwayCustomHex);
      const option=visual?selectedOption(product,project.optionId):undefined;
      const way=selectedColorway(product,project.optionId,project.colorwayId);
      const label=option
        ? [option.name,...(way?[way.name]:[]),...(way&&project.colorwayCustomHex?['Свой цвет '+project.colorwayCustomHex.toUpperCase()]:[]),visual?.heatReveal?'Принт в нагретом состоянии':snapshotTechniqueLabel(project,priceResp),...(visual?.glitter?['Покрытие с блёстками']:[])].join(' · ')
        : mixed?snapshotTechniqueLabel(project,priceResp):undefined;
      preview = await orderPreview(opts.order.id, product, project.color, textures, views,opts.pdfLogo,label);
    } catch {
      console.warn('Не удалось собрать фото заявки №', opts.order.id);
    }
  }
  return { product,project,prints,warnings,priceResp,scale,textures,views,sideViews,order:opts.order,preview };
}

export async function buildPdf(opts: ExportOptions): Promise<Omit<ExportResult, 'zip'>> {
  return prepare(opts, true);
}

// Отдельный неизменённый исходник каждого размещённого слоя, включая текст
// и те слои, которые безопасная зона полностью исключила из производственного плана.
// Для смешанного тиража масштаб слоёв постоянен: одному слою нужен один исходник.
async function addLayerOriginals(zip:JSZip,opts:ExportOptions,sources:Set<string>,archiveBudget?:ArchiveBudget) {
  const rows=variants(opts.product,opts.project);
  const seen=new Set<string>(), imgCache=new Map<string,Image>();
  const layers:unknown[]=[];
  // Ограничиваем суммарный объём дополнительных растров (50 наложенных
  // слоёв могут иначе создать десятки больших дублирующих PNG).
  let budget=180_000_000;
  for (const row of rows) {
    const {product,project}=row, scale=sizeScale(product,project.size);
    for (const [i,l] of project.layers.entries()) {
      if (!l.visible) continue;
      const piece=product.pieces.find(p=>p.id===l.pieceId);
      if (!piece || !isPrintable(piece) || (isApparel(product) && !isPrintPlaced(piece,l))) continue;
      const key=i+'|'+scale;
      if (seen.has(key)) continue;
      seen.add(key);
      const group:PrintGroup={piece,layers:[l],label:piece.name,...layerExtent(l),outsideRatio:0};
      if (l.type==='image' && l.file && uploadPath(opts.uploadsDir,l.file)) sources.add(l.file);
      const name='originals/layers/'+String(i+1).padStart(2,'0')+'_'+slug(piece.name)+
        (scale===1?'':'_'+slug(project.size))+'_'+l.type+'.png';
      // То, что нельзя растрировать в допустимых лимитах, остаётся в исходном
      // формате загрузки (изображение) либо как текст с типографикой (манифест).
      const cost=originalPixels(group,scale);
      const png=cost<=budget
        ? (await renderPrint(group,String(i),scale,opts.uploadsDir,imgCache,[],undefined,false,opts.registerCustomFont)).png
        : null;
      if(png) { reserveArchive(archiveBudget,png.length);zip.file(name,png); budget-=cost; }
      layers.push({index:i,size:project.size,scale,layer:l,originalPng:png?name:null,
        ...(!png?{originalPngNote:'Растровая копия не создана из-за лимита дополнительных растров; сохранён исходник.'}:{}),
        originalUpload:l.file && uploadPath(opts.uploadsDir,l.file)?'originals/uploads/'+path.basename(l.file):null});
    }
  }
  const way=selectedColorway(opts.product,opts.project.optionId,opts.project.colorwayId);
  const manifest=JSON.stringify({version:1,layers,groups:opts.price?combinedPrintPlans(opts.price):undefined,
    ...(opts.price?.price?.includesPrint?{price:opts.price.price}:{}),
    ...(optionVisual(opts.product,opts.project.optionId,opts.project.colorwayId,opts.project.colorwayCustomHex)?{productOption:{id:opts.project.optionId,
      label:optionLabel(opts.product,opts.project.optionId,way?.id,opts.project.colorwayCustomHex),
      ...(way?{colorwayId:way.id,colorwayName:way.name,colorwayCustomHex:opts.project.colorwayCustomHex,
        menuColor:optionMenuColor(opts.product,opts.project.optionId,way.id,opts.project.colorwayCustomHex)}:{}),color:opts.project.color,visual:optionVisual(opts.product,opts.project.optionId,opts.project.colorwayId,opts.project.colorwayCustomHex),
      knownGarmentTotal:opts.price?.knownGarmentTotal,
      note:'Принты в prints содержат исходное нанесение без цвета изделия и без анимации нагрева.'}}:{}),
    ...(opts.price&&hasMixedPrintPlans(opts.price)?{dtfGroups:opts.price.dtfGroups,screenGroups:opts.price.screenGroups}:{}),
    ...(opts.price?.screenGroups!==undefined?{screenPrinting:{note:'Краски и Pantone определены ориентировочно; маски форм не сформированы. Сверить оттенки с образцами и согласовать с дизайнером.'}}:{})},null,2);
  reserveArchive(archiveBudget,Buffer.byteLength(manifest));
  zip.file('originals/manifest.json',manifest);
}

export async function buildExport(opts: ExportOptions): Promise<ExportResult> {
  const price=opts.price ?? calcPrice(opts);
  opts={...opts,price};
  if(opts.maxArchiveBytes!==undefined&&(!Number.isSafeInteger(opts.maxArchiveBytes)||opts.maxArchiveBytes<=0))throw archiveBudgetExceeded();
  const budget=opts.maxArchiveBytes===undefined?undefined:{max:opts.maxArchiveBytes,used:0};
  const { prints, pdf, warnings, preview, screenFiles, mixedFiles, regionCache } = await prepare(opts, false,budget);
  const zip = new JSZip();
  const sources=new Set<string>();
  for (const p of prints) {
    zip.file(`prints/${p.name}`, p.png);
    if(p.originalPng) {
      // У нового обрезанного файла исходный габарит может отличаться: не
      // называем необрезанное изображение размером производственной версии.
      const originalName=p.originalSize
        ? p.name.replace(/_\d+x\d+mm\.png$/,`_${Math.round(p.originalSize.w)}x${Math.round(p.originalSize.h)}mm_uncut.png`)
        : p.name;
      zip.file(`originals/prints/${originalName}`,p.originalPng);
    }
    for(const f of p.originalFiles ?? []) sources.add(f);
  }
  if (price.dtfGroups!==undefined||price.screenGroups!==undefined) await addLayerOriginals(zip,opts,sources,budget);
  if(screenFiles!==undefined) {
    for(const cached of regionCache.values())for(const region of cached.regions)if(region.bytes){
      reserveArchive(budget,region.bytes.length);
      zip.file('effect-regions/'+cached.name+'_'+String(region.operationIndex+1).padStart(2,'0')+'.png',region.bytes);
    }
    const manifest=JSON.stringify({version:1,
      note:'Ориентировочный подбор красок. В prints — цветной макет, не цветоделённые маски. Перед печатью согласуйте краски и формы с дизайнером.',
      ...(screenFiles.some(f=>f.group.analysis?.reviewCodes?.includes('photo'))?{photoReviewNote:'Для групп с причиной photo исходные оттенки и формообразующие операции служат только ориентирами; число форм не подтверждено, требуется отдельное полноцветное цветоделение.'}:{}),
      ...(screenFiles.some(f=>f.group.analysis?.formCountsUnconfirmed===true)?{unconfirmedFormNote:'Для групп с неподтверждённым числом форм палитра и операции являются ориентирами; технолог проверяет цветоделение.'}:{}),
      ...(regionCache.size?{effectRegionsNote:'effect-regions — чёрные области с прозрачным фоном, только справочные маски выбора спецэффектов. Не являются фотоплёнками или готовым цветоделением.'}:{}),
      groups:screenFiles},null,2);
    reserveArchive(budget,Buffer.byteLength(manifest));
    zip.file('screen-printing.json',manifest);
  }
  if(mixedFiles!==undefined) {
    const manifest=JSON.stringify({version:1,
      note:'Отдельные производственные нанесения ДТФ и шелкографии. В prints — цветные макеты; маски форм шелкографии не сформированы.',
      groups:mixedFiles},null,2);
    reserveArchive(budget,Buffer.byteLength(manifest));
    zip.file('applications.json',manifest);
  }
  for(const f of sources) {
    const source=uploadPath(opts.uploadsDir,f);
    if(source && fs.existsSync(source)) {
      if(budget&&fs.statSync(source).size>budget.max-budget.used)throw archiveBudgetExceeded();
      const bytes=fs.readFileSync(source);
      reserveArchive(budget,bytes.length);
      zip.file('originals/uploads/'+path.basename(source),bytes);
    }
  }
  reserveArchive(budget,pdf.byteLength);
  zip.file('techcard.pdf', pdf);
  if (warnings.length) {
    const text=warnings.join('\n') + '\n';
    reserveArchive(budget,Buffer.byteLength(text));
    zip.file('warnings.txt',text);
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  if(budget&&buf.length>budget.max)throw archiveBudgetExceeded();
  return { zip: buf, pdf, prints, warnings, preview };
}
