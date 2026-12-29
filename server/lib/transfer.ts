import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Pattern, Pricing, Product } from '../../shared/types';
import { defaultBranding, type Branding } from '../../shared/branding';
import { parseNotice, type Notice } from '../../shared/notice';
import { parsePricing } from '../../shared/pricing';
import { validRates } from '../../shared/dtf';
import { validGarmentTierStarts, optionProblem, optionVisualProblems, validMinimum, validRow } from '../../shared/productOptions';
import { getBranding, prepareBranding } from './branding';
import { HttpError } from './guards';
import type { Db } from './db';
import { nowIso, uuid, publishProblems, productModeProblem, HEX } from './sanitize';
import { sizeMode, FIXED_SIZE, quotePriceIncludesPrint } from '../../shared/productMode';
import { normalizedMeshLabel } from '../../shared/meshDisplayName';
import { validateProductGlb } from './glb';
import { textileUrl, validTextile,validMeshTextiles,type Textile } from '../../shared/textile';

// CML: сигнатура, длина JSON (uint32 LE), JSON, исходные файлы по порядку, SHA-256.
// Нет распаковки путей из архива. Версия формата независима от версии приложения.
const magic = Buffer.from('CMLABS\r\n');
const MB = 1024 * 1024;
export const transferLimit = 256 * MB;
const tooLarge = () => new HttpError(413, 'Размер файла переноса превышает 256 МБ.');
const digest = (data: Buffer) => createHash('sha256').update(data).digest();
const id = /^[a-f0-9-]{36}$/i;
const model = /^\/uploads\/[a-f0-9-]{36}\.glb$/i;

interface Catalog {
  version: number;
  createdAt: string;
  products: { working: Product; published: Product | null }[];
  patterns: Pattern[];
  pricing: Pricing;
  branding: Branding;
  logo: string | null;
  pdfLogo: string | null;
  notice: Notice | null;
  files: { key: string; size: number }[];
}

export function exportCatalog(db: Db) {
  const products = db.listProducts().map(working => ({
    working, published: working.version ? db.getProductVersion(working.id,working.version) : null,
  }));
  const patterns = db.listPatterns().map(p => db.getPattern(p.id)!);
  const files = new Map<string,string>();
  for (const p of patterns) {
    if (!id.test(p.id)) throw new HttpError(422,'Некорректный идентификатор лекала.');
    files.set(p.id, path.join(db.patternsDir, p.id + '.svg'));
  }
  for (const pair of products) for (const p of [pair.working, pair.published]) {
    for (const t of [p?.textile,...(p?.meshTextiles??[]).map(item=>item.textile)]) {
      const image=t?.image;
      if (image && textileUrl.test(image)) files.set(image,path.join(db.uploadsDir,path.basename(image)));
    }
    if (!p?.glbUrl) continue;
    if (!model.test(p.glbUrl)) throw new HttpError(422,'Проверьте модель изделия «'+p.name+'».');
    files.set(p.glbUrl, path.join(db.uploadsDir, path.basename(p.glbUrl)));
  }
  const catalog: Catalog = {
    version: 1, createdAt: nowIso(), products, patterns, pricing: db.getPricing(),
    branding: getBranding(db), logo: db.getSetting('branding-logo'), pdfLogo: db.getSetting('pdf-logo'),
    notice: db.getNotice(), files: [],
  };
  let total = magic.length + 4 + 32;
  for (const [key, file] of files) {
    if (!fs.existsSync(file)) throw new HttpError(422, 'Не найден исходный файл '+path.basename(file)+'. Восстановите его перед экспортом.');
    const size = fs.statSync(file).size;
    catalog.files.push({key,size});
    total += size;
  }
  const json = Buffer.from(JSON.stringify(catalog));
  total += json.length;
  if (total > transferLimit) throw tooLarge();
  const out = Buffer.alloc(total);
  magic.copy(out);
  out.writeUInt32LE(json.length,magic.length);
  let pos = magic.length + 4 + json.copy(out,magic.length+4);
  for (const {key,size} of catalog.files) {
    const fd = fs.openSync(files.get(key)!, 'r');
    try {
      if (fs.readSync(fd,out,pos,size,null) !== size) throw new HttpError(422,'Не удалось прочитать файл каталога.');
    } finally { fs.closeSync(fd); }
    pos += size;
  }
  digest(out.subarray(0,pos)).copy(out,pos);
  return out;
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new HttpError(422,'Файл переноса повреждён или содержит некорректные данные.');
}

