import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { GlobalFonts } from '@napi-rs/canvas';
import fontkit from '@pdf-lib/fontkit';
import type { Db } from './db';
import { HttpError } from './guards';
import {
  BUILTIN_FONT_CATALOG, CUSTOM_FONT_ID, DEFAULT_TYPOGRAPHY, normalizeTypography, typographyFontFamily,
  withSupportedTypography, type TextTypography, type TypographyCatalogEntry, type TypographyFontId,
} from '../../shared/textTypography';

export const FONT_FILE_LIMIT = 5 * 1024 * 1024;
const FONT_TOTAL_LIMIT = 80 * 1024 * 1024;
const FAMILY_LIMIT = 50;
const SETTING = 'custom-typography-fonts-v1';
const FACE_NAMES = ['regular','bold','italic','boldItalic'] as const;
type FaceName = typeof FACE_NAMES[number];
type CustomId = `custom:${string}`;
type Upload = { originalname: string; buffer: Buffer };
interface StoredFace {
  filename: string;
  weight: TextTypography['weight'];
  italic: boolean;
  bytes: number;
  sha256: string;
  cyrillic: boolean;
}
interface StoredFont {
  id: CustomId;
  name: string;
  active: boolean;
  faces: StoredFace[];
}
const filenamePattern = /^(regular|bold|italic|boldItalic)\.(ttf|otf)$/;
const digest = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');
const badFont = () => new HttpError(400, 'Нужен корректный статический шрифт TTF или OTF размером до 5 МБ.');
const cyrillicChars = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя';

function nameOf(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(raw)) {
    throw new HttpError(400, 'Введите название шрифта (до 80 символов).');
  }
  return raw.trim();
}

/** Разрешаем только один обычный SFNT-шрифт (не коллекции, WOFF, вариативные
 * или SVG/цветные шрифты). Проверка границ предшествует вызову парсеров. */
function inspectFont(file: Upload): { ext: 'ttf' | 'otf'; cyrillic: boolean } {
  const b = file.buffer;
  const ext = path.extname(file.originalname).toLowerCase().slice(1);
  if (!Buffer.isBuffer(b) || b.length < 28 || b.length > FONT_FILE_LIMIT || (ext !== 'ttf' && ext !== 'otf')) throw badFont();
  if (ext === 'ttf' ? b.readUInt32BE(0) !== 0x00010000 : b.toString('ascii', 0, 4) !== 'OTTO') throw badFont();
  const n = b.readUInt16BE(4);
  const end = 12 + n * 16;
  if (!n || n > 128 || end > b.length) throw badFont();
  const tables = new Map<string,{offset:number;length:number}>();
  for (let i=0; i<n; i++) {
    const p=12+i*16, tag=b.toString('ascii',p,p+4), offset=b.readUInt32BE(p+8), length=b.readUInt32BE(p+12);
    if (!/^[\x20-\x7e]{4}$/.test(tag) || tables.has(tag) || offset < end || offset > b.length || length > b.length - offset) throw badFont();
    tables.set(tag,{offset,length});
  }
  const spans=[...tables.values()].filter(t=>t.length).sort((a,b)=>a.offset-b.offset);
  for(let i=1;i<spans.length;i++) if(spans[i].offset < spans[i-1].offset+spans[i-1].length) throw badFont();
  for (const tag of ['fvar','gvar','CFF2','SVG ','COLR','CPAL','CBDT','CBLC','sbix','EBDT','EBLC']) if (tables.has(tag)) throw badFont();
  for (const [tag,min] of [['head',54],['hhea',36],['maxp',6],['hmtx',4],['cmap',4],['name',6]] as const) {
    if ((tables.get(tag)?.length ?? 0)<min) throw badFont();
  }
  if (ext==='ttf' ? !tables.has('glyf') || !tables.has('loca') : !tables.has('CFF ')) throw badFont();
  if (b.readUInt32BE(tables.get('head')!.offset+12)!==0x5f0f3cf5 || !b.readUInt16BE(tables.get('maxp')!.offset+4)) throw badFont();
  // Отбрасываем повреждённые метаданные/таблицу символов перед нативной регистрацией.
  try {
    const f=fontkit.create(b);
    if (!f.familyName || !f.numGlyphs || f.numGlyphs>65535 || !Number.isFinite(f.unitsPerEm) || f.unitsPerEm<16 || f.unitsPerEm>16384) throw badFont();
    const chars=Array.from(cyrillicChars, s=>s.codePointAt(0)!);
    const cyrillic=chars.every(cp=>f.hasGlyphForCodePoint(cp));
    // Проверяем, что cmap вообще содержит видимые текстовые символы.
    const charset=f.characterSet;
    if (!Array.isArray(charset) || !charset.some(cp=>cp>32 && cp<=0x10ffff)) throw badFont();
    return {ext,cyrillic};
  } catch {
    throw badFont();
  }
}

