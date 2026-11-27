import svgpath from 'svgpath';
import type { Pt } from '../../shared/types';
import { bbox, polygonArea } from '../../shared/geometry';

/**
 * Разбор векторных лекал (SVG) в контуры деталей в миллиметрах.
 * Без DOM и без внешних загрузок: только разбор тегов и путей.
 * Поддержано: path, rect, circle, ellipse, polygon, polyline; transform на элементе и на группах.
 * Не поддержано (с предупреждением): use, image, text, clip-path, mask.
 */

export interface ParsedPiece {
  name: string;
  contour: Pt[];
  width: number;
  height: number;
}

export interface ParseResult {
  mmPerUnit: number;
  pieces: ParsedPiece[];
  warnings: string[];
}

export interface ParseOptions {
  /** Принудительный масштаб: мм в одной единице SVG. */
  mmPerUnit?: number;
  /** Деталь меньше этой площади (мм²) считается пометкой и отбрасывается. */
  minAreaMm2?: number;
}

type Matrix = [number, number, number, number, number, number];
const IDENT: Matrix = [1, 0, 0, 1, 0, 0];

const UNIT_MM: Record<string, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
  pt: 25.4 / 72,
  pc: 25.4 / 6,
  px: 25.4 / 96,
  '': 25.4 / 96,
};

const MAX_ELEMENTS = 20000;
const MAX_POINTS_PER_PIECE = 5000;
const SKIP_CONTAINERS = new Set(['defs', 'clippath', 'mask', 'symbol', 'pattern', 'marker', 'metadata', 'style', 'script', 'title', 'desc']);