function validatePieces(p: Pattern | Product) {
  check(Array.isArray(p.pieces));
  for (const part of p.pieces) {
    check(typeof part.name === 'string' && Number.isFinite(part.width) && part.width > 0 &&
      Number.isFinite(part.height) && part.height > 0 && Array.isArray(part.contour) && part.contour.length >= 3);
    for (const pt of part.contour) check(Array.isArray(pt) && pt.length === 2 && pt.every(Number.isFinite));
  }
}

function unpack(data: Buffer) {
  check(data.length >= 44 && data.subarray(0,magic.length).equals(magic));
  const end = data.length-32;
  check(digest(data.subarray(0,end)).equals(data.subarray(end)));
  const start = magic.length+4;
  let pos = start+data.readUInt32LE(magic.length);
  check(pos <= end);
  const c: Catalog = JSON.parse(data.toString('utf8',start,pos));
  if (c.version !== 1) throw new HttpError(422,'Версия файла не поддерживается. Обновите конструктор.');
  check(Number.isFinite(Date.parse(c.createdAt)) && Array.isArray(c.files) && Array.isArray(c.products) && Array.isArray(c.patterns));
  const files = new Map<string,Buffer>();
  for (const {key,size} of c.files) {
    check(typeof key === 'string' && !files.has(key) && Number.isSafeInteger(size) && size > 0 && pos+size <= end);
    const bytes = data.subarray(pos,pos+size);
    if (textileUrl.test(key)) {
      check(size<=4*MB && size>3 && bytes.readUInt16BE()===0xffd8 && bytes.readUInt16BE(size-2)===0xffd9);
    } else if (model.test(key)) {
      check(size >= 12 && size <= 50*MB && bytes.toString('ascii',0,4)==='glTF' &&
        bytes.readUInt32LE(4)===2 && bytes.readUInt32LE(8)===size);
    } else {
      check(id.test(key) && size <= 20*MB && /<svg[\s>]/i.test(bytes.toString('utf8')));
    }
    files.set(key,bytes);
    pos += size;
  }
  check(pos===end);
  const patterns = new Set<string>(), models = new Set<string>(), products = new Set<string>(), textures=new Set<string>();
  for (const p of c.patterns) {
    check(id.test(p.id) && files.has(p.id) && !patterns.has(p.id) && typeof p.originalName==='string' &&
      Number.isFinite(p.mmPerUnit) && p.mmPerUnit>0 && Array.isArray(p.warnings));
    validatePieces(p);
    patterns.add(p.id);
  }
  for (const {working, published} of c.products) {
    check(id.test(working.id) && !products.has(working.id) &&
      (working.status==='draft' || (working.status==='published' && published)));
    products.add(working.id);
    for (const p of published ? [working,published] : [working]) {
      check(p.id===working.id && typeof p.name==='string' && (p.patternId==='' || patterns.has(p.patternId)));
      if (p.glbUrl !== undefined) {
        check(model.test(p.glbUrl) && files.has(p.glbUrl));
        models.add(p.glbUrl);
      }
      if (p.textile!==undefined) check(validTextile(p.textile));
      if (p.meshTextiles!==undefined) check(validMeshTextiles(p.meshTextiles));
      for (const t of [p.textile,...(p.meshTextiles??[]).map(item=>item.textile)]) {
        if (t?.image) {
          check(files.has(t.image));
          textures.add(t.image);
        }
      }
      validatePieces(p);
      check(p.pieces.every(x=>typeof x.id==='string' && typeof x.glbKey==='string' && ['front','back','left','right','other'].includes(x.side)));
      check(Array.isArray(p.sizes) && p.sizes.every(s=>typeof s.name==='string' && Number.isFinite(s.scale) && s.scale>0));
      check(!productModeProblem(p as unknown as Record<string,unknown>));
      check(p.quotePriceIncludesPrint!==true||quotePriceIncludesPrint(p));
      if (sizeMode(p)==='fixed') check(p.sizes.length===1 && p.sizes[0]?.name===FIXED_SIZE && p.sizes[0]?.scale===1);
      if (sizeMode(p)==='dimensions') {
        check(p.sizes.length>0 && p.sizes.length<=30 && new Set(p.sizes.map(s=>s.name)).size===p.sizes.length);
        for (const row of p.sizes) {
          check(row.sleeveCm===undefined);
          for (const value of [row.widthCm,row.lengthCm]) check(value===undefined || (typeof value==='number' && Number.isFinite(value) && value>=.1 && value<=1000));
        }
      }
      check(Array.isArray(p.colors) && p.colors.every(x=>HEX.test(x.hex)) && typeof p.fabric==='string' &&
        Array.isArray(p.techniques) && p.techniques.every(t=>typeof t==='string'));
      check((p.garmentTierStarts===undefined||validGarmentTierStarts(p.garmentTierStarts)) && !optionProblem(p.options ?? [],p.garmentTierStarts) && !optionVisualProblems(p,false).length && validMinimum(p.sewingMinimum) && (!p.garmentRates || validRow(p.garmentRates,p.garmentTierStarts)));
      check(p.glbBindings===undefined || (Array.isArray(p.glbBindings) && p.glbBindings.every(b=>b && typeof b.mesh==='string' &&
        (b.label===undefined || typeof b.label==='string' && normalizedMeshLabel(b.label)===b.label && !!b.label))));
      if(p===published&&p.options?.some(o=>o.colorways))check(!optionVisualProblems(p).length);
    }
  }
  check(files.size===patterns.size+models.size+textures.size);
  check(c.pricing.fabrics.length<=40 && c.pricing.techniques.length<=40 && c.pricing.formTiers.length<=10);
  const parsed = parsePricing(c.pricing);
  check(parsed.ok && validRates(parsed.pricing.dtf));
  c.pricing = parsed.pricing;
  c.notice = c.notice===null ? null : parseNotice(c.notice);
  return {c,files,models,textures};
}

