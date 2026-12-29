import crypto from 'node:crypto';
import type { ColorOption, GlbBinding, Layer, MeshRole, Piece, Pricing, Product, SizeOption } from '../../shared/types';
import { gridProblem, sizedProduct } from '../../shared/sizing';
import { printSafeZone } from '../../shared/printSafeZone';
import { isDarkColor } from '../../shared/colors';
import { FIXED_SIZE, isApparel, productMode, sizeMode, printPricingMode, printTechniqueName, effectiveSafeMargin, quotePriceIncludesPrint } from '../../shared/productMode';
import { scopedEffectCompatibility, screenEffectChoice, type ScreenPrintingSettings, type ScreenTechnology } from '../../shared/screenSettings';
import { normalizedColorEffects, type ScreenColorEffect } from '../../shared/screenColorEffects';
import { HttpError } from './guards';
import { normalizedMeshLabel } from '../../shared/meshDisplayName';
import { optionVisualProblems, validGarmentTierStarts, validRow, optionProblem } from '../../shared/productOptions';

export const HEX = /^#[0-9a-f]{6}$/i;
export const num = (v: unknown, min: number, max: number, def: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
export const str = (v: unknown, max: number, def = ''): string => (typeof v === 'string' ? v.trim().slice(0, max) : def);
export const uuid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

/** Strict application settings. Never accept client-side prices or inferred inks. */
export function sanitizeLayerApplication(raw: unknown, settings:ScreenPrintingSettings,
  previous?: Layer['application']):NonNullable<Layer['application']> {
  const invalid=()=>new HttpError(400,'Проверьте технологию нанесения принта.');
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw invalid();
  const value=raw as Record<string,unknown>;
  if(value.technique==='dtf') {
    if(Object.keys(value).some(k=>k!=='technique'))throw invalid();
    return {technique:'dtf'};
  }
  if(value.technique!=='screen'||Object.keys(value).some(k=>!['technique','technology','effects','colorEffects'].includes(k)))throw invalid();
  const technology=value.technology as ScreenTechnology;
  const old=previous?.technique==='screen'?previous:undefined;
  if(!['plastisol','water','discharge'].includes(technology)||
    (!settings.technologies.some(t=>t.enabled&&t.id===technology)&&old?.technology!==technology))
    throw new HttpError(400,'Краска для этого принта недоступна.');
  const effects=value.effects===undefined?[]:value.effects;
  if(!Array.isArray(effects)||effects.length>16||new Set(effects).size!==effects.length||effects.some(e=>
    typeof e!=='string'||e.length>64||(!screenEffectChoice(settings,e)?.enabled&&!old?.effects?.includes(e))))
    throw new HttpError(400,'Проверьте спецэффекты принта.');
  const sorted=(effects as string[]).slice().sort();
  // An omitted field from an older client must not erase a saved selective
  // treatment. The current client explicitly sends [] when removing them.
  const requested=value.colorEffects===undefined?(old?.colorEffects??[]):value.colorEffects;
  const invalidScoped=()=>new HttpError(400,'Проверьте спецэффекты выбранных цветов.');
  if(!Array.isArray(requested)||requested.length>16)throw invalidScoped();
  let targetCount=0;
  const parsed:ScreenColorEffect[]=[];
  for(const entry of requested){
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||
      Object.keys(entry).some(k=>!['effectId','mode','colors'].includes(k))||
      typeof entry.effectId!=='string'||!entry.effectId||entry.effectId.length>64||
      !['modify','replace','overlay'].includes(entry.mode))throw invalidScoped();
    let colors:string[]|undefined;
    if(entry.colors!==undefined){
      if(!Array.isArray(entry.colors)||!entry.colors.length||entry.colors.length>32||entry.colors.some((c:unknown)=>typeof c!=='string'||!HEX.test(c)))throw invalidScoped();
      colors=entry.colors.map((c:string)=>c.toLowerCase());
      targetCount+=colors!.length;
      if(new Set(colors).size!==colors!.length||targetCount>128)throw invalidScoped();
    }
    parsed.push({effectId:entry.effectId,mode:entry.mode,...(colors?{colors}:{})});
  }
  const scoped=normalizedColorEffects(parsed),oldScoped=normalizedColorEffects(old?.colorEffects);
  const unchanged=old?.technology===technology&&JSON.stringify([...(old.effects??[])].sort())===JSON.stringify(sorted)&&JSON.stringify(oldScoped)===JSON.stringify(scoped);
  // Reject unknown IDs in new selections. Historical disabled/removed
  // choices remain openable for correction, just as their legacy equivalents.
  if(!unchanged&&scoped.some(e=>!screenEffectChoice(settings,e.effectId)?.enabled))throw invalidScoped();
  const conflict=scopedEffectCompatibility(settings,technology,sorted,scoped);
  if(conflict&&!unchanged)throw new HttpError(422,conflict);
  return {technique:'screen',technology,...(sorted.length?{effects:sorted}:{}),...(scoped.length?{colorEffects:scoped}:{})};
}

