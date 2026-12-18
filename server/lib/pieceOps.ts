import type { Piece } from '../../shared/types';
import { uuid } from './sanitize';

/** Равномерное масштабирование детали (контур, габарит, зоны, контрольные линии). */
export function scalePiece(p: Piece, f: number): Piece {
  return {
    ...p,
    contour: p.contour.map(([x, y]) => [x * f, y * f] as [number, number]),
    width: p.width * f,
    height: p.height * f,
    centerlineX: p.centerlineX === undefined ? undefined : p.centerlineX * f,
    necklineY: p.necklineY === undefined ? undefined : p.necklineY * f,
  };
}

/** Зеркальное отражение по горизонтали: левый рукав → правый. */
export function mirrorPiece(p: Piece): Piece {
  const W = p.width;
  return {
    ...p,
    side: p.side === 'left' ? 'right' : p.side === 'right' ? 'left' : p.side,
    // порядок точек разворачиваем, чтобы направление обхода сохранилось
    contour: p.contour.map(([x, y]) => [W - x, y] as [number, number]).reverse(),
    centerlineX: p.centerlineX === undefined ? undefined : W - p.centerlineX,
  };
}

/** Копия детали: новый id, ключ и зоны; при mirror — зеркально. */
export function duplicatePiece(src: Piece, all: Piece[], mirror: boolean): Piece {
  const base = mirror ? mirrorPiece(src) : { ...src, contour: src.contour.map((pt) => [...pt] as [number, number]) };
  const taken = new Set(all.map((x) => x.name));
  const stem = src.name.replace(/\s*\((копия|зеркально)( \d+)?\)$/, '');
  let name = mirror ? `${stem} (зеркально)` : `${stem} (копия)`;
  for (let n = 2; taken.has(name); n++) name = `${stem} (${mirror ? 'зеркально' : 'копия'} ${n})`;
  const side = base.side;
  const n = all.filter((x) => x.side === side).length + 1;
  return { ...base, layout: undefined, id: uuid(), name, glbKey: `${side}-${n}` };
}