export async function importCatalog(db:Db, data:Buffer, options:Record<string,string>) {
  let parsed;
  try { parsed = unpack(data); }
  catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(422,'Не удалось прочитать каталог. Проверьте файл переноса.');
  }
  const {c,files,models} = parsed;
  check(c.branding && typeof c.branding.appearance==='string');
  const applyBranding = await prepareBranding(db,{
    title:c.branding.title, subtitle:c.branding.subtitle, appearance:c.branding.appearance,
    feedbackUrl:c.branding.feedbackUrl ?? '',
    offerUrl:c.branding.offerUrl ?? '',
    ...(Object.hasOwn(c.branding,'privacyPolicyUrl')?{privacyPolicyUrl:c.branding.privacyPolicyUrl}:{}),
    ...(Object.hasOwn(c.branding,'lighting3d')?{lighting3d:c.branding.lighting3d}:{}),
    safeMarginMm:c.branding.safeMarginMm ?? defaultBranding.safeMarginMm,
    safeZoneColor:c.branding.safeZoneColor ?? defaultBranding.safeZoneColor,
    safeZoneMessage:c.branding.safeZoneMessage ?? defaultBranding.safeZoneMessage,
    safeZoneSeconds:c.branding.safeZoneSeconds ?? defaultBranding.safeZoneSeconds,
    removeLogo:!c.logo, resetPdfLogo:!c.pdfLogo,
  },c.logo ? Buffer.from(c.logo,'base64'):undefined,c.pdfLogo ? Buffer.from(c.pdfLogo,'base64'):undefined);
  const summary = { createdAt:c.createdAt, products:c.products.length, patterns:c.patterns.length, models:models.size,
    published:c.products.filter(p=>p.working.status==='published').length, title:c.branding.title, notice:!!c.notice };
  if (options.action==='preview') return summary;
  check(options.action==='import');
  const pricing = db.getPricing();
  const next = options.pricing==='true' ? {...c.pricing, garments:pricing.garments} : pricing;
  // Сохраняем позиции, необходимые уже имеющимся изделиям и новым копиям.
  const other = options.pricing==='true' ? pricing : c.pricing;
  for (const f of other.fabrics) if (!next.fabrics.some(x=>x.name===f.name)) next.fabrics.push(f);
  for (const t of other.techniques) if (!next.techniques.some(x=>x.name===t.name)) next.techniques.push(t);
  if (next.techniques.length>40 || next.fabrics.length>40)
    throw new HttpError(422,'В объединённом прайсе больше 40 тканей или техник. Сократите список перед импортом.');
  const created:string[] = [];
  function write(file:string, key:string) {
    const fd = fs.openSync(file,'wx');
    created.push(file);
    try { fs.writeFileSync(fd,files.get(key)!); } finally { fs.closeSync(fd); }
  }
  try {
    db.db.transaction(()=>{
      const keys = new Map<string,string>();
      const time = nowIso();
      for (const p of c.patterns) {
        const key = uuid();
        keys.set(p.id,key);
        write(path.join(db.patternsDir,key+'.svg'),p.id);
        db.insertPattern({...p,id:key,createdAt:time});
      }
      for (const url of [...models,...parsed.textures]) {
        const file = uuid()+(models.has(url)?'.glb':'.jpg');
        keys.set(url,'/uploads/'+file);
        write(path.join(db.uploadsDir,file),url);
      }
      const order=db.listProducts().map(p=>p.id);
      const copyTextile=(t:Textile)=>t.image?{...t,image:keys.get(t.image)}:t;
      for (const {working,published} of c.products) {
        const key = uuid();
        order.push(key);
        const copy = (p:Product):Product => ({...p,id:key,patternId:keys.get(p.patternId) ?? '',
          textile:p.textile?copyTextile(p.textile):undefined,
          meshTextiles:p.meshTextiles?.map(m=>({mesh:m.mesh,textile:m.textile?copyTextile(m.textile):null})),
          glbUrl:p.glbUrl ? keys.get(p.glbUrl) : undefined,createdAt:time,updatedAt:time,status:'draft',version:0});
        const item = copy(working);
        const row = c.pricing.garments?.[working.id];
        if (row) (next.garments ??= {})[key] = row;
        db.insertProduct(item);
        if (published) {
          const snapshot = copy(published);
          const issues = publishProblems(snapshot,next,true);
          if (!issues.length) issues.push(...validateProductGlb(path.join(db.uploadsDir,path.basename(snapshot.glbUrl!)),snapshot));
          if (issues.length) throw new HttpError(422,'Проверьте опубликованное изделие «'+snapshot.name+'».',issues);
          const saved = db.publishProduct(snapshot,time);
          db.saveProduct({...item,version:saved.version,status:options.publish==='true' ? working.status:'draft'});
        }
      }
      if(c.products.length) db.setSetting('product-order',JSON.stringify(order));
      db.setPricing(next);
      if (options.settings==='true') {
        applyBranding();
        db.setNotice(c.notice);
      }
    })();
  } catch (e) {
    for (const f of created) fs.rmSync(f,{force:true});
    throw e;
  }
  return summary;
}
