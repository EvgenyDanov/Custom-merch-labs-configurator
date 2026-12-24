import type { Db } from './db';
import { HttpError } from './guards';
import { COLOR_EXPERT_FILE_LIMIT, parseColorExpert } from './colorExpert';
import { nowIso, uuid } from './sanitize';
import type { Project } from '../../shared/types';
import type {
  AdminSupplierPalette, SupplierColorSelection, SupplierPaletteColor,
  SupplierPaletteDetail, SupplierPaletteScope, SupplierPaletteSummary,
} from '../../shared/supplierPalettes';

export const PALETTE_FILE_LIMIT = COLOR_EXPERT_FILE_LIMIT;
const MAX_PALETTES = 50;
const MAX_TOTAL_COLORS = 20000;
const MAX_SCOPE = 200;
const MANIFEST_KEY = 'supplier-palettes-v1';
const publicKey = (id: string) => 'supplier-palette-colors-v1:' + id;
const measurementsKey = (id: string) => 'supplier-palette-measurements-v1:' + id;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TARGET_ID = /^[a-z0-9-]{1,64}$/i;
const isUuid = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);

type Upload = { originalname: string; buffer: Buffer };

function label(value: unknown, title: string) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new HttpError(400, 'Укажите ' + title + ' (до 100 символов).');
  }
  return value.trim();
}

function summary(p: AdminSupplierPalette): SupplierPaletteSummary {
  return {id:p.id,name:p.name,supplier:p.supplier,colorCount:p.colorCount};
}

function permitted(p: AdminSupplierPalette, productId: string, optionId?: string) {
  return p.active && (!p.scope.length || p.scope.some(s=>s.productId===productId && (s.optionId===undefined || s.optionId===optionId)));
}

function notFound() {
  return new HttpError(404, 'Палитра не найдена.');
}

export class SupplierPalettes {
  constructor(private db: Db) {}

  // Каталожные метаданные отделены от цветов, а спектры — от экранных образцов.
  // Список не читает ни одного массива измерений или цветов.
  listAdmin(): AdminSupplierPalette[] {
    const raw=this.db.getSetting(MANIFEST_KEY);
    return raw ? JSON.parse(raw) as AdminSupplierPalette[] : [];
  }

  private colors(id: string): SupplierPaletteColor[] {
    const raw=this.db.getSetting(publicKey(id));
    if (!raw) throw notFound();
    return JSON.parse(raw) as SupplierPaletteColor[];
  }

  list(productId: string, optionId?: string): SupplierPaletteSummary[] {
    return this.listAdmin().filter(p=>permitted(p,productId,optionId)).map(summary);
  }

  detail(id: string, productId: string, optionId?: string): SupplierPaletteDetail {
    if (!isUuid(id)) throw notFound();
    const p=this.listAdmin().find(p=>p.id===id && permitted(p,productId,optionId));
    if (!p) throw notFound();
    return {...summary(p),colors:this.colors(p.id)};
  }

  detailAdmin(id: string): AdminSupplierPalette & SupplierPaletteDetail {
    if (!isUuid(id)) throw notFound();
    const p=this.listAdmin().find(p=>p.id===id);
    if (!p) throw notFound();
    return {...p,colors:this.colors(p.id)};
  }

  create(rawName: unknown, rawSupplier: unknown, file?: Upload): AdminSupplierPalette {
    const name=label(rawName,'название палитры'), supplier=label(rawSupplier,'название поставщика');
    const all=this.listAdmin();
    if (all.length>=MAX_PALETTES) throw new HttpError(400, 'Достигнут лимит: 50 палитр поставщиков.');
    if (!file || !/\.colors$/i.test(file.originalname) || !Buffer.isBuffer(file.buffer) || file.buffer.length>PALETTE_FILE_LIMIT) {
      throw new HttpError(400,'Выберите файл ColorExpert .colors размером до 3 МБ.');
    }
    const imported=parseColorExpert(file.buffer);
    if (all.reduce((total,p)=>total+p.colorCount,0)+imported.length>MAX_TOTAL_COLORS) {
      throw new HttpError(400,'Достигнут общий лимит: 20 000 цветов поставщиков.');
    }
    const id=uuid(), at=nowIso();
    const palette:AdminSupplierPalette={id,name,supplier,colorCount:imported.length,active:true,scope:[],createdAt:at,updatedAt:at};
    const measured=imported.map(c=>({...c,id:uuid()}));
    const colors:SupplierPaletteColor[]=measured.map(({id,code,hex})=>({id,code,hex}));
    this.db.db.transaction(()=>{
      this.db.setSetting(publicKey(id),JSON.stringify(colors));
      this.db.setSetting(measurementsKey(id),JSON.stringify(measured));
      this.db.setSetting(MANIFEST_KEY,JSON.stringify([...all,palette]));
    })();
    return palette;
  }

