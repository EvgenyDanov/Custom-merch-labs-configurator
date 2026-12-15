import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { createCanvas, GlobalFonts, loadImage, type Image } from '@napi-rs/canvas';
import type { PriceResponse, Pricing, Product, Project } from '../../shared/types';
import { calcPrice } from '../../shared/pricing';
import { effectiveDpi, groupPrints, sizeScale, type PrintGroup } from '../../shared/prints';
import { printMetrics } from '../../shared/measure';
import { printPalette } from '../../shared/colors';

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
  name: string;
  pieceName: string;
  zoneLabel: string;
  /** Положение и размер принта на изделии выбранного размера, мм. */
  x: number;
  y: number;
  w: number;
  h: number;
  palette: string[];
  minDpi: number | null;
  png: Buffer;
}

export interface ExportResult {
  zip: Buffer;
  prints: PrintFile[];
  warnings: string[];
}

async function renderPrint(g: PrintGroup, scale: number, uploadsDir: string, imgCache: Map<string, Image>, warnings: string[]): Promise<PrintFile> {
  const w = (g.x1 - g.x0) * scale, h = (g.y1 - g.y0) * scale;
  const wPx = Math.round(w * PX_PER_MM), hPx = Math.round(h * PX_PER_MM);
  if (wPx > MAX_SIDE_PX || hPx > MAX_SIDE_PX) {
    throw new Error(`Принт на детали «${g.piece.name}» слишком большой для экспорта (${Math.round(w)}×${Math.round(h)} мм).`);
  }
  ensureFont();
  const canvas = createCanvas(wPx, hPx);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Дальше рисуем в миллиметрах лекала; scale переводит их в размер выбранного изделия.
  const k = PX_PER_MM * scale;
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

  const png = withDpi(canvas.toBuffer('image/png'), DPI);
  const name = `${g.piece.side}_${slug(g.piece.name)}_${Math.round(w)}x${Math.round(h)}mm.png`;
  return { name, pieceName: g.piece.name, zoneLabel: g.zone.label, x: g.x0 * scale, y: g.y0 * scale, w, h, palette: printPalette(g.layers), minDpi, png };
}