export function sanitizeColors(raw: unknown): ColorOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ColorOption[] = [];
  for (const c of raw.slice(0, 40) as any[]) {
    if (!HEX.test(c?.hex ?? '')) continue;
    const hex = String(c.hex).toLowerCase();
    if (seen.has(hex)) continue;
    seen.add(hex);
    out.push({ name: str(c.name, 40) || hex, hex, dark: typeof c.dark === 'boolean' ? c.dark : isDarkColor(hex) });
  }
  return out;
}

export function sanitizeSizes(raw: unknown): SizeOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SizeOption[] = [];
  for (const s of raw.slice(0, 30) as any[]) {
    const name = str(s?.name, 20);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, sleeveCm:s.sleeveCm == null ? undefined : num(s.sleeveCm,0.1,1000,1), widthCm: s.widthCm == null ? undefined : num(s.widthCm,0.1,1000,1),
      lengthCm: s.lengthCm == null ? undefined : num(s.lengthCm,0.1,1000,1), scale: Math.round(num(s?.scale, 0.3, 3, 1) * 1000) / 1000 });
  }
  return out;
}

export function sanitizeNames(raw: unknown, max = 30): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((s) => str(s, 60)).filter(Boolean))].slice(0, max);
}

/** Проверяем только переданные настройки: отсутствие полей совместимо со старыми клиентами и снимками. */
export function productModeProblem(raw: Record<string, unknown>): string | undefined {
  if (raw.productMode !== undefined && !['apparel','flat','volume'].includes(raw.productMode as string)) return 'Проверьте тип изделия.';
  if (raw.sizeMode !== undefined && !['apparel','dimensions','fixed'].includes(raw.sizeMode as string)) return 'Проверьте режим размеров.';
  if (raw.printPricing !== undefined && !['dtf','quote'].includes(raw.printPricing as string)) return 'Проверьте режим расчёта нанесения.';
  if (raw.quotePriceIncludesPrint !== undefined && typeof raw.quotePriceIncludesPrint!=='boolean') return 'Проверьте настройку цены с нанесением.';
  if (raw.printTechnique !== undefined && (typeof raw.printTechnique !== 'string' || raw.printTechnique.trim().length > 60 || /[\x00-\x1f\x7f]/.test(raw.printTechnique))) return 'Название технологии должно содержать не более 60 символов без управляющих символов.';
  if (raw.screenPrinting !== undefined) {
    const screen=raw.screenPrinting;
    if (!screen || typeof screen!=='object' || Array.isArray(screen) || Object.keys(screen).some(k=>!['enabled','hoodie'].includes(k)) ||
       Object.values(screen).some(v=>typeof v!=='boolean')) return 'Проверьте настройки шелкографии изделия.';
  }
  if (raw.printMarginMm !== undefined && (typeof raw.printMarginMm !== 'number' || !Number.isInteger(raw.printMarginMm) || raw.printMarginMm < 0 || raw.printMarginMm > 50)) return 'Безопасный отступ должен быть целым числом от 0 до 50 мм.';
}