  private scope(raw: unknown): SupplierPaletteScope[] {
    if (!Array.isArray(raw) || raw.length>MAX_SCOPE) throw new HttpError(400,'Выберите до 200 изделий или вариантов палитры.');
    const seen=new Set<string>(), result:SupplierPaletteScope[]=[];
    for (const target of raw) {
      if (!target || typeof target!=='object' || Array.isArray(target) ||
          typeof target.productId!=='string' || !TARGET_ID.test(target.productId) ||
          (target.optionId!==undefined && (typeof target.optionId!=='string' || !TARGET_ID.test(target.optionId)))) {
        throw new HttpError(400,'Некорректная привязка палитры к изделию или варианту.');
      }
      const product=this.db.getProduct(target.productId);
      if (!product) throw new HttpError(400,'Изделие для привязки палитры не найдено.');
      const optionId=target.optionId as string|undefined;
      if (optionId!==undefined && !product.options?.some(o=>o.id===optionId) &&
          !this.db.getPublished(product.id)?.options?.some(o=>o.id===optionId)) {
        throw new HttpError(400,'Вариант для привязки палитры не найден.');
      }
      const key=product.id+'\0'+(optionId??'');
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(optionId===undefined?{productId:product.id}:{productId:product.id,optionId});
    }
    return result;
  }

  update(id: string, raw: unknown): AdminSupplierPalette {
    if (!isUuid(id)) throw notFound();
    const all=this.listAdmin(), p=all.find(p=>p.id===id);
    if (!p) throw notFound();
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) throw new HttpError(400,'Некорректные настройки палитры.');
    const allowed=['name','supplier','active','scope'];
    if (Object.keys(raw).some(k=>!allowed.includes(k))) throw new HttpError(400,'Изменить можно только название, поставщика, доступность или привязку палитры.');
    const input=raw as Record<string,unknown>;
    if (input.name!==undefined) p.name=label(input.name,'название палитры');
    if (input.supplier!==undefined) p.supplier=label(input.supplier,'название поставщика');
    if (input.active!==undefined) {
      if (typeof input.active!=='boolean') throw new HttpError(400,'Некорректный статус палитры.');
      p.active=input.active;
    }
    if (input.scope!==undefined) p.scope=this.scope(input.scope);
    p.updatedAt=nowIso();
    this.db.setSetting(MANIFEST_KEY,JSON.stringify(all));
    return p;
  }

  /** Клиент передаёт идентификаторы; артикул, поставщик и HEX берём из каталога.
   * Старый снимок остаётся неизменным при повторном сохранении того же цвета. */
  normalize(raw:unknown, productId:string, optionId:string|undefined, color:string, existing?:Project): SupplierColorSelection|undefined {
    if (raw===undefined || raw===null) return undefined;
    if (typeof raw!=='object' || Array.isArray(raw)) throw new HttpError(400,'Выберите цвет из доступной палитры поставщика.');
    const ref=raw as Partial<SupplierColorSelection>;
    if (!isUuid(ref.paletteId) || !isUuid(ref.colorId)) throw new HttpError(400,'Выберите цвет из доступной палитры поставщика.');
    const old=existing?.supplierColor;
    if (old && old.paletteId===ref.paletteId && old.colorId===ref.colorId &&
        existing.productId===productId && existing.optionId===optionId &&
        existing.color.toLowerCase()===color && old.hex.toLowerCase()===color) {
      return old;
    }
    const p=this.listAdmin().find(p=>p.id===ref.paletteId && permitted(p,productId,optionId));
    if (!p) throw new HttpError(400,'Палитра поставщика больше недоступна для выбранного изделия.');
    const selected=this.colors(p.id).find(c=>c.id===ref.colorId);
    if (!selected || selected.hex.toLowerCase()!==color) throw new HttpError(400,'Цвет не соответствует выбранному образцу поставщика.');
    return {paletteId:p.id,colorId:selected.id,supplier:p.supplier,paletteName:p.name,code:selected.code,hex:selected.hex};
  }
}
