import type { Layer } from './types';

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Относительная яркость по sRGB, 0..1. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isDarkColor(hex: string): boolean {
  return luminance(hex) < 0.18;
}

export function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexToRgb(a), [r2, g2, b2] = hexToRgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

/** Цвета ближе этого расстояния (RGB) считаются одним цветом краски. */
export const SAME_COLOR_DISTANCE = 48;

export function mergeColors(colors: string[]): string[] {
  const out: string[] = [];
  for (const c of colors) if (!out.some((o) => colorDistance(o, c) < SAME_COLOR_DISTANCE)) out.push(c);
  return out;
}

/** Основные цвета принта: краски изображений и надписей, близкие склеены. */
export function printPalette(layers: Layer[]): string[] {
  const all: string[] = [];
  for (const l of layers) {
    if (l.type === 'text') all.push(l.color ?? '#000000');
    else all.push(...(l.palette ?? []));
  }
  return mergeColors(all);
}

export function printColorCount(layers: Layer[]): number {
  return printPalette(layers).length;
}