/** Что мешает опубликовать изделие. Пустой список — можно. */
export function publishProblems(p: Product, pricing: Pricing, publishing=false): string[] {
  const out: string[] = optionVisualProblems(p);
  if(p.quotePriceIncludesPrint!==undefined && (typeof p.quotePriceIncludesPrint!=='boolean'||p.quotePriceIncludesPrint===true&&!quotePriceIncludesPrint(p)))
    out.push('Цена с нанесением доступна для изделий, кроме одежды, в режиме расчёта нанесения по запросу.');
  if(p.garmentTierStarts!==undefined){
    if(!validGarmentTierStarts(p.garmentTierStarts))out.push('Проверьте границы тиражных диапазонов.');
    else if((p.garmentRates!==undefined&&!validRow(p.garmentRates,p.garmentTierStarts))||optionProblem(p.options??[],p.garmentTierStarts))
      out.push('Проверьте цены по тиражным диапазонам.');
  }
  if (!p.glbUrl) out.push('Не загружена 3D-модель GLB.');
  if (!p.pieces.length) out.push('Нет деталей.');
  else if (!p.pieces.some((x) => x.printable !== false)) out.push('Нет деталей, на которые можно печатать.');
  for (const piece of p.pieces) {
    if (!isApparel(p) && ![piece.width,piece.height].every(n=>Number.isFinite(n) && n>=1 && n<=3000)) out.push(`Проверьте габариты зоны «${piece.name}»: от 1 до 3000 мм.`);
    if (isApparel(p) && (piece.side === 'front' || piece.side === 'back')) {
      if (piece.centerlineX === undefined) out.push(`Для детали «${piece.name}» не задана центральная линия.`);
      if (piece.necklineY === undefined) out.push(`Для детали «${piece.name}» не задана контрольная линия горловины.`);
    }
  }
  if (!p.colors.length && !p.options?.length) out.push('Не задано ни одного цвета.');
  if (!p.sizes.length) out.push('Не задано ни одного размера.');
  if (sizeMode(p)==='fixed') {
    if (p.sizes.length!==1 || p.sizes[0]?.name!==FIXED_SIZE || p.sizes[0]?.scale!==1) out.push('Для изделия без размерной сетки необходим один внутренний размер.');
  } else if (p.baseSize || sizeMode(p)==='dimensions') {
    const base=p.sizes.find(s=>s.name===p.baseSize);
    const problem=base ? gridProblem(p,base,true) : 'Выберите базовый размер.';
    if (problem) out.push(problem);
  }
  if (isApparel(p) && printPricingMode(p)==='dtf') {
    if (!p.techniques.length) out.push('Не выбрано ни одной техники печати.');
    for (const t of p.techniques) if (!pricing.techniques.some((x) => x.name === t)) out.push(`Техники «${t}» нет в прайсе.`);
  }
  if (isApparel(p) && !pricing.fabrics.some((f) => f.name === p.fabric)) out.push(`Ткани «${p.fabric}» нет в прайсе.`);
  // Вычисляем реальные отступы только перед публикацией/импортом опубликованного снимка,
  // не повторяем Clipper для каждого загружаемого списка черновиков.
  if(publishing && !out.length && !isApparel(p)) {
    const margin=effectiveSafeMargin(p,0);
    if(margin>0) outer: for(const size of p.sizes) {
      for(const zone of sizedProduct(p,size.name).pieces) if(zone.printable!==false) {
        if(zone.width<=margin*2 || zone.height<=margin*2 || !printSafeZone(zone.contour,margin).inner.length) {
          const label=sizeMode(p)==='fixed'?'':` для габарита «${size.name}»`;
          out.push(`Безопасный отступ полностью перекрывает зону «${zone.name}»${label}. Уменьшите отступ или увеличьте зону.`);
          break outer;
        }
      }
    }
  }
  return out;
}

/** Содержимое, которое видит клиент: по нему понимаем, есть ли у рабочей копии неопубликованные правки. */
export const contentKey = (p: Product) => JSON.stringify([p.name, p.kind, p.baseSize, p.garmentRates, p.options, p.sewingMinimum, p.description ?? '', p.pieces, p.colors, p.sizes, p.techniques, p.fabric, p.glbUrl, p.glbBindings ?? [], p.glbRotateY ?? 0,p.textile,p.meshTextiles??[],productMode(p),sizeMode(p),printPricingMode(p),printTechniqueName(p),isApparel(p)?undefined:p.printMarginMm??0,p.screenPrinting??undefined,p.garmentTierStarts??undefined,quotePriceIncludesPrint(p)]);

const ROLES: MeshRole[] = ['print', 'fabric', 'static', 'hidden'];

/** Привязки мешей из админки: только известные роли и существующие детали. */
export function sanitizeBindings(raw: unknown, pieces: Piece[]): GlbBinding[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: GlbBinding[] = [];
  for (const b of raw.slice(0, 300) as any[]) {
    const mesh = str(b?.mesh, 120);
    if (!mesh || seen.has(mesh)) continue;
    seen.add(mesh);
    let role: MeshRole = ROLES.includes(b?.role) ? b.role : 'fabric';
    const pieceId = pieces.some((p) => p.id === b?.pieceId) ? String(b.pieceId) : undefined;
    if (role === 'print' && !pieceId) role = 'fabric';
    const item: GlbBinding = { mesh, role };
    const label = normalizedMeshLabel(b.label);
    if (label) item.label = label;
    if (role === 'print') {
      item.pieceId = pieceId;
      if (b.flipU === true) item.flipU = true;
      if (b.flipV === true) item.flipV = true;
      if ([90, 180, 270].includes(Number(b.rotate))) item.rotate = Number(b.rotate) as 90 | 180 | 270;
    }
    out.push(item);
  }
  return out;
}
