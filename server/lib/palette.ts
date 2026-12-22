import { createCanvas, type Image, type Canvas } from '@napi-rs/canvas';
import { mergeColors, rgbToHex } from '../../shared/colors';

/** Доля непрозрачных пикселей, ниже которой цвет считается шумом (сглаживание краёв, артефакты сжатия). */
const MIN_SHARE = 0.02;

/**
 * Основные цвета изображения: уменьшаем до ~96 px, группируем пиксели по 16 уровням на канал,
 * берём группы с заметной долей и склеиваем близкие. Для фотографии получится много цветов —
 * цена тогда потребует полноцветной техники.
 */
export function analyzePalette(img: Image | Canvas): { palette: string[]; opaque: boolean } {
  const k = Math.min(1, 96 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    total++;
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const b = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++;
    b.r += d[i];
    b.g += d[i + 1];
    b.b += d[i + 2];
    buckets.set(key, b);
  }
  if (!total) return { palette: [], opaque: false };
  const sorted = [...buckets.values()].sort((a, b) => b.n - a.n);
  const hex = (b: { n: number; r: number; g: number; b: number }) => rgbToHex(b.r / b.n, b.g / b.n, b.b / b.n);
  const main = sorted.filter((b) => b.n / total >= MIN_SHARE).map(hex);
  return { palette: mergeColors(main.length ? main : [hex(sorted[0])]), opaque: true };
}
