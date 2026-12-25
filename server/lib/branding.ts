import { createHash } from 'node:crypto';
import { createCanvas, Image, loadImage } from '@napi-rs/canvas';
import { appearances, type Appearance, brandLimits, defaultBranding, parsePrivacyPolicyUrl, iconPath, logoFormats, logoMaxBytes, type Branding } from '../../shared/branding';
import { normalizePrintSafeZoneSettings, parsePrintSafeZoneSettings, type PrintSafeZoneSettings } from '../../shared/printSafeZoneSettings';
import type { Db } from './db';
import { normalizeLighting3D, parseLighting3D, type Lighting3DSettings } from '../../shared/lighting3d';
import { HttpError } from './guards';

export const defaultIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#ff8000"/><path d="M9 10l4-3h6l4 3 4 4-3 3-2-2v11H10V15l-2 2-3-3z" fill="#1b1d21"/></svg>`;

/** Публикуем только пиксели. Исходный SVG и метаданные фотографий не отдаются браузеру. */
async function logoPng(bytes: Buffer, forPdf=false) {
  const size=forPdf ? 768 : 256;
  if (bytes.length > logoMaxBytes) throw new HttpError(413, 'Логотип должен весить не больше 5 МБ.');
  const head = bytes.toString('latin1', 0, 32);
  const raster = head.startsWith('\x89PNG\r\n\x1a\n') || head.startsWith('\xff\xd8\xff') ||
    /^GIF8[79]a/.test(head) || /^RIFF[\s\S]{4}WEBP/.test(head) || head.slice(4, 12) === 'ftypavif';
  let img: Image;
  try {
    if (raster) {
      img = await loadImage(bytes);
    } else {
      const svg = bytes.toString('utf8');
      const root = svg.replace(/<!--[\s\S]*?-->/g, '').trimStart();
      if (!/^(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE\s+svg[^>]*>\s*)?<svg[\s>]/i.test(root))
        throw new HttpError(400, 'Поддерживаемые форматы логотипа — ' + logoFormats + '.');
      if (/<(?:script|foreignObject)\b|<!ENTITY\b|\bon\w+\s*=|\bhref\s*=\s*["'](?!#|data:image\/(?:png|jpeg|webp);base64,)|@import\b|url\(\s*["']?\s*(?:https?:|file:|\/)/i.test(svg))
        throw new HttpError(400, 'Для логотипа нужен SVG без скриптов и внешних ресурсов.');
      img = new Image(size, size);
      img.src = bytes;
      await img.decode();
    }
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw new Error('Empty image');
    const k = size / Math.max(w, h);
    const canvas = forPdf ? createCanvas(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k))) : createCanvas(size,size);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (canvas.width-w*k)/2, (canvas.height-h*k)/2, w*k, h*k);
    const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data;
    if (!pixels.some((v,i) => i%4 === 3 && v > 0)) throw new HttpError(400, 'Изображение полностью прозрачное.');
    return canvas.toBuffer('image/png');
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Не удалось прочитать логотип. Проверьте файл.');
  }
}

export function getBranding(db: Db): Branding {
  const raw = db.getSetting('branding');
  if (!raw) return {...defaultBranding};
  const config={...defaultBranding,...JSON.parse(raw)};
  return {...config,...normalizePrintSafeZoneSettings(config),lighting3d:normalizeLighting3D(config.lighting3d),privacyPolicyUrl:parsePrivacyPolicyUrl(config.privacyPolicyUrl) ?? defaultBranding.privacyPolicyUrl};
}

function checkedSafeZone(input:unknown, current?:PrintSafeZoneSettings):PrintSafeZoneSettings {
  try { return parsePrintSafeZoneSettings(input,current); }
  catch (error) { throw new HttpError(400,error instanceof Error ? error.message : 'Проверьте параметры безопасной зоны.'); }
}

export function savePrintSafeZone(db:Db,input:unknown):Branding {
  const fields=checkedSafeZone(input);
  return db.db.transaction(()=>{
    const config={...getBranding(db),...fields};
    db.setSetting('branding',JSON.stringify(config));
    return config;
  })();
}

