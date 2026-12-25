import type { Piece } from '../../shared/types';
import { printSafeZone, type PrintSafeZone } from '../../shared/printSafeZone';

export interface SafePreview {
  margin: number;
  zone: PrintSafeZone;
  inner: Path2D;
  ring: Path2D;
  id: number;
}

function addOutlines(path:Path2D,outlines:PrintSafeZone['outer']) {
  for (const outline of outlines) {
    if (!outline.length) continue;
    path.moveTo(...outline[0]);
    for (let i=1;i<outline.length;i++) path.lineTo(...outline[i]);
    path.closePath();
  }
}

// 2D и 3D используют один и тот же офсет. Вычисляем только после появления
// нанесения и повторно лишь при изменении контура или физического отступа.
const cache=new WeakMap<Piece['contour'],SafePreview>();
let serial=0;
export function getSafePreview(piece:Piece,margin:number,forceContour=false):SafePreview|undefined {
  if ((!forceContour && !(margin>0)) || piece.printable===false) return;
  const cached=cache.get(piece.contour);
  if (cached?.margin===margin) return cached;
  const zone=printSafeZone(piece.contour,margin);
  const inner=new Path2D(),ring=new Path2D();
  addOutlines(inner,zone.inner);
  addOutlines(ring,zone.outer);
  addOutlines(ring,zone.inner);
  const result={margin,zone,inner,ring,id:++serial};
  cache.set(piece.contour,result);
  return result;
}
