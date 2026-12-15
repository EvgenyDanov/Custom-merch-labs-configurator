import type { Layer, Piece } from './types';
import { layerExtent } from './prints';

/** Всё, что показываем клиенту про выбранный принт. Единицы — мм лекала (до умножения на коэффициент размера). */
export interface PrintMetrics {
  /** Габарит слоя с учётом поворота. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  /** Отступы габарита от краёв габаритного прямоугольника детали (могут быть отрицательными, если принт выступает). */
  gaps: { left: number; top: number; right: number; bottom: number };
  /** Контрольная линия горловины. distance > 0 — принт ниже линии, < 0 — верх принта выше линии. */
  neckline?: { y: number; distance: number };
  /** Центральная линия. */
  center?: {
    x: number;
    /** Смещение центра принта от линии (+ вправо, − влево). */
    offset: number;
    /** Линия проходит через принт. */
    straddles: boolean;
    /** Расстояние от линии до левого/правого края габарита (+ если край по ту же сторону, что и положено). */
    toLeft: number;
    toRight: number;
    /** До ближайшего края, когда принт целиком по одну сторону от линии. */
    nearest: number;
    side: 'left' | 'right' | 'both';
  };
  /** Зона печати, в которой лежит центр принта. */
  zone?: { id: string; label: string };
  /** Насколько габарит выходит за зону печати (мм), 0 — не выходит. null — центр вне зон. */
  overflow: number | null;
}

export function printMetrics(piece: Piece, l: Pick<Layer, 'cx' | 'cy' | 'width' | 'height' | 'rotation'>): PrintMetrics {
  const e = layerExtent(l);
  const left = e.x0, right = e.x1, top = e.y0, bottom = e.y1;
  const m: PrintMetrics = {
    left, right, top, bottom,
    width: right - left,
    height: bottom - top,
    gaps: { left, top, right: piece.width - right, bottom: piece.height - bottom },
    overflow: null,
  };
  if (piece.necklineY !== undefined) m.neckline = { y: piece.necklineY, distance: top - piece.necklineY };
  if (piece.centerlineX !== undefined) {
    const x = piece.centerlineX;
    const straddles = left < x && right > x;
    m.center = {
      x,
      offset: l.cx - x,
      straddles,
      toLeft: x - left,
      toRight: right - x,
      nearest: straddles ? 0 : left >= x ? left - x : x - right,
      side: straddles ? 'both' : left >= x ? 'right' : 'left',
    };
  }
  const zone = piece.zones.find((z) => l.cx >= z.x && l.cx <= z.x + z.w && l.cy >= z.y && l.cy <= z.y + z.h);
  if (zone) {
    m.zone = { id: zone.id, label: zone.label };
    m.overflow = Math.max(0, zone.x - left, zone.y - top, right - (zone.x + zone.w), bottom - (zone.y + zone.h));
    if (m.overflow < 0.05) m.overflow = 0;
  }
  return m;
}