function mul(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function parseTransform(str: string | undefined): Matrix {
  if (!str) return IDENT;
  let m: Matrix = IDENT;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let r: RegExpExecArray | null;
  while ((r = re.exec(str))) {
    const a = r[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (a.some((v) => !Number.isFinite(v))) continue;
    let t: Matrix = IDENT;
    switch (r[1]) {
      case 'matrix':
        if (a.length === 6) t = a as Matrix;
        break;
      case 'translate':
        t = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0];
        break;
      case 'scale':
        t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const rad = ((a[0] ?? 0) * Math.PI) / 180;
        const c = Math.cos(rad), s = Math.sin(rad);
        const rot: Matrix = [c, s, -s, c, 0, 0];
        if (a.length >= 3) {
          const to: Matrix = [1, 0, 0, 1, a[1], a[2]];
          const back: Matrix = [1, 0, 0, 1, -a[1], -a[2]];
          t = mul(mul(to, rot), back);
        } else t = rot;
        break;
      }
      case 'skewX':
        t = [1, 0, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        t = [1, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    m = mul(m, t);
  }
  return m;
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let r: RegExpExecArray | null;
  while ((r = re.exec(s))) out[r[1]] = r[2] ?? r[3] ?? '';
  return out;
}

function parseLength(v: string | undefined): { value: number; unit: string } | null {
  if (!v) return null;
  const r = /^\s*(-?[\d.]+(?:e[-+]?\d+)?)\s*([a-z%]*)\s*$/i.exec(v);
  if (!r) return null;
  const unit = r[2].toLowerCase();
  if (unit === '%' || !(unit in UNIT_MM)) return null;
  return { value: Number(r[1]), unit };
}

/** Illustrator экранирует символы как _x5F_ (код в hex). */
function decodeName(raw: string): string {
  return raw
    .replace(/_x([0-9A-Fa-f]{2,4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/_+$/g, '')
    .trim();
}

function shapeToPath(tag: string, a: Record<string, string>): string | null {
  const n = (k: string) => Number(a[k] ?? 0);
  switch (tag) {
    case 'path':
      return a.d ?? null;
    case 'rect': {
      const x = n('x'), y = n('y'), w = n('width'), h = n('height');
      if (!(w > 0 && h > 0)) return null;
      return `M${x} ${y}h${w}v${h}h${-w}z`;
    }
    case 'circle': {
      const cx = n('cx'), cy = n('cy'), r = n('r');
      if (!(r > 0)) return null;
      return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
    }
    case 'ellipse': {
      const cx = n('cx'), cy = n('cy'), rx = n('rx'), ry = n('ry');
      if (!(rx > 0 && ry > 0)) return null;
      return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`;
    }
    case 'polygon':
    case 'polyline': {
      const nums = (a.points ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
      if (nums.length < 6 || nums.some((v) => !Number.isFinite(v))) return null;
      let d = `M${nums[0]} ${nums[1]}`;
      for (let i = 2; i + 1 < nums.length; i += 2) d += `L${nums[i]} ${nums[i + 1]}`;
      return tag === 'polygon' ? d + 'z' : d;
    }
  }
  return null;
}

interface SubPath {
  pts: Pt[];
  closed: boolean;
}

function flattenPath(d: string, m: Matrix): SubPath[] {
  const subs: SubPath[] = [];
  let cur: SubPath | null = null;
  let start: Pt = [0, 0];
  const push = () => {
    if (cur && cur.pts.length > 1) subs.push(cur);
    cur = null;
  };
  const ensure = (x: number, y: number) => {
    if (!cur) cur = { pts: [[x, y]], closed: false };
    return cur;
  };

  svgpath(d)
    .abs()
    .unshort()
    .unarc()
    .matrix(m)
    .iterate((seg: any[], _i: number, x: number, y: number) => {
      switch (seg[0]) {
        case 'M':
          push();
          start = [seg[1], seg[2]];
          cur = { pts: [start], closed: false };
          break;
        case 'L':
          ensure(x, y).pts.push([seg[1], seg[2]]);
          break;
        case 'H':
          ensure(x, y).pts.push([seg[1], y]);
          break;
        case 'V':
          ensure(x, y).pts.push([x, seg[1]]);
          break;
        case 'C': {
          const c = ensure(x, y);
          for (let i = 1; i <= 16; i++) {
            const t = i / 16, u = 1 - t;
            c.pts.push([
              u * u * u * x + 3 * u * u * t * seg[1] + 3 * u * t * t * seg[3] + t * t * t * seg[5],
              u * u * u * y + 3 * u * u * t * seg[2] + 3 * u * t * t * seg[4] + t * t * t * seg[6],
            ]);
          }
          break;
        }
        case 'Q': {
          const c = ensure(x, y);
          for (let i = 1; i <= 12; i++) {
            const t = i / 12, u = 1 - t;
            c.pts.push([u * u * x + 2 * u * t * seg[1] + t * t * seg[3], u * u * y + 2 * u * t * seg[2] + t * t * seg[4]]);
          }
          break;
        }
        case 'Z':
          if (cur) {
            (cur as SubPath).closed = true;
            push();
          }
          break;
      }
    });
  push();
  return subs;
}

/** Упрощение Дугласа-Пекера, допуск в мм. */
function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = 0, idx = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

export function parsePatternSvg(svg: string, opts: ParseOptions = {}): ParseResult {
  const warnings: string[] = [];
  const minArea = opts.minAreaMm2 ?? 400;
  const text = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

  // Масштаб из корневого <svg>.
  const rootTag = /<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>/i.exec(text);
  if (!rootTag) throw new Error('Файл не похож на SVG: нет корневого элемента <svg>.');
  const root = parseAttrs(rootTag[1]);
  const vb = (root.viewBox ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
  const w = parseLength(root.width);
  let mmPerUnit: number;
  let how: string;
  if (opts.mmPerUnit && opts.mmPerUnit > 0) {
    mmPerUnit = opts.mmPerUnit;
    how = 'задан вручную';
  } else if (vb.length === 4 && vb[2] > 0 && w) {
    mmPerUnit = (w.value * UNIT_MM[w.unit]) / vb[2];
    how = `по width (${root.width}) и viewBox`;
  } else if (w) {
    mmPerUnit = UNIT_MM[w.unit];
    how = `по единицам width (${w.unit || 'px'})`;
  } else {
    mmPerUnit = UNIT_MM.px;
    how = 'единицы не указаны, принято 96 dpi';
  }
  if (/adobe illustrator/i.test(text) && !opts.mmPerUnit) {
    warnings.push('Файл из Illustrator: единицы «px» там часто равны 1 пт (72 dpi), а не 96 dpi. Сверьте размер детали с реальным и при необходимости задайте масштаб вручную.');
  }

  const pieces: ParsedPiece[] = [];
  const tagRe = /<(\/?)([a-zA-Z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const stack: Array<{ tag: string; m: Matrix; name?: string; skip: boolean }> = [];
  let elements = 0;
  let tooSmall = 0;
  let unsupported = new Set<string>();
  let openShapes = 0;
  let tooManyPoints = 0;

  let r: RegExpExecArray | null;
  while ((r = tagRe.exec(text))) {
    const closing = r[1] === '/';
    const tag = r[2].toLowerCase().replace(/^svg:/, '');
    const selfClose = r[4] === '/';

    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (++elements > MAX_ELEMENTS) throw new Error(`Слишком много элементов в SVG (больше ${MAX_ELEMENTS}). Упростите файл.`);

    const attrs = parseAttrs(r[3]);
    const parent = stack[stack.length - 1];
    const parentM = parent?.m ?? IDENT;
    const parentSkip = stack.some((s) => s.skip);
    const hidden = attrs.display === 'none' || /display\s*:\s*none/.test(attrs.style ?? '');
    const m = mul(parentM, parseTransform(attrs.transform));
    const label = attrs['inkscape:label'] || attrs['data-name'] || attrs.id;
    const groupName = tag === 'g' && label ? decodeName(label) : parent?.name;

    if (!selfClose) {
      stack.push({ tag, m: tag === 'svg' ? IDENT : m, name: groupName, skip: parentSkip || hidden || SKIP_CONTAINERS.has(tag) });
    }
    if (parentSkip || hidden || SKIP_CONTAINERS.has(tag)) continue;

    if (['use', 'image', 'text', 'foreignobject'].includes(tag)) {
      unsupported.add(tag);
      continue;
    }
    if (attrs['clip-path'] || attrs.mask) unsupported.add('clip-path/mask');

    const d = shapeToPath(tag, attrs);
    if (!d) continue;

    let subs: SubPath[];
    try {
      subs = flattenPath(d, m);
    } catch {
      warnings.push(`Не удалось разобрать контур «${label ?? tag}», он пропущен.`);
      continue;
    }

    for (const sp of subs) {
      let pts: Pt[] = sp.pts.map(([x, y]) => [x * mmPerUnit, y * mmPerUnit] as Pt);
      const first = pts[0], last = pts[pts.length - 1];
      const nearlyClosed = Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.5;
      if (!sp.closed && !nearlyClosed) {
        openShapes++;
        continue;
      }
      if (nearlyClosed) pts = pts.slice(0, -1);
      pts = simplify(pts, 0.05);
      if (pts.length < 3) continue;
      const area = polygonArea(pts);
      if (area < minArea) {
        tooSmall++;
        continue;
      }
      if (pts.length > MAX_POINTS_PER_PIECE) tooManyPoints++;
      const b = bbox(pts);
      const norm = pts.map(([x, y]) => [Math.round((x - b.minX) * 100) / 100, Math.round((y - b.minY) * 100) / 100] as Pt);
      pieces.push({
        name: (label ? decodeName(label) : groupName) || `Деталь ${pieces.length + 1}`,
        contour: norm,
        width: Math.round((b.maxX - b.minX) * 10) / 10,
        height: Math.round((b.maxY - b.minY) * 10) / 10,
      });
    }
  }

  // Одинаковые имена делаем уникальными.
  const seen = new Map<string, number>();
  for (const p of pieces) {
    const k = p.name;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n > 1) p.name = `${k} ${n}`;
  }

  warnings.unshift(`Масштаб: 1 единица SVG = ${Math.round(mmPerUnit * 10000) / 10000} мм (${how}).`);
  if (tooSmall) warnings.push(`Пропущено мелких замкнутых контуров (меньше ${minArea} мм², вероятно метки): ${tooSmall}.`);
  if (openShapes) warnings.push(`Пропущено незамкнутых контуров: ${openShapes}. Замкните линии кроя в редакторе.`);
  if (tooManyPoints) warnings.push(`Деталей со слишком большим числом узлов: ${tooManyPoints}. Упростите контур в редакторе.`);
  if (unsupported.size) warnings.push(`Не поддерживаются и пропущены элементы: ${[...unsupported].join(', ')}. Преобразуйте их в контуры.`);
  if (!pieces.length) warnings.push('Не найдено ни одной замкнутой детали. Проверьте, что линии кроя замкнуты и не являются обводкой.');
  return { mmPerUnit, pieces, warnings };
}
