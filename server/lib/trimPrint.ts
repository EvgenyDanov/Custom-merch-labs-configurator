import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { HttpError } from './guards';

import { printBounds, stripHeight } from '../../shared/printBounds';
import type {PrintUploadKind} from '../../shared/printUpload';

export async function trimPrint(img:Image, source:Buffer, kind:PrintUploadKind) {
  if (kind==='jpg') return {image:img};
  const ctx=createCanvas(img.width,Math.min(stripHeight,img.height)).getContext('2d');
  const crop=printBounds(img.width,img.height,(y,rows)=>{
    ctx.clearRect(0,0,img.width,rows);
    ctx.drawImage(img,0,y,img.width,rows,0,0,img.width,rows);
    return ctx.getImageData(0,0,img.width,rows).data;
  });
  if (!crop) throw new HttpError(400,'Изображение полностью прозрачное.');
  const {left,top,width,height}=crop;
  if (width===img.width && height===img.height) return {image:img};
  if (kind==='svg') {
    // Оставляем исходную систему координат и векторные контуры внутри нового окна просмотра.
    const svg=source.toString('utf8').replace(/<!--[\s\S]*?-->/g,'');
    const start=svg.search(/<svg[\s>]/i);
    if (start<0) throw new HttpError(400,'Не удалось определить границы SVG.');
    const bytes=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+
      '" viewBox="'+[left,top,width,height].join(' ')+'"><svg width="'+img.width+'" height="'+img.height+'">'+
      svg.slice(start)+'</svg></svg>');
    return {image:await loadImage(bytes),bytes};
  }
  const canvas=createCanvas(width,height);
  canvas.getContext('2d').drawImage(img,left,top,width,height,0,0,width,height);
  return {image:canvas,bytes:canvas.toBuffer('image/png')};
}
