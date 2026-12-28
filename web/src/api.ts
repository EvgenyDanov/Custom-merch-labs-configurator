import type { Layer } from '../../shared/types';
import { BUILTIN_FONT_CATALOG, drawStyledText, normalizeTypography, typographyFontFamily, typographyFontCss, withSupportedTypography, type TextTypography, type TypographyCatalogEntry, type TypographyFontId } from '../../shared/textTypography';

export class ApiError extends Error {
  constructor(message: string, public status = 0, public details: string[] = []) {
    super(message);
  }
}

let adminToken = '';
export function setAdminToken(t: string) {
  adminToken = t;
}

export async function api<T = any>(url: string, init: RequestInit & { json?: unknown; admin?: boolean } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(init.json);
  }
  if (init.admin) headers.set('x-admin-token', adminToken);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, body });
  } catch {
    throw new ApiError('Нет связи с сервером.');
  }
  if (!res.ok) {
    let msg = `Ошибка ${res.status}`;
    let details: string[] = [];
    try {
      const j = await res.json();
      msg = j.error ?? msg;
      details = Array.isArray(j.details) ? j.details : [];
    } catch {
      /* не JSON */
    }
    throw new ApiError(msg, res.status, details);
  }
  return res.json();
}

/** Скачивает ответ сервера как файл; ошибки показываются текстом, а не страницей с JSON. */
export async function download(url: string, admin = false): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, { headers: admin ? { 'x-admin-token': adminToken } : {} });
  } catch {
    throw new ApiError('Нет связи с сервером.');
  }
  if (!res.ok) {
    let msg = `Ошибка ${res.status}`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* не JSON */
    }
    throw new ApiError(msg, res.status);
  }
  const filename=/filename\s*=\s*"?([^";]+)"?/i.exec(res.headers.get('content-disposition') ?? '')?.[1];
  const name = url==='/api/admin/transfer'
    ? 'custom-merch-'+new Date().toISOString().slice(0,10)+'.cmlabs'
    : filename ?? (url.endsWith('?format=pdf')?'export.pdf':'export.zip');
  const a = h('a', { href: URL.createObjectURL(await res.blob()), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
}

/** Небольшой помощник для безопасной сборки DOM: текст всегда через textContent. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, any> = {},
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && k !== 'list') (el as any)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

// ---- загруженные изображения слоёв ----
const imgCache = new Map<string, HTMLImageElement>();
const imgLoaded = new Set<string>();
const listeners = new Set<() => void>();

export function onImageLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Самая длинная сторона копии для экрана: 3D-текстура и холст всё равно мельче оригинала. */
const PREVIEW_MAX = 1600;
const proxies = new Map<string, HTMLCanvasElement>();

/** Изображение для отрисовки на экране: большие картинки (4000+ px) заменяются уменьшенной копией, это заметно быстрее. */
export function getImage(file: string, original = false): CanvasImageSource | null {
  let img = imgCache.get(file);
  if (!img) {
    img = new Image();
    img.onload = () => {
      const m = Math.max(img!.naturalWidth, img!.naturalHeight);
      if (m > PREVIEW_MAX) {
        const k = PREVIEW_MAX / m;
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img!.naturalWidth * k));
        c.height = Math.max(1, Math.round(img!.naturalHeight * k));
        c.getContext('2d')?.drawImage(img!, 0, 0, c.width, c.height);
        proxies.set(file, c);
      }
      imgLoaded.add(file);
      listeners.forEach((f) => f());
    };
    img.src = `/uploads/${encodeURIComponent(file)}`;
    imgCache.set(file, img);
  }
  return imgLoaded.has(file) ? (original ? img : proxies.get(file) ?? img) : null;
}

export const FONT_FAMILY = '"DejaVu Sans", sans-serif';