function checkedLighting(input:unknown):Lighting3DSettings {
  try {return parseLighting3D(input);}
  catch(error){throw new HttpError(400,error instanceof Error?error.message:'Проверьте параметры освещения.');}
}
export function saveLighting3D(db:Db,input:unknown):Branding {
  const lighting3d=checkedLighting(input);
  return db.db.transaction(()=>{
    const config={...getBranding(db),lighting3d};
    db.setSetting('branding',JSON.stringify(config));
    return config;
  })();
}

export async function saveBranding(db: Db, input: Record<string, unknown>, file?: Buffer, pdfFile?: Buffer): Promise<Branding> {
  const apply = await prepareBranding(db, input, file, pdfFile);
  return db.db.transaction(apply)();
}

// Декодирование выполняется до начала общей транзакции импорта.
export async function prepareBranding(db: Db, input: Record<string, unknown>, file?: Buffer, pdfFile?: Buffer) {
  function text(field: keyof typeof brandLimits) {
    const raw = input[field];
    const value = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n') : null;
    if (value === null || value.length > brandLimits[field]) throw new HttpError(400, 'Проверьте название и подпись.');
    return value.trim();
  }
  const title = text('title'), subtitle = text('subtitle');
  const current = getBranding(db);
  function link(field: 'feedbackUrl' | 'offerUrl', label: string) {
    const raw = input[field] ?? current[field];
    if (typeof raw !== 'string') throw new HttpError(400, 'Проверьте ссылку ' + label + '.');
    const value = raw.trim();
    if (value) {
      const url = URL.parse(value);
      if (!url || !/^https?:\/\//i.test(value) || (field === 'offerUrl' && !/^https?:\/\/[^/\s\\]/i.test(value)) || /[\s\\]/.test(value) ||
          url.username || url.password || value.length > 2048)
        throw new HttpError(400, 'Укажите ссылку ' + label + ' с https:// или http:// без логина и пароля.');
    }
    return value;
  }
  const feedbackUrl = link('feedbackUrl', 'для пожеланий');
  const offerUrl = link('offerUrl', 'на публичную оферту');
  const privacyPolicyUrl=Object.hasOwn(input,'privacyPolicyUrl') ? parsePrivacyPolicyUrl(input.privacyPolicyUrl) : undefined;
  if (privacyPolicyUrl===null) throw new HttpError(400,'Укажите ссылку на политику конфиденциальности с https:// или http:// без логина и пароля.');
  const lighting3d=Object.hasOwn(input,'lighting3d')?checkedLighting(input.lighting3d):undefined;
  const zone=checkedSafeZone(input,current);
  const zonePatch:Partial<PrintSafeZoneSettings>={};
  for (const field of Object.keys(zone) as Array<keyof PrintSafeZoneSettings>) {
    if (Object.hasOwn(input,field)) Object.assign(zonePatch,{[field]:zone[field]});
  }
  const style = input.appearance ?? current.appearance;
  if (typeof style !== 'string' || !Object.hasOwn(appearances, style))
    throw new HttpError(400, 'Неизвестный стиль интерфейса.');
  const remove = input.removeLogo === 'true' || input.removeLogo === true;
  if (remove && file) throw new HttpError(400, 'Выберите замену или удаление логотипа.');
  const resetPdf=input.resetPdfLogo==='true' || input.resetPdfLogo===true;
  if (resetPdf && pdfFile) throw new HttpError(400,'Выберите замену или сброс логотипа ТЗ.');
  const pdfLogo=pdfFile ? await logoPng(pdfFile,true) : undefined;
  const png = file ? await logoPng(file) : undefined;
  const logoUrl = png ? iconPath + '?v=' + createHash('sha256').update(png).digest('hex').slice(0,16)
    : remove ? null : current.logoUrl;
  return () => {
    // Другой экран настроек мог сохранить параметры во время декодирования логотипа.
    const latest=getBranding(db);
    const config:Branding = { ...normalizePrintSafeZoneSettings(latest), ...zonePatch, title, subtitle, logoUrl, feedbackUrl, offerUrl,
      privacyPolicyUrl:privacyPolicyUrl ?? latest.privacyPolicyUrl, lighting3d:lighting3d ?? latest.lighting3d, appearance:style as Appearance };
    if (pdfLogo || resetPdf) db.setSetting('pdf-logo',pdfLogo?.toString('base64') ?? '');
    if (png || remove) db.setSetting('branding-logo', png?.toString('base64') ?? '');
    db.setSetting('branding', JSON.stringify(config));
    return config;
  };
}
