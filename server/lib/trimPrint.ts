import { createCanvas, loadImage, type Image, type Canvas } from '@napi-rs/canvas';
import { HttpError } from './guards';

import { printBounds, stripHeight } from '../../shared/printBounds';
import type {PrintUploadKind} from '../../shared/printUpload';
import {opacityProofEligible} from './uploadOpacityProof';
import {tryExactStraightCrop} from './trimStraightProof';

export async function trimPrint(img:Image, source:Buffer, kind:PrintUploadKind):Promise<{image:Image|Canvas;bytes?:Buffer;opaqueWebp?:true}> {
  if (kind==='jpg') return {image:img};
  let opaqueWebp=kind==='webp'&&opacityProofEligible(img.width,img.height);
  const ctx=createCanvas(img.width,Math.min(stripHeight,img.height)).getContext('2d');
  if(opaqueWebp)ctx.imageSmoothingEnabled=false;
  const crop=printBounds(img.width,img.height,(y,rows)=>{
    ctx.clearRect(0,0,img.width,rows);
    ctx.drawImage(img,0,y,img.width,rows,0,0,img.width,rows);
    const pixels=ctx.getImageData(0,0,img.width,rows).data;
    // Existing native strip readback, not a second canvas/readback/decode.
    // Bounds alone do not witness opacity; inspect every alpha byte until
    // the first defect. Keep returning the same array to printBounds.
    if(opaqueWebp)for(let i=3;i<pixels.length;i+=4)if(pixels[i]!==255){opaqueWebp=false;break;}
    return pixels;
  });
  if (!crop) throw new HttpError(400,'Изображение полностью прозрачное.');
  const {left,top,width,height}=crop;
  if (width===img.width && height===img.height) return {image:img,...(opaqueWebp?{opaqueWebp:true as const}:{})};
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
  const legacy=canvas.toBuffer('image/png');
  const exact=kind==='png'?await tryExactStraightCrop(source,kind,crop,legacy):undefined;
  return {image:canvas,bytes:exact??legacy};
}
