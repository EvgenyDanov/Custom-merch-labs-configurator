import type { Layer, Piece, PrintZone, Product, Project } from './types';
import { pointInZone } from './geometry';

/** Габарит слоя с учётом поворота, мм на лекале. */
export function layerExtent(l: Pick<Layer, 'cx' | 'cy' | 'width' | 'height' | 'rotation'>) {
  const r = (l.rotation * Math.PI) / 180;
  const hw = (Math.abs(l.width * Math.cos(r)) + Math.abs(l.height * Math.sin(r))) / 2;
  const hh = (Math.abs(l.width * Math.sin(r)) + Math.abs(l.height * Math.cos(r))) / 2;
  return { x0: l.cx - hw, y0: l.cy - hh, x1: l.cx + hw, y1: l.cy + hh };
}

export interface PrintGroup {
  piece: Piece;
  zone: PrintZone;
  layers: Layer[];
  /** Габарит принта на лекале: слои, обрезанные по зоне. Мм. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Часть слоёв выходит за зону и будет обрезана. */
  clipped: boolean;
}

export interface Grouping {
  prints: PrintGroup[];
  /** Слои, центр которых не попал ни в одну зону: в файлы они не попадут. */
  outside: Array<{ layer: Layer; piece: Piece }>;
}

/** Слои одной детали и одной зоны печатаются вместе, одной формой. Используется и ценой, и экспортом. */
export function groupPrints(product: Pick<Product, 'pieces'>, project: Pick<Project, 'layers'>): Grouping {
  const prints: PrintGroup[] = [];
  const outside: Grouping['outside'] = [];
  for (const piece of product.pieces) {
    const byZone = new Map<string, Layer[]>();
    for (const l of project.layers) {
      if (l.pieceId !== piece.id || !l.visible) continue;
      const zone = piece.zones.find((z) => pointInZone(l.cx, l.cy, z));
      if (!zone) {
        outside.push({ layer: l, piece });
        continue;
      }
      byZone.set(zone.id, [...(byZone.get(zone.id) ?? []), l]);
    }
    for (const [zoneId, layers] of byZone) {
      const zone = piece.zones.find((z) => z.id === zoneId)!;
      const ext = layers.map(layerExtent);
      const ax0 = Math.min(...ext.map((e) => e.x0)), ay0 = Math.min(...ext.map((e) => e.y0));
      const ax1 = Math.max(...ext.map((e) => e.x1)), ay1 = Math.max(...ext.map((e) => e.y1));
      const x0 = Math.max(zone.x, ax0), y0 = Math.max(zone.y, ay0);
      const x1 = Math.min(zone.x + zone.w, ax1), y1 = Math.min(zone.y + zone.h, ay1);
      if (!(x1 - x0 > 0.5 && y1 - y0 > 0.5)) continue;
      prints.push({ piece, zone, layers, x0, y0, x1, y1, clipped: ax0 < x0 - 0.5 || ay0 < y0 - 0.5 || ax1 > x1 + 0.5 || ay1 > y1 + 0.5 });
    }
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