function customEntry(font: StoredFont): TypographyCatalogEntry {
  return {
    id:font.id, name:font.name, active:font.active, builtin:false,
    family:typographyFontFamily({...DEFAULT_TYPOGRAPHY,font:font.id}),
    faces:font.faces.map(f=>({weight:f.weight,italic:f.italic,url:'/fonts/custom/'+font.id.slice(7)+'/'+f.filename,cyrillic:f.cyrillic})),
  };
}

function nativeKey(font: StoredFont, face: StoredFace): string {
  return font.id + '/' + face.filename;
}
// Нативный кэш общий для app-экземпляров в процессе. Один ID не может
// незаметно начать обозначать другие байты после переноса базы или повреждения.
const registered = new Map<string, string>();

function registerFace(font: StoredFont, face: StoredFace, data: Buffer) {
  const previous = registered.get(nativeKey(font,face));
  if (previous!==undefined) {
    if (previous!==face.sha256) throw new HttpError(422,'Содержимое шрифта изменилось: '+font.name);
    return null;
  }
  return GlobalFonts.register(data, customEntry(font).family, {weight:face.weight,style:face.italic?'italic':'normal'});
}

export class FontCatalog {
  constructor(private db: Db) {}

  private stored(): StoredFont[] {
    const raw=this.db.getSetting(SETTING);
    return raw ? JSON.parse(raw) as StoredFont[] : [];
  }

  private directory(id: string) {
    if (!CUSTOM_FONT_ID.test(id)) throw new Error('Некорректный ID шрифта.');
    return path.resolve(this.db.dataDir,'fonts',id.slice(7));
  }

  list(): TypographyCatalogEntry[] {
    return [...BUILTIN_FONT_CATALOG,...this.stored().map(customEntry)];
  }

  normalize(raw: unknown): TextTypography | undefined {
    const t=normalizeTypography(raw);
    if (!t) return undefined;
    const font=this.list().find(f=>f.id===t.font);
    if (!font) throw new HttpError(400, 'Шрифт не найден. Выберите доступный шрифт.');
    return withSupportedTypography(t,font);
  }

  create(rawName: unknown, uploads: Partial<Record<FaceName,Upload[]>> = {}): TypographyCatalogEntry {
    const name=nameOf(rawName);
    const stored=this.stored();
    if (stored.length>=FAMILY_LIMIT) throw new HttpError(400, 'Достигнут лимит: 50 загруженных семейств шрифтов.');
    if (!uploads.regular?.[0]) throw new HttpError(400, 'Загрузите файл обычного начертания шрифта.');
    const id=('custom:'+crypto.randomUUID()) as CustomId;
    const files: Array<{face:StoredFace;data:Buffer}>=[];
    const existingBytes=stored.reduce((sum,font)=>sum+font.faces.reduce((n,f)=>n+f.bytes,0),0);
    let total=existingBytes;
    for(const slot of FACE_NAMES) {
      const file=uploads[slot]?.[0];
      if (!file) continue;
      const {ext,cyrillic}=inspectFont(file);
      total+=file.buffer.length;
      if (total>FONT_TOTAL_LIMIT) throw new HttpError(400, 'Достигнут общий лимит загруженных шрифтов (80 МБ).');
      files.push({face:{filename:slot+'.'+ext,weight:slot==='bold'||slot==='boldItalic'?'bold':'normal',
        italic:slot==='italic'||slot==='boldItalic',bytes:file.buffer.length,sha256:digest(file.buffer),cyrillic},data:file.buffer});
    }
    const font:StoredFont={id,name,active:true,faces:files.map(f=>f.face)};
    const keys: NonNullable<ReturnType<typeof GlobalFonts.register>>[]=[];
    const dir=this.directory(id);
    const written:string[]=[];
    let ownDir=false;
    try {
      // Не публикуем запись, если сервер не может прочитать хотя бы один файл.
      for(const {face,data} of files) {
        const key=registerFace(font,face,data);
        if (!key) throw badFont();
        keys.push(key);
      }
      fs.mkdirSync(path.dirname(dir),{recursive:true});
      fs.mkdirSync(dir);
      ownDir=true;
      for(const {face,data} of files) {
        const target=path.join(dir,face.filename);
        fs.writeFileSync(target,data,{flag:'wx'});
        written.push(target);
      }
      this.db.setSetting(SETTING,JSON.stringify([...stored,font]));
      for(const {face} of files) registered.set(nativeKey(font,face),face.sha256);
      return customEntry(font);
    } catch (e) {
      GlobalFonts.removeBatch(keys);
      for(const target of written) { try {fs.unlinkSync(target);} catch {/* сохраняем исходную ошибку */} }
      if(ownDir) {try {fs.rmdirSync(dir);} catch {/* сохраняем исходную ошибку */}}
      throw e;
    }
  }

