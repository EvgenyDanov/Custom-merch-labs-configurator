import ClipperLib from 'clipper-lib';
import type { Layer, Pt } from './types';
import { pointInPolygon } from './geometry';

export interface PrintSafeZone {
  outer: Pt[][];
  inner: Pt[][];
}

// Целочисленная геометрия Clipper: 1 единица = 0,001 мм.
// Внутренний офсет поддерживает вогнутые детали, островки и исчезновение узких зон.
const UNIT = 1000;
const fromPath = (path: ClipperLib.Path): Pt[] => path.map(({X,Y}) => [X/UNIT,Y/UNIT]);

export function printSafeZone(contour: Pt[], marginMm: number): PrintSafeZone {
  const polygon = contour.map(([x,y])=>({X:Math.round(x*UNIT),Y:Math.round(y*UNIT)}));
  const outlines = ClipperLib.Clipper.SimplifyPolygon(polygon, ClipperLib.PolyFillType.pftNonZero);
  const outer = outlines.map(fromPath);
  if (!(marginMm > 0) || !outlines.length) return {outer, inner:outer};
  const offset = new ClipperLib.ClipperOffset(2, 0.05*UNIT);
  offset.AddPaths(outlines, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const inset: ClipperLib.Paths = [];
  offset.Execute(inset, -marginMm*UNIT);
  return {outer, inner:inset.map(fromPath)};
}

type PrintRect = Pick<Layer, 'cx'|'cy'|'width'|'height'|'rotation'>;

function insidePaths(x:number,y:number,paths:Pt[][]) {
  return paths.reduce((inside,p)=>inside !== pointInPolygon(x,y,p),false);
}

/** Пересечение отрезка с замкнутым прямоугольником (после поворота в координаты принта). */
function touchesRect(a:Pt,b:Pt,w:number,h:number) {
  let lo=0, hi=1;
  for (const [v,d,half] of [[a[0],b[0]-a[0],w],[a[1],b[1]-a[1],h]]) {
    if (Math.abs(d)<1e-10) { if (Math.abs(v)>half) return false; continue; }
    const t0=(-half-v)/d,t1=(half-v)/d;
    lo=Math.max(lo,Math.min(t0,t1));
    hi=Math.min(hi,Math.max(t0,t1));
    if (lo>hi) return false;
  }
  return true;
}

/** Проверяем габарит слоя с учётом поворота, а не только центр / четыре угла.
 * Поэтому пересечение вогнутой горловины и узкого островка тоже обнаруживается.
 */
export function printTouchesMargin(zone:PrintSafeZone, print:PrintRect):boolean {
  const {cx,cy,width,height,rotation}=print;
  if (!(width>0 && height>0) || !zone.outer.length || zone.inner===zone.outer) return false;
  const angle=rotation*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
  const local=([x,y]:Pt):Pt=>[(x-cx)*cos+(y-cy)*sin,-(x-cx)*sin+(y-cy)*cos];
  for (const path of [...zone.outer,...zone.inner]) {
    if (!path.length) continue;
    let a=local(path[path.length-1]);
    for (const point of path) {
      const b=local(point);
      if (touchesRect(a,b,width/2,height/2)) return true;
      a=b;
    }
  }
  // Нет пересечений границ: весь прямоугольник находится в одной из областей.
  return insidePaths(cx,cy,zone.outer) && !insidePaths(cx,cy,zone.inner);
}
