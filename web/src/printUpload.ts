import { printBounds, stripHeight } from '../../shared/printBounds';
import { MAX_PRINT_UPLOAD_BYTES, MAX_PRINT_UPLOAD_MB } from '../../shared/printUpload';
import { api, ApiError } from './api';

type Uploaded = {file:string; widthPx:number; heightPx:number; trimmed?:boolean; palette:string[]};

export const PRINT_UPLOAD_ACCEPT = '.png,.jpg,.jpeg,.svg,.webp,image/png,image/jpeg,image/svg+xml,image/webp';
export const PRINT_UPLOAD_FORMATS = `PNG, JPG, SVG или WebP, до ${MAX_PRINT_UPLOAD_MB} МБ.`;

async function send(file:Blob,name:string) {
  if (file.size > MAX_PRINT_UPLOAD_BYTES) throw new ApiError(`Размер файла не должен превышать ${MAX_PRINT_UPLOAD_MB} МБ.`, 413);
  const fd=new FormData();
  fd.append('file',file,name);
  return api<Uploaded>('/api/uploads',{method:'POST',body:fd});
}

export async function uploadPrint(file:File) {
  const up=await send(file,file.name);
  // Сборка клиента может обновиться раньше запущенного процесса API.
  if (up.trimmed===undefined && up.file.endsWith('.png')) {
    const cropped=await cropPng(file);
    if (cropped) return cropped.upload;
  }
  return up;
}

export async function cropPng(file:Blob) {
  const img=await createImageBitmap(file);
  try {
    const canvas=document.createElement('canvas');
    canvas.width=img.width;
    canvas.height=Math.min(img.height,stripHeight);
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    const crop=printBounds(img.width,img.height,(y,rows)=>{
      ctx.clearRect(0,0,img.width,rows);
      ctx.drawImage(img,0,y,img.width,rows,0,0,img.width,rows);
      return ctx.getImageData(0,0,img.width,rows).data;
    });
    if (!crop) throw new ApiError('Изображение полностью прозрачное.');
    const {left,top,width,height}=crop;
    if (width===img.width && height===img.height) return null;
    canvas.width=width;
    canvas.height=height;
    ctx.drawImage(img,left,top,width,height,0,0,width,height);
    const png=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
    if (!png) throw new ApiError('Не удалось сохранить обрезанный PNG.');
    const upload=await send(png,'print.png');
    return {crop,upload:{...upload,trimmed:true}};
  } finally { img.close(); }
}