  update(id:string, raw:unknown):TypographyCatalogEntry {
    if (!CUSTOM_FONT_ID.test(id)) {
      if (BUILTIN_FONT_CATALOG.some(f=>f.id===id)) throw new HttpError(400,'Встроенный шрифт нельзя изменить.');
      throw new HttpError(404,'Шрифт не найден.');
    }
    const all=this.stored(), font=all.find(f=>f.id===id);
    if (!font) throw new HttpError(404,'Шрифт не найден.');
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) throw new HttpError(400,'Некорректные настройки шрифта.');
    if (Object.keys(raw).some(k=>k!=='name' && k!=='active')) throw new HttpError(400,'Можно изменить только название и видимость шрифта.');
    const input=raw as Partial<StoredFont>;
    if (input.name!==undefined) font.name=nameOf(input.name);
    if (input.active!==undefined) {
      if(typeof input.active!=='boolean') throw new HttpError(400,'Некорректный статус шрифта.');
      font.active=input.active;
    }
    this.db.setSetting(SETTING,JSON.stringify(all));
    return customEntry(font);
  }

  private readFace(font:StoredFont, face:StoredFace):Buffer {
    if (!filenamePattern.test(face.filename)) throw new HttpError(422,'Некорректный файл шрифта заказа: '+font.name);
    const target=path.join(this.directory(font.id),face.filename);
    let data:Buffer;
    try {
      const stat=fs.lstatSync(target);
      if (!stat.isFile() || stat.size>FONT_FILE_LIMIT || stat.size!==face.bytes) throw new Error('font size');
      data=fs.readFileSync(target);
    } catch {throw new HttpError(422,'Файл шрифта заказа отсутствует или повреждён: '+font.name);}
    if (data.length!==face.bytes || digest(data)!==face.sha256) throw new HttpError(422,'Файл шрифта заказа повреждён: '+font.name);
    return data;
  }

  /** Отдаём только проверенные неизменяемые байты, включая скрытые семейства. */
  publicFile(uuid:string, filename:string):Buffer | undefined {
    const id='custom:'+uuid;
    if (!CUSTOM_FONT_ID.test(id) || !filenamePattern.test(filename)) return undefined;
    const font=this.stored().find(f=>f.id===id);
    const face=font?.faces.find(f=>f.filename===filename);
    if (!font || !face) return undefined;
    try {return this.readFace(font,face);} catch {return undefined;}
  }

  /** Перед производственным экспортом проверяем и регистрируем именно те байты,
   * на которые ссылался сохранённый заказ; отсутствие не заменяем другим шрифтом. */
  ensureRegistered(id:TypographyFontId) {
    const font=this.stored().find(f=>f.id===id);
    if (!font) throw new HttpError(422,'Шрифт заказа не найден.');
    const keys: NonNullable<ReturnType<typeof GlobalFonts.register>>[]=[];
    const added: StoredFace[]=[];
    try {
      for(const face of font.faces) {
        const data=this.readFace(font,face);
        const previous=registered.get(nativeKey(font,face));
        if (previous===face.sha256) continue;
        const key=registerFace(font,face,data);
        if(!key) throw new HttpError(422,'Не удалось зарегистрировать шрифт заказа: '+font.name);
        keys.push(key);added.push(face);
      }
      for(const face of added) registered.set(nativeKey(font,face),face.sha256);
    } catch(e) {
      GlobalFonts.removeBatch(keys);
      throw e;
    }
  }
}
