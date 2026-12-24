import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSleeve, variants } from '../../shared/sizing';
import JSZip from 'jszip';
import { createCanvas, GlobalFonts, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import { createTechCard } from './techCard';
import { garmentSideViews, garmentViews } from './garmentViews';
import { orderPreview } from './orderPreview';
import type { PriceResponse, Pricing, Product, Project } from '../../shared/types';
import { calcPrice } from '../../shared/pricing';
import { effectiveDpi, groupPrints, sizeScale, type PrintGroup } from '../../shared/prints';
import { printPalette } from '../../shared/colors';
import { CUSTOM_FONT_ID, drawStyledText, TYPOGRAPHY_FONTS, type TypographyFontId } from '../../shared/textTypography';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONT_PATH = path.join(HERE, '..', 'assets', 'fonts', 'DejaVuSans.ttf');
const FONT_FAMILY = 'DejaVu Sans';
const DPI = 300;
const PX_PER_MM = DPI / 25.4;
const MAX_SIDE_PX = 12000;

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

const UPLOAD_NAME = /^[a-f0-9-]{36}\.(png|jpg|svg)$/;

export function uploadPath(uploadsDir: string, file: string): string | null {
  const base = path.basename(file);
  return UPLOAD_NAME.test(base) ? path.join(uploadsDir, base) : null;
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
}

export interface ExportResult {
  zip: Buffer;
  pdf: Uint8Array;
  preview?: Buffer;
  prints: PrintFile[];
  warnings: string[];
}

async function renderPrint(g: PrintGroup, layerKey:string, scale: number, uploadsDir: string, imgCache: Map<string, Image>, warnings: string[], texture: Canvas|undefined, pdfOnly: boolean, registerCustomFont?: (id:TypographyFontId)=>void): Promise<PrintFile> {
  const w = (g.x1 - g.x0) * scale, h = (g.y1 - g.y0) * scale;
  const density = pdfOnly ? Math.min(PX_PER_MM, 1800 / Math.max(w, h)) : PX_PER_MM;
  const wPx = Math.max(1, Math.round(w * density)), hPx = Math.max(1, Math.round(h * density));
  if (wPx > MAX_SIDE_PX || hPx > MAX_SIDE_PX) {
    throw new Error(`Принт на детали «${g.piece.name}» слишком большой для экспорта (${Math.round(w)}×${Math.round(h)} мм).`);
  }
  ensureFont();
  const canvas = createCanvas(wPx, hPx);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Дальше рисуем в миллиметрах лекала; scale переводит их в размер выбранного изделия.
  const k = density * scale;
  let minDpi: number | null = null;

  for (const l of g.layers) {
    ctx.save();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.translate(l.cx - g.x0, l.cy - g.y0);
    ctx.rotate((l.rotation * Math.PI) / 180);
    if (l.type === 'image' && l.file) {
      const p = uploadPath(uploadsDir, l.file);
      if (!p || !fs.existsSync(p)) {
        warnings.push(`Файл слоя на детали «${g.piece.name}» не найден, слой пропущен.`);
      } else {
        let img = imgCache.get(p);
        if (!img) {
          img = await loadImage(p);
          imgCache.set(p, img);
        }
        ctx.drawImage(img, -l.width / 2, -l.height / 2, l.width, l.height);
        if (l.srcWidthPx && !p.endsWith('.svg')) {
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
  const png = pdfOnly ? Buffer.alloc(0) : withDpi(canvas.toBuffer('image/png'), DPI);
  const name = `${slug(g.piece.name)}_${Math.round(w)}x${Math.round(h)}mm.png`;
  return { name, layerKey, pieceId: g.piece.id, pieceName: g.piece.name, label: g.label, x: g.x0 * scale, y: g.y0 * scale, w, h, palette: printPalette(g.layers), minDpi, png, thumbnail };
}

interface ExportOptions {
  includePreview?: boolean;
  pdfLogo?: Buffer;
  product: Product;
  project: Project;
  pricing: Pricing;
  uploadsDir: string;
  registerCustomFont?: (id:TypographyFontId)=>void;
  price?: PriceResponse;
  order?: { id: number; comment: string; date: string };
}

async function prepare(opts: ExportOptions, pdfOnly: boolean) {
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
      includePreview:main && opts.includePreview},pdfOnly,files,main);
    sizes.push(data);
    warnings.push(...data.warnings);
  }
  const source=sizes[reference];
  const unique=[...new Set(warnings)];
  await card.render({...source,warnings:unique},sizes);
  return {prints:[...files.values()],pdf:await card.save(),preview:source.preview,warnings:unique};
}

// В пределах проекта индексы однозначно задают исходные слои. При градации может
// измениться расстояние между ними. Убираем лишь погрешность вычислений в мм.
function printKey(g:PrintGroup, layers:string, scale:number) {
  const mm = (v:number)=>Math.round(v*scale*1e6);
  return JSON.stringify([layers,mm(g.x1-g.x0),mm(g.y1-g.y0),
    g.layers.map(l=>[mm(l.cx-g.x0),mm(l.cy-g.y0),mm(l.width),mm(l.height),l.rotation])]);
}

async function prepareSize(opts: ExportOptions, pdfOnly: boolean,files:Map<string,PrintFile>,first:boolean) {
  const { product, project, pricing, uploadsDir } = opts;
  const scale = sizeScale(product, project.size);
  const priceResp = opts.price ?? calcPrice({ project, product, pricing });
  const warnings: string[] = first ? [...priceResp.warnings] : [];
  const prints: PrintFile[] = [];
  const imgCache = new Map<string, Image>();

  const textures = new Map<string, Canvas>();
  const groups = groupPrints(product, project).prints;
  const resolution = Math.min(1400, Math.floor(4000 / Math.sqrt(new Set(groups.map(g => g.piece.id)).size)));
  for (const g of groups) {
    const piece = g.piece;
    let texture = textures.get(piece.id);
    if (!texture && first) {
      const k = resolution / Math.max(piece.width, piece.height);
      texture = createCanvas(Math.max(1, Math.round(piece.width * k)), Math.max(1, Math.round(piece.height * k)));
      const ctx = texture.getContext('2d');
      ctx.fillStyle = project.color;
      ctx.fillRect(0, 0, texture.width, texture.height);
      textures.set(piece.id, texture);
    }
    // Сортировка нанесений и состав групп могут различаться после градации.
    const layerKey=g.layers.map(l=>project.layers.indexOf(l)).join(',');
    const key=printKey(g,layerKey,scale);
    const shared=files.get(key);
    if (shared && !texture) {
      prints.push({...shared,x:g.x0*scale,y:g.y0*scale,label:g.label});
      continue;
    }
    const pf = await renderPrint(g, layerKey, scale, uploadsDir, imgCache, warnings, texture, pdfOnly, opts.registerCustomFont);
    pf.name=shared?.name ?? String(files.size+1).padStart(2,'0')+'_'+pf.name;
    if (!shared) files.set(key,pf);
    prints.push(pf);
    if (pf.minDpi !== null && pf.minDpi < 150) warnings.push(`Низкое разрешение у принта «${pf.name}»: ${pf.minDpi} dpi (нужно не меньше 150, лучше 300).`);
    else if (pf.minDpi !== null && pf.minDpi < 300) warnings.push(`Разрешение принта «${pf.name}» ${pf.minDpi} dpi: ниже 300, печать может быть мягче.`);
  }

  let views: Buffer[] = [];
  let sideViews = new Map<string,Buffer>();
  if (first && product.glbUrl && /^\/uploads\/[a-f0-9-]{36}\.glb$/i.test(product.glbUrl)) {
    try {
      const file = path.join(uploadsDir, path.basename(product.glbUrl));
      const glb=await fs.promises.readFile(file);
      views = garmentViews(glb, product, project.color, textures);
      if (groups.some(g=>isSleeve(g.piece))) {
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
      preview = await orderPreview(opts.order.id, product, project.color, textures, views);
    } catch {
      console.warn('Не удалось собрать фото заявки №', opts.order.id);
    }
  }
  return { product,project,prints,warnings,priceResp,scale,textures,views,sideViews,order:opts.order,preview };
}

export async function buildPdf(opts: ExportOptions): Promise<Omit<ExportResult, 'zip'>> {
  return prepare(opts, true);
}

export async function buildExport(opts: ExportOptions): Promise<ExportResult> {
  const { prints, pdf, warnings, preview } = await prepare(opts, false);
  const zip = new JSZip();
  for (const p of prints) zip.file(`prints/${p.name}`, p.png);
  zip.file('techcard.pdf', pdf);
  if (warnings.length) zip.file('warnings.txt', warnings.join('\n') + '\n');
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { zip: buf, pdf, prints, warnings, preview };
}
