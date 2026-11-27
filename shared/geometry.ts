import type { Placement3D, Pt, PrintZone } from './types';

export function polygonArea(points: Pt[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function bbox(points: Pt[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function pointInZone(x: number, y: number, z: Pick<PrintZone, 'x' | 'y' | 'w' | 'h'>): boolean {
  return x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface PlaceCtx {
  /** Габарит детали «перед» (мм): по нему считается радиус торса в 3D. */
  frontW: number;
  frontH: number;
}

/**
 * Начальная расстановка деталей в 3D-превью (см и градусы). Перед и спинка огибают торс
 * (радиус = ширина переда / π), рукава — трубы, висящие по бокам под небольшим углом. Админ может поправить.
 */
export function guessPlacement(side: string, width: number, height: number, index: number, ctx: PlaceCtx): Placement3D {
  const base: Placement3D = { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, bendDeg: 0 };
  const Rt = ctx.frontW / 10 / Math.PI;
  const h = height / 10;
  const tilt = 20;
  const a = (tilt * Math.PI) / 180;
  const sleeve = (dir: -1 | 1): Placement3D => {
    const rs = width / 10 / ((330 * Math.PI) / 180);
    return {
      ...base,
      x: round1(dir * (Rt + rs + (h / 2) * Math.sin(a))),
      y: round1(ctx.frontH / 20 - (h / 2) * Math.cos(a) - 2),
      rotZ: dir === -1 ? -tilt : tilt,
      bendDeg: 330,
    };
  };
  if (side === 'front') return { ...base, bendDeg: 180 };
  if (side === 'back') return { ...base, rotY: 180, bendDeg: 180 };
  if (side === 'left') return sleeve(-1);
  if (side === 'right') return sleeve(1);
  return { ...base, x: Math.round(Rt * 3 + index * 12) };
}

export function guessSide(name: string): 'front' | 'back' | 'left' | 'right' | 'other' {
  const n = name.toLowerCase();
  if (/перед|front/.test(n)) return 'front';
  if (/спин|back/.test(n)) return 'back';
  if (/лев|left/.test(n)) return 'left';
  if (/прав|right/.test(n)) return 'right';
  return 'other';
}
