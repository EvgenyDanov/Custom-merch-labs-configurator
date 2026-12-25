import type { Piece, Placement } from './types';

export function box(piece: Piece, rotation: Placement['rotation']) {
  const sideways = rotation === 90 || rotation === 270;
  return {
    w: sideways ? piece.height : piece.width,
    h: sideways ? piece.width : piece.height,
    // Сдвиг начала локальной системы при повороте вокруг (0, 0).
    dx: rotation === 90 ? piece.height : rotation === 180 ? piece.width : 0,
    dy: rotation === 270 ? piece.width : rotation === 180 ? piece.height : 0,
  };
}

export function defaultRotation(p: Piece, apparel=true): Placement['rotation'] {
  if(!apparel)return 0;
  const narrow = p.height > p.width * 1.5;
  return narrow && (p.side === 'left' || p.side === 'right' || /рукав|sleeve|ворот|кант|neck/i.test(p.name)) ? 90 : 0;
}

/** Общая для админки, конструктора и ТЗ. Порядок деталей в товаре не меняется. */
export function arrange(pieces: Piece[],apparel=true) {
  const items = pieces.map(piece => {
    const saved = piece.layout;
    const rotation = saved?.rotation ?? defaultRotation(piece,apparel);
    return { piece, x: saved?.x ?? 0, y: saved?.y ?? 0, rotation, ...box(piece, rotation) };
  });
  const saved = items.filter(t => t.piece.layout);
  const rest = items.filter(t => !t.piece.layout);
  const max = Math.max(1, ...items.map(t => Math.max(t.w, t.h)));
  const gap = max * 0.17;
  let y = saved.length ? Math.max(...saved.map(t => t.y + t.h)) + gap : 0;
  const center = saved.length ? (Math.min(...saved.map(t => t.x)) + Math.max(...saved.map(t => t.x + t.w))) / 2 : 0;
  // Узкие планки сверху, затем рукава, перед и спинка рядом в нижнем ряду.
  const rank = (t: typeof items[number]) => !apparel?1:t.w > 4 * t.h ? 0 :
    t.piece.side === 'front' || t.piece.side === 'back' ? 2 : 1;
  const order = { right: 0, left: 1, front: 0, back: 1, other: 2 };
  const columns = Math.max(2, Math.ceil(Math.sqrt(rest.length * 0.75)));
  const cell = Math.max(0, ...rest.map(t => t.w)) + max * 0.09;
  for (const group of [0, 1, 2]) {
    const list = rest.filter(t => rank(t) === group);
    if(apparel)list.sort((a,b) => order[a.piece.side] - order[b.piece.side]);
    for (let i = 0; i < list.length; i += columns) {
      const row = list.slice(i, i + columns);
      row.forEach((t, j) => {
        t.x = center + (j - (row.length - 1) / 2) * cell - t.w / 2;
        t.y = y;
      });
      y += Math.max(...row.map(t => t.h)) + gap;
    }
  }
  const left = items.length ? Math.min(...items.map(t => t.x)) : 0;
  const top = items.length ? Math.min(...items.map(t => t.y)) : 0;
  const width = Math.max(1, ...items.map(t => t.x + t.w - left));
  const height = Math.max(1, ...items.map(t => t.y + t.h - top));
  return { items, left, top, width, height };
}
