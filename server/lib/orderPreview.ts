import { createCanvas, loadImage, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { arrange, box } from '../../shared/layout';
import type { Product } from '../../shared/types';
import { isApparel } from '../../shared/productMode';

/** Логотип ТЗ в шапке фото: исходный PNG из настройки PDF, без искажения пропорций.
 * Если логотип не задан (или не декодируется), остаётся привычный текстовый знак.
 */
export async function drawPreviewBrand(ctx:SKRSContext2D,right:number,centerY:number,fallbackBaseline:number,pdfLogo?:Buffer) {
  ctx.save();
  try {
    if(pdfLogo?.length) {
      try {
        const logo=await loadImage(pdfLogo);
        if(logo.width>0&&logo.height>0) {
          const scale=Math.min(340/logo.width,64/logo.height);
          const w=logo.width*scale,h=logo.height*scale;
          ctx.imageSmoothingQuality='high';
          ctx.drawImage(logo,right-w,centerY-h/2,w,h);
          return;
        }
      } catch { /* Не отменяем фото заявки из-за необязательного логотипа. */ }
    }
    ctx.textAlign='right';
    ctx.fillStyle='#19212e';
    ctx.font='bold 26px "DejaVu Sans"';
    ctx.fillText('CUSTOM MERCH',right,fallbackBaseline);
  } finally {ctx.restore();}
}

/** Собираем одну фотографию из тех же ракурсов и текстур, которые попали в ТЗ. */
export async function orderPreview(id: number, product: Product, color: string, textures: Map<string, Canvas>, views: Buffer[], pdfLogo?:Buffer, techniqueLabel?:string) {
  const width = 1440, height = 880;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#f4f6f9');
  bg.addColorStop(1, '#d9dfe7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ff781e';
  ctx.fillRect(46, 37, 8, 36);
  ctx.fillStyle = '#19212e';
  ctx.font = 'bold 36px "DejaVu Sans"';
  ctx.fillText('Заявка №' + id, 72, 68);
  await drawPreviewBrand(ctx,width-46,54,65,pdfLogo);
  if(techniqueLabel){
    ctx.textAlign='left';ctx.fillStyle='#526071';ctx.font='20px "DejaVu Sans"';
    ctx.fillText(techniqueLabel,72,97,width-600);ctx.fillStyle='#19212e';
  }
  ctx.textAlign = 'center';
  ctx.imageSmoothingQuality = 'high';
  ctx.font = '28px "DejaVu Sans"';
  if (views.length === 2) {
    for (const [i, png] of views.entries()) {
      const img = await loadImage(png);
      const scale = Math.min(650 / img.width, 660 / img.height);
      const w = img.width * scale, h = img.height * scale, x = i ? 1070 : 370;
      ctx.save();
      ctx.shadowColor = 'rgba(25,33,46,.2)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 13;
      ctx.drawImage(img, x - w / 2, 440 - h / 2, w, h);
      ctx.restore();
      ctx.fillText(isApparel(product) ? (i ? 'Спинка' : 'Перед') : (i ? 'Вид сзади' : 'Вид спереди'), x, 832);
    }
  } else {
    // У старых изделий может не быть GLB. Показываем реальные лекала с нанесениями.
    const layout = arrange(product.pieces,isApparel(product));
    const scale = Math.min(1320 / layout.width, 660 / layout.height);
    ctx.fillText(isApparel(product)?'Макет на лекалах':'Зоны нанесения', width / 2, 832);
    ctx.translate((width - layout.width * scale) / 2, 440 - layout.height * scale / 2);
    ctx.scale(scale, scale);
    for (const { piece, x, y, rotation } of layout.items) {
      const { dx, dy } = box(piece, rotation);
      ctx.save();
      ctx.translate(x + dx - layout.left, y + dy - layout.top);
      ctx.rotate(rotation * Math.PI / 180);
      ctx.beginPath();
      piece.contour.forEach(([u,v], i) => i ? ctx.lineTo(u,v) : ctx.moveTo(u,v));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2 / scale;
      ctx.strokeStyle = '#778293';
      ctx.stroke();
      ctx.clip();
      const texture = textures.get(piece.id);
      if (texture) ctx.drawImage(texture, 0, 0, piece.width, piece.height);
      ctx.restore();
    }
  }
  return canvas.toBuffer('image/jpeg', 92);
}
