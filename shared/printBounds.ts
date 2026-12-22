import type { Layer } from './types';

export interface Crop {
  left:number; top:number; width:number; height:number;
  sourceWidth:number; sourceHeight:number;
}

// Сканируем полосами, чтобы не хранить вторую полную копию RGBA для больших PNG.
export const stripHeight=256;
export function printBounds(w:number,h:number,read:(y:number,rows:number)=>Uint8ClampedArray):Crop|null {
  let left=w, top=h, right=-1, bottom=-1;
  for (let y=0;y<h;y+=stripHeight) {
    const rows=Math.min(stripHeight,h-y);
    const pixels=read(y,rows);
    for (let row=0;row<rows;row++) {
      const offset=row*w*4+3;
      let a=0, b=w-1;
      while (a<w && !pixels[offset+4*a]) a++;
      if (a===w) continue;
      while (b>a && !pixels[offset+4*b]) b--;
      left=Math.min(left,a);
      right=Math.max(right,b);
      top=Math.min(top,y+row);
      bottom=y+row;
    }
  }
  return right<0 ? null : {left,top,width:right-left+1,height:bottom-top+1,sourceWidth:w,sourceHeight:h};
}

// При обрезке уже размещённого принта оставляем видимый рисунок на прежнем месте.
export function croppedPlacement(layer:Pick<Layer,'width'|'height'|'cx'|'cy'|'rotation'>,crop:Crop) {
  const x=layer.width/crop.sourceWidth, y=layer.height/crop.sourceHeight;
  const dx=(crop.left+crop.width/2)*x-layer.width/2;
  const dy=(crop.top+crop.height/2)*y-layer.height/2;
  const angle=layer.rotation*Math.PI/180;
  return {width:crop.width*x,height:crop.height*y,
    cx:layer.cx+dx*Math.cos(angle)-dy*Math.sin(angle),
    cy:layer.cy+dx*Math.sin(angle)+dy*Math.cos(angle)};
}