async function buildTechCard(product: Product, project: Project, prints: PrintFile[], warnings: string[], priceResp: PriceResponse, scale: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fs.readFileSync(FONT_PATH), { subset: true });
  const charset = new Set(font.getCharacterSet());
  const safe = (s: string) => [...s].map((c) => (charset.has(c.codePointAt(0)!) ? c : '?')).join('');
  const W = 595.28, H = 841.89, M = 40;
  const ink = rgb(0.1, 0.1, 0.12), accent = rgb(0.85, 0.2, 0.15), grey = rgb(0.5, 0.5, 0.55);
  type Page = ReturnType<PDFDocument['addPage']>;
  const text = (page: Page, s: string, x: number, y: number, size = 10, color = ink) => page.drawText(safe(s), { x, y, size, font, color });

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const room = (need: number) => {
    if (y < M + need) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };
  text(page, 'Техкарта печати', M, y, 20);
  y -= 26;
  text(page, product.name, M, y, 14);
  y -= 22;
  const colorName = product.colors.find((c) => c.hex.toLowerCase() === project.color.toLowerCase())?.name ?? project.color;
  const price = priceResp.price;
  const rows: Array<[string, string]> = [
    ['Изделие', product.name],
    ['Цвет изделия', `${colorName} (${project.color})`],
    ['Размер', project.size],
    ['Тираж', `${project.quantity} шт.`],
    ['Техника печати', project.technique],
    ['Ткань', product.fabric],
    ['Цена', price ? `${price.total} руб. (${price.perItem} руб./шт.)` : 'не рассчитана: ' + priceResp.problems.join(' ')],
    ['Дата', new Date().toISOString().slice(0, 10)],
  ];
  for (const [kk, v] of rows) {
    room(30);
    text(page, kk, M, y, 10, grey);
    text(page, v.length > 80 ? v.slice(0, 80) + '…' : v, M + 150, y, 10);
    y -= 16;
  }
  y -= 10;
  text(page, 'Принты', M, y, 12);
  y -= 18;
  for (const p of prints) {
    room(70);
    text(page, p.name, M, y, 9);
    y -= 12;
    text(page, `${p.pieceName}: ${Math.round(p.w)} × ${Math.round(p.h)} мм, от левого края детали ${Math.round(p.x)} мм, от верха ${Math.round(p.y)} мм${p.minDpi ? `, ${p.minDpi} dpi` : ''}`, M + 10, y, 9, grey);
    y -= 12;
    text(page, `Цвета (${p.palette.length}): ${p.palette.join(' ')}`, M + 10, y, 9, grey);
    y -= 16;
  }
  if (price) {
    y -= 4;
    room(60);
    text(page, 'Состав цены', M, y, 12);
    y -= 18;
    for (const l of price.lines) {
      room(30);
      text(page, `${l.label}: ${Math.round(l.areaMm2 / 100)} см², ${l.colors || 'полноцвет'}${l.colors ? ' цв.' : ''}, ${l.perItemRub} руб./шт.${l.setupRub ? `, формы ${l.setupRub} руб.` : ''}`, M, y, 9);
      y -= 13;
    }
    for (const n of price.notes) {
      room(30);
      text(page, n, M, y, 9, grey);
      y -= 13;
    }
  }
  if (warnings.length) {
    y -= 8;
    room(60);
    text(page, 'Предупреждения', M, y, 12, accent);
    y -= 16;
    for (const w of warnings) {
      room(30);
      text(page, '• ' + (w.length > 110 ? w.slice(0, 110) + '…' : w), M, y, 9, accent);
      y -= 13;
    }
  }

  // По странице на деталь с принтами: контур в масштабе, зоны, габариты принтов.
  for (const piece of product.pieces) {
    const list = prints.filter((p) => p.pieceName === piece.name);
    if (!list.length) continue;
    const pg = pdf.addPage([W, H]);
    text(pg, `Деталь: ${piece.name}`, M, H - M, 14);
    text(pg, `Габарит детали ${Math.round(piece.width * scale)} × ${Math.round(piece.height * scale)} мм`, M, H - M - 18, 9, grey);
    const availW = W - 2 * M, availH = H - 2 * M - 80;
    const kk = Math.min(availW / piece.width, availH / piece.height);
    const ox = M + (availW - piece.width * kk) / 2;
    const oyTop = H - M - 50;
    const d = 'M' + piece.contour.map(([px, py]) => `${(px * kk).toFixed(2)} ${(py * kk).toFixed(2)}`).join('L') + 'Z';
    pg.moveTo(ox, oyTop);
    pg.drawSvgPath(d, { borderColor: ink, borderWidth: 1 });
    if (piece.centerlineX !== undefined) {
      const x = ox + piece.centerlineX * kk;
      pg.drawLine({ start: { x, y: oyTop }, end: { x, y: oyTop - piece.height * kk }, color: rgb(0.12, 0.42, 0.72), thickness: 0.7, dashArray: [3, 3] });
      text(pg, 'Центр', x + 3, oyTop - 12, 7, rgb(0.12, 0.42, 0.72));
    }
    if (piece.necklineY !== undefined) {
      const y = oyTop - piece.necklineY * kk;
      pg.drawLine({ start: { x: ox, y }, end: { x: ox + piece.width * kk, y }, color: rgb(0.12, 0.42, 0.72), thickness: 0.7, dashArray: [3, 3] });
      text(pg, 'Линия горловины', ox + 3, y + 3, 7, rgb(0.12, 0.42, 0.72));
    }
    for (const z of piece.zones) {
      pg.drawRectangle({ x: ox + z.x * kk, y: oyTop - (z.y + z.h) * kk, width: z.w * kk, height: z.h * kk, borderColor: grey, borderWidth: 0.6, borderDashArray: [3, 3] });
    }
    for (const p of list) {
      const px = (p.x / scale) * kk, pw = (p.w / scale) * kk, ph = (p.h / scale) * kk, py = (p.y / scale) * kk;
      pg.drawRectangle({ x: ox + px, y: oyTop - py - ph, width: pw, height: ph, borderColor: accent, borderWidth: 1.2, color: accent, opacity: 0.08 });
      text(pg, `${Math.round(p.w)} × ${Math.round(p.h)} мм`, ox + px + 3, oyTop - py - ph + 3, 8, accent);
      // Те же расчёты, что на холсте и в левой панели клиента (shared/measure.ts).
      const notes: string[] = [];
      const m = printMetrics(piece, { cx: (p.x + p.w / 2) / scale, cy: (p.y + p.h / 2) / scale, width: p.w / scale, height: p.h / scale, rotation: 0 });
      const mm = (v: number) => `${Math.round(Math.abs(v) * scale)} мм`;
      if (m.neckline) notes.push(`От горловины: ${mm(m.neckline.distance)}${m.neckline.distance < -0.05 ? ' (выше линии)' : ''}`);
      if (m.center) notes.push(m.center.straddles ? `От центра: слева ${mm(m.center.toLeft)}, справа ${mm(m.center.toRight)}` : `От центра: ${mm(m.center.nearest)}`);
      if (notes.length) text(pg, notes.join('  |  '), ox + px + 3, oyTop - py - ph - 10, 7, accent);
    }
  }
  return pdf.save();
}

export async function buildExport(opts: { product: Product; project: Project; pricing: Pricing; uploadsDir: string }): Promise<ExportResult> {
  const { product, project, pricing, uploadsDir } = opts;
  const scale = sizeScale(product, project.size);
  const priceResp = calcPrice({ project, product, pricing });
  const warnings: string[] = [...priceResp.warnings];
  const prints: PrintFile[] = [];
  const imgCache = new Map<string, Image>();

  for (const g of groupPrints(product, project).prints) {
    const pf = await renderPrint(g, scale, uploadsDir, imgCache, warnings);
    prints.push(pf);
    if (pf.minDpi !== null && pf.minDpi < 150) warnings.push(`Низкое разрешение у принта «${pf.name}»: ${pf.minDpi} dpi (нужно не меньше 150, лучше 300).`);
    else if (pf.minDpi !== null && pf.minDpi < 300) warnings.push(`Разрешение принта «${pf.name}» ${pf.minDpi} dpi: ниже 300, печать может быть мягче.`);
  }

  // Одинаковые имена файлов (две зоны с одним размером) различаем суффиксом.
  const used = new Map<string, number>();
  for (const p of prints) {
    const n = (used.get(p.name) ?? 0) + 1;
    used.set(p.name, n);
    if (n > 1) p.name = p.name.replace(/\.png$/, `_${n}.png`);
  }

  const zip = new JSZip();
  for (const p of prints) zip.file(`prints/${p.name}`, p.png);
  zip.file('techcard.pdf', await buildTechCard(product, project, prints, warnings, priceResp, scale));
  if (warnings.length) zip.file('warnings.txt', warnings.join('\n') + '\n');
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { zip: buf, prints, warnings };
}
