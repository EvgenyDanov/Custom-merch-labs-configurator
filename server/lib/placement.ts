import type { Piece } from '../../shared/types';
import { isSleeve, sleeveAxis } from '../../shared/sizing';
import { box } from '../../shared/layout';
import type { PrintFile } from './export';

// Прямой край напротив оката. Не используем поворот в раскладке для определения низа.
function sleeveHem(piece: Piece, lengthCm?: number) {
  const axis = sleeveAxis(piece,lengthCm)==='x' ? 0 : 1;
  const length = axis === 0 ? piece.width : piece.height;
  const span = axis === 0 ? piece.height : piece.width;
  const ends = [0,length].map(edge=>{
    let total=0, min=Infinity, max=-Infinity;
    piece.contour.forEach((p,i)=>{
      const q=piece.contour[(i+1)%piece.contour.length];
      if (Math.max(Math.abs(p[axis]-edge),Math.abs(q[axis]-edge))>length*.025) return;
      const a=p[1-axis], b=q[1-axis];
      total+=Math.abs(b-a);
      min=Math.min(min,a,b);
      max=Math.max(max,a,b);
    });
    return {total,mid:(min+max)/2};
  });
  const positive=ends[1].total>ends[0].total;
  const best=ends[Number(positive)];
  const confident=best.total>span*.3 && Math.abs(ends[1].total-ends[0].total)>span*.12;
  const rotation=axis===0 ? (positive ? 90 : 270) : (positive ? 0 : 180);
  return {rotation,confident,mid:confident ? best.mid : span/2} as const;
}

/** Координаты в мм при взгляде на деталь снаружи, низ рукава направлен вниз. */
export function placement(piece:Piece, file:Pick<PrintFile,'x'|'y'|'w'|'h'>, scale:number, lengthCm?:number) {
  const hem=isSleeve(piece) ? sleeveHem(piece,lengthCm) : null;
  const rotation=hem?.rotation ?? 0;
  const bounds=box(piece,rotation);
  const width=bounds.w*scale, height=bounds.h*scale;
  const {x,y,w,h}=file;
  const [left,top,pw,ph]=rotation===90 ? [width-y-h,x,h,w] :
    rotation===270 ? [y,height-x-w,h,w] :
    rotation===180 ? [width-x-w,height-y-h,w,h] : [x,y,w,h];
  const axis=hem ? (rotation===90 || rotation===180 ? width-hem.mid*scale : hem.mid*scale)
    : (piece.centerlineX ?? piece.width/2)*scale;
  const baseline=hem ? height : (piece.necklineY ?? 0)*scale;
  const gap=hem ? baseline-top-ph : top-baseline;
  const centerOffset=left+pw/2-axis;
  // Край выбираем по центру рисунка. Если рисунок пересекает ось,
  // направление замера до выбранного края может быть противоположным.
  const useEdge=!hem && (piece.side==='front' || piece.side==='back') && Math.abs(centerOffset)>=.05;
  const reference=useEdge ? (centerOffset>0 ? 'левый край' : 'правый край') : 'центр';
  const offset=useEdge ? (centerOffset>0 ? left : left+pw)-axis : centerOffset;
  return {rotation,width,height,left,top,pw,ph,axis,baseline,gap,offset,reference,
    sleeve:!!hem,uncertain:hem && !hem.confident};
}
