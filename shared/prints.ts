import type { Layer, Piece, Product, Project } from './types';
import { pointInPolygon } from './geometry';

/** Габарит слоя с учётом поворота, мм на лекале. */
export function layerExtent(l: Pick<Layer, 'cx' | 'cy' | 'width' | 'height' | 'rotation'>) {
  const r = (l.rotation * Math.PI) / 180;
  const hw = (Math.abs(l.width * Math.cos(r)) + Math.abs(l.height * Math.sin(r))) / 2;
  const hh = (Math.abs(l.width * Math.sin(r)) + Math.abs(l.height * Math.cos(r))) / 2;
  return { x0: l.cx - hw, y0: l.cy - hh, x1: l.cx + hw, y1: l.cy + hh };
}

/** Слои ближе этого расстояния (мм на лекале) печатаются одной формой. */
export const CLUSTER_GAP_MM = 25;

export const isPrintable = (p: Pick<Piece, 'printable'>) => p.printable !== false;

/** Центр слоя должен находиться в габарите детали, как и при расчёте печатных форм. */
export const isPrintPlaced = (p: Pick<Piece,'width'|'height'>, l: Pick<Layer,'cx'|'cy'>) =>
  !(l.cx < 0 || l.cx > p.width || l.cy < 0 || l.cy > p.height);

/** Доля площади слоя (по сетке точек), которая лежит вне контура детали. */
export function outsideContourRatio(piece: Pick<Piece, 'contour'>, l: Pick<Layer, 'cx' | 'cy' | 'width' | 'height' | 'rotation'>): number {
  const r = (l.rotation * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const N = 7;
  let out = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const dx = ((i + 0.5) / N - 0.5) * l.width, dy = ((j + 0.5) / N - 0.5) * l.height;
    if (!pointInPolygon(l.cx + dx * c - dy * s, l.cy + dx * s + dy * c, piece.contour)) out++;
  }
  return out / (N * N);
}

export interface PrintGroup {
  piece: Piece;
  /** Подпись для цены и файлов: «Перед» или «Перед, принт 2». */
  label: string;
  layers: Layer[];
  /** Габарит принта на лекале, мм. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Доля принта вне контура детали (0..1): предупреждение, не запрет. */
  outsideRatio: number;
}

export interface Grouping {
  prints: PrintGroup[];
  /** Слои, которые не печатаются: деталь без печати или центр слоя вне детали. */
  outside: Array<{ layer: Layer; piece: Piece; reason: 'not-printable' | 'off-piece' }>;
}

/**
 * Печатные формы. Зон печати нет: слои одной детали, лежащие рядом (или перекрывающиеся), образуют одну форму,
 * удалённые друг от друга (нагрудный логотип и большой принт ниже) — разные. Используется и ценой, и экспортом.
 */
export function groupPrints(product: Pick<Product, 'pieces'>, project: Pick<Project, 'layers'>): Grouping {
  const prints: PrintGroup[] = [];
  const outside: Grouping['outside'] = [];
  for (const piece of product.pieces) {
    const mine = project.layers.filter((l) => l.pieceId === piece.id && l.visible);
    if (!mine.length) continue;
    if (!isPrintable(piece)) {
      for (const l of mine) outside.push({ layer: l, piece, reason: 'not-printable' });
      continue;
    }
    const placed: Layer[] = [];
    for (const l of mine) {
      if (!isPrintPlaced(piece,l)) outside.push({ layer: l, piece, reason: 'off-piece' });
      else placed.push(l);
    }
    // объединяем слои, чьи габариты (с зазором) пересекаются
    const ext = placed.map(layerExtent);
    const parent = placed.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const g = CLUSTER_GAP_MM / 2;
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const a = ext[i], b = ext[j];
      if (a.x0 - g < b.x1 + g && b.x0 - g < a.x1 + g && a.y0 - g < b.y1 + g && b.y0 - g < a.y1 + g) parent[find(i)] = find(j);
    }
    const clusters = new Map<number, number[]>();
    placed.forEach((_, i) => clusters.set(find(i), [...(clusters.get(find(i)) ?? []), i]));
    const built = [...clusters.values()].map((idx) => {
      const layers = idx.map((i) => placed[i]);
      const e = idx.map((i) => ext[i]);
      const sampled = layers.map((l) => outsideContourRatio(piece, l));
      return {
        layers,
        x0: Math.min(...e.map((x) => x.x0)), y0: Math.min(...e.map((x) => x.y0)),
        x1: Math.max(...e.map((x) => x.x1)), y1: Math.max(...e.map((x) => x.y1)),
        outsideRatio: sampled.reduce((a, b) => a + b, 0) / sampled.length,
      };
    }).filter((c) => c.x1 - c.x0 > 0.5 && c.y1 - c.y0 > 0.5);
    built.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    built.forEach((c, i) => prints.push({ piece, label: built.length > 1 ? `${piece.name}, принт ${i + 1}` : piece.name, ...c }));
  }
  return { prints, outside };
}

/** Эффективное разрешение растрового слоя при заданном размере печати. */
export function effectiveDpi(srcPx: number, sizeMm: number): number {
  if (sizeMm <= 0) return 0;
  return Math.round(srcPx / (sizeMm / 25.4));
}

export function sizeScale(product: Pick<Product, 'sizes'>, size: string): number {
  return product.sizes.find((s) => s.name === size)?.scale ?? 1;
}