// Каталог содержит и скрытые семейства: старые проекты остаются доступными.
// Файлы начертаний неизменяемы, загружаем их по одному только при использовании.
let textFontCatalog: readonly TypographyCatalogEntry[] = BUILTIN_FONT_CATALOG;
let catalogPending: Promise<boolean> | undefined;
export const getTextFontCatalog = () => textFontCatalog;
export const getTextFontEntry = (id: TypographyFontId) => textFontCatalog.find(item=>item.id===id);
export function setTextFontCatalog(items: readonly TypographyCatalogEntry[]): boolean {
  if (JSON.stringify(textFontCatalog)===JSON.stringify(items)) return false;
  textFontCatalog=items;
  return true;
}
export function refreshTextFontCatalog(): Promise<boolean> {
  if (!catalogPending) {
    catalogPending=api<TypographyCatalogEntry[]>('/api/fonts',{cache:'no-store'}).then(setTextFontCatalog)
      .catch(()=>false).finally(()=>{catalogPending=undefined;});
  }
  return catalogPending;
}
const textFontLoads = new Map<string, Promise<boolean>>();
const readyTextFaces = new Set<string>();
const failedTextFaces = new Set<string>();
const textFontListeners = new Set<(ok:boolean) => void>();
let loadedTextFontEpoch = 0;
const textFaceKey = (t:TextTypography) => JSON.stringify([t.font,t.weight,t.italic]);
export const textFontEpoch = () => loadedTextFontEpoch;
export function onTextFontLoaded(fn: (ok:boolean) => void): () => void {
  textFontListeners.add(fn);
  return () => textFontListeners.delete(fn);
}
export function ensureTextFont(t: TextTypography, retry=false): Promise<boolean> {
  const entry=getTextFontEntry(t.font);
  if (!entry) {
    // Не подменяем неизвестное семейство системным шрифтом.
    return Promise.resolve(false);
  }
  t=withSupportedTypography(t,entry);
  const key=textFaceKey(t);
  if (retry && failedTextFaces.delete(key)) textFontLoads.delete(key);
  let pending = textFontLoads.get(key);
  if (!pending) {
    pending=Promise.resolve().then(async()=>{
      const face=entry.faces.find(f=>f.weight===t.weight&&f.italic===t.italic);
      if (!face) throw new Error('Начертание не найдено');
      const source=new URL(face.url,location.origin);
      if (source.origin!==location.origin) throw new Error('Недопустимый адрес шрифта');
      // FontFace принимает название семейства, а не CSS-строку:
      // кавычки стали бы частью имени и привели бы к подмене системным шрифтом.
      const font=new FontFace(typographyFontFamily(t),`url(${JSON.stringify(source.href)})`,{weight:t.weight,style:t.italic?'italic':'normal'});
      await font.load();
      document.fonts.add(font);
      try {
        const matched=await document.fonts.load(typographyFontCss(t,30),'Aa');
        if (!matched.includes(font)) throw new Error('Начертание не выбрано браузером');
      } catch(e) {
        document.fonts.delete(font);
        throw e;
      }
      readyTextFaces.add(key);
      failedTextFaces.delete(key);
      loadedTextFontEpoch++;
      for (const listener of textFontListeners) listener(true);
      return true;
    }).catch(() => {
      failedTextFaces.add(key);
      for (const listener of textFontListeners) listener(false);
      return false;
    });
    textFontLoads.set(key, pending);
  }
  return pending;
}
export function isTextFontReady(t:TextTypography):boolean {
  const entry=getTextFontEntry(t.font);
  return !!entry && readyTextFaces.has(textFaceKey(withSupportedTypography(t,entry)));
}

/** Рисует слой в системе координат детали (единицы = мм). Так же, как это делает серверный экспорт. */
export function drawLayerMm(ctx: CanvasRenderingContext2D, l: Layer, original = false) {
  ctx.save();
  ctx.translate(l.cx, l.cy);
  ctx.rotate((l.rotation * Math.PI) / 180);
  if (l.type === 'image' && l.file) {
    const img = getImage(l.file,original);
    if (img) ctx.drawImage(img, -l.width / 2, -l.height / 2, l.width, l.height);
  } else if (l.type === 'text' && l.text) {
    const typography=normalizeTypography(l.typography);
    if (typography) {
      const entry=getTextFontEntry(typography.font);
      if (entry) {
        const supported=withSupportedTypography(typography,entry);
        void ensureTextFont(supported);
        // До загрузки точного начертания слой имеет рамку, но не рисуется
        // чужим либо синтетическим шрифтом.
        if (isTextFontReady(supported)) drawStyledText(ctx,{...l,typography:supported});
      }
      ctx.restore();
      return;
    }
    ctx.font = `${l.height}px ${FONT_FAMILY}`;
    ctx.fillStyle = l.color ?? '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const mw = ctx.measureText(l.text).width;
    if (mw > 0 && l.width > 0) ctx.scale(l.width / mw, 1);
    ctx.fillText(l.text, 0, 0);
  }
  ctx.restore();
}

/** Холст с текстом нужного размера, для показа в 2D-редакторе. */
export function renderTextCanvas(l: Layer, pxPerMm: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.ceil(l.width * pxPerMm));
  c.height = Math.max(2, Math.ceil(l.height * pxPerMm));
  const ctx = c.getContext('2d')!;
  ctx.scale(pxPerMm, pxPerMm);
  drawLayerMm(ctx, { ...l, cx: l.width / 2, cy: l.height / 2, rotation: 0 });
  return c;
}
