import type { Product, ProductOption, ProductOptionVisual, Pricing, Project } from './types';
import { legacyGarmentTier, validRub } from './dtf';
import { isApparel, productMode } from './productMode';
import { isDarkColor } from './colors';

export const DEFAULT_GARMENT_TIER_STARTS = [1,26,101,301] as const;
export const MAX_GARMENT_TIERS=12;
export const MAX_GARMENT_QTY=100000;
export function validGarmentTierStarts(value:unknown):value is number[] {
  return Array.isArray(value) && value.length>=1 && value.length<=MAX_GARMENT_TIERS &&
    value[0]===1 && value.every((n,i)=>Number.isInteger(n) && n>=1 && n<=MAX_GARMENT_QTY && (!i||n>value[i-1]));
}
export function garmentRangeLabels(starts:readonly number[]=DEFAULT_GARMENT_TIER_STARTS):string[] {
  return starts.map((start,i)=>Number.isInteger(start)&&start>=1 &&
    (i===starts.length-1||Number.isInteger(starts[i+1])&&starts[i+1]>start)
    ? i===starts.length-1 ? start+'+' : start===starts[i+1]-1 ? String(start) : start+'–'+(starts[i+1]-1)
    : '—');
}
export const garmentRanges = garmentRangeLabels();
export const emptyRates = (starts:readonly number[]=DEFAULT_GARMENT_TIER_STARTS) => starts.map(():number|null=>null);

export function validRow(row:unknown,starts:readonly number[]=DEFAULT_GARMENT_TIER_STARTS):row is ProductOption['rates'] {
  return Array.isArray(row) && row.length===starts.length && row.every(n=>n===null || validRub(n));
}

export function validMinimum(n:unknown) {
  return n==null || (typeof n==='number' && Number.isInteger(n) && n>=1 && n<=100000);
}

const hex=(s:unknown):s is string=>typeof s==='string' && /^#[0-9a-f]{6}$/i.test(s);
const meshKey=(s:unknown):s is string=>typeof s==='string' && s.trim()===s && !!s.length && s.length<=120 && !/[\x00-\x1f\x7f]/.test(s);
const record=(o:unknown):o is Record<string,unknown>=>!!o && typeof o==='object' && !Array.isArray(o);
const known=(o:Record<string,unknown>,keys:string[])=>Object.keys(o).every(k=>keys.includes(k));

/** Structural validation at every untrusted catalogue boundary. */
export function validOptionVisual(value:unknown):value is ProductOptionVisual {
  if(!record(value)||!known(value,['fixedColor','meshColors','menuColorMeshKey','glitter','heatReveal']))return false;
  if(value.fixedColor!==undefined&&!hex(value.fixedColor))return false;
  const colors=value.meshColors;
  if(colors!==undefined){
    if(!Array.isArray(colors)||colors.length>100||colors.some(c=>!record(c)||!known(c,['meshKey','color'])||!meshKey(c.meshKey)||!hex(c.color)))return false;
    if(new Set(colors.map(c=>c.meshKey)).size!==colors.length)return false;
  }
  const glitter=value.glitter;
  if(glitter!==undefined){
    if(!record(glitter)||!known(glitter,['meshKeys','color'])||!hex(glitter.color)||!Array.isArray(glitter.meshKeys)||
      !glitter.meshKeys.length||glitter.meshKeys.length>100||!glitter.meshKeys.every(meshKey)||new Set(glitter.meshKeys).size!==glitter.meshKeys.length)return false;
  }
  // An indicator is a reference to a configured part, not a second color.
  if(value.menuColorMeshKey!==undefined&&(!meshKey(value.menuColorMeshKey)||
      !(Array.isArray(colors)&&colors.some(c=>c.meshKey===value.menuColorMeshKey))&&
      !(glitter&&Array.isArray(glitter.meshKeys)&&glitter.meshKeys.includes(value.menuColorMeshKey))))return false;
  const heat=value.heatReveal;
  if(heat!==undefined){
    if(!record(heat)||!known(heat,['meshKeys','coldColor','hotColor'])||!hex(heat.coldColor)||!hex(heat.hotColor)||
      heat.coldColor.toLowerCase()===heat.hotColor.toLowerCase()||!Array.isArray(heat.meshKeys)||!heat.meshKeys.length||
      heat.meshKeys.length>100||!heat.meshKeys.every(meshKey)||new Set(heat.meshKeys).size!==heat.meshKeys.length)return false;
    if(Array.isArray(colors)&&colors.some(c=>(heat.meshKeys as string[]).includes(c.meshKey)))return false;
    if(glitter&&Array.isArray(glitter.meshKeys)&&glitter.meshKeys.some(k=>(heat.meshKeys as string[]).includes(k)))return false;
    // The hot color is the base color of the permanent print. This also fixes
    // the 2D editor and exports to the printable (hot) state.
    if(!hex(value.fixedColor)||heat.hotColor.toLowerCase()!==value.fixedColor.toLowerCase())return false;
  }
  return true;
}

/** Canonicalize without retaining arbitrary fields. */
export function normalizedOptionVisual(value:ProductOptionVisual|undefined):ProductOptionVisual|undefined {
  if(!value)return undefined;
  const next:ProductOptionVisual={
    ...(value.fixedColor?{fixedColor:value.fixedColor.toLowerCase()}:{}),
    ...(value.meshColors?.length?{meshColors:value.meshColors.map(c=>({meshKey:c.meshKey,color:c.color.toLowerCase()}))}:{}),
    ...(value.menuColorMeshKey?{menuColorMeshKey:value.menuColorMeshKey}:{}),
    ...(value.glitter?{glitter:{meshKeys:[...value.glitter.meshKeys],color:value.glitter.color.toLowerCase()}}:{}),
    ...(value.heatReveal?{heatReveal:{meshKeys:[...value.heatReveal.meshKeys],coldColor:value.heatReveal.coldColor.toLowerCase(),hotColor:value.heatReveal.hotColor.toLowerCase()}}:{})
  };
  return Object.keys(next).length?next:undefined;
}

/** Binding-specific problems can be repaired in the draft; publication is strict. */
export function optionVisualProblems(p:Pick<Product,'productMode'|'options'|'glbBindings'>, checkBindings=true):string[] {
  const out:string[]=[];
  for(const o of p.options??[]){
    const v=o.visual;
    if(!v)continue;
    if(!validOptionVisual(v)){out.push('Проверьте внешний вид варианта «'+o.name+'».');continue;}
    if(productMode(p)!=='volume'){out.push('Настройки внешнего вида варианта доступны только для объёмных изделий.');continue;}
    if(!checkBindings)continue;
    const bindings=new Map((p.glbBindings??[]).map(b=>[b.mesh,b.role]));
    for(const c of v.meshColors??[]){
      const role=bindings.get(c.meshKey);
      if(role!=='fabric'&&role!=='static')out.push('Для цвета варианта «'+o.name+'» назначьте видимый меш без печати: '+c.meshKey+'.');
    }
    const glitter=v.glitter;
    if(glitter){
      for(const key of glitter.meshKeys) {
        const role=bindings.get(key);
        if(role!=='print'&&role!=='fabric'&&role!=='static')out.push('Для блёсток варианта «'+o.name+'» назначьте видимый меш: '+key+'.');
      }
      // A glitter print target and its printable base color must agree in the
      // 2D editor, preview and frozen production assets.
      if(glitter.meshKeys.some(k=>bindings.get(k)==='print')&&v.fixedColor?.toLowerCase()!==glitter.color.toLowerCase())
        out.push('Для печатной части с блёстками варианта «'+o.name+'» задайте цвет корпуса, совпадающий с цветом блёсток.');
    }
    const heat=v.heatReveal;
    if(heat){
      for(const key of heat.meshKeys)if(!bindings.has(key)||bindings.get(key)==='hidden')out.push('Для прогрева варианта «'+o.name+'» назначьте видимый меш: '+key+'.');
      if(!heat.meshKeys.some(k=>bindings.get(k)==='print'))out.push('Выберите печатную часть модели для прогрева варианта «'+o.name+'».');
    }
  }
  return out;
}

export function optionProblem(options:unknown,starts:readonly number[]=DEFAULT_GARMENT_TIER_STARTS):string | undefined {
  if (!Array.isArray(options) || options.length>50) return 'Допустимо до 50 вариантов изделия.';
  const ids=new Set<string>(), names=new Set<string>();
  const valid=(s:unknown,max:number):s is string=>typeof s==='string' && !!s.trim() && s.length<=max;
  for (const o of options) {
    if (!valid(o?.id,64) || ids.has(o.id) || !/^[a-z0-9-]+$/i.test(o.id)) return 'Проверьте идентификаторы вариантов.';
    ids.add(o.id);
    if (!valid(o.name,80) || names.has(o.name.trim().toLowerCase())) return 'Укажите уникальное название каждого варианта.';
    names.add(o.name.trim().toLowerCase());
    if (!validMinimum(o.sewingMinimum)) return 'Укажите целый минимальный тираж от 1 до 100 000 для «'+o.name+'».';
    if (!Array.isArray(o.colors) || o.colors.length>40 || o.colors.some((c:ProductOption['colors'][number])=>typeof c?.hex!=='string' || !/^#[0-9a-f]{6}$/i.test(c.hex)) ||
        new Set(o.colors.map((c:ProductOption['colors'][number])=>c.hex.toLowerCase())).size!==o.colors.length) return 'Проверьте складские цвета варианта «'+o.name+'». Значения HEX должны различаться.';
    if (o.visual!==undefined&&!validOptionVisual(o.visual)) return 'Проверьте внешний вид варианта «'+o.name+'».';
    if (!validRow(o.rates,starts)) return 'Проверьте цены варианта «'+o.name+'».';
    if (!Array.isArray(o.properties) || o.properties.length>12) return 'Допустимо до 12 свойств на вариант.';
    const keys=new Set<string>();
    for (const item of o.properties) {
      if (!valid(item?.name,40) || !valid(item.value,100)) return 'Укажите название и значение свойства в варианте «'+o.name+'».';
      const key=item.name.trim().toLowerCase();
      if (keys.has(key)) return 'Повторяющееся свойство в варианте «'+o.name+'».';
      keys.add(key);
    }
  }
}

export function selectedOption(p:Product,id?:string) {
  return p.options?.find(o=>o.id===id);
}

export function optionVisual(p:Product,id?:string) {
  return productMode(p)==='volume'?selectedOption(p,id)?.visual:undefined;
}
export function fixedOptionColor(p:Product,id?:string) {
  return optionVisual(p,id)?.fixedColor?.toLowerCase();
}

/** Display-only swatch. Never use it as the project/body color. */
export function optionMenuColor(p:Product,id?:string):{hex:string;name:string}|undefined {
  const o=selectedOption(p,id),visual=optionVisual(p,id);
  if(!o||!visual)return undefined;
  if(visual.menuColorMeshKey&&visual.glitter?.meshKeys.includes(visual.menuColorMeshKey)&&hex(visual.glitter.color))
    return {hex:visual.glitter.color.toLowerCase(),name:o.name};
  const part=visual.menuColorMeshKey&&visual.meshColors?.find(c=>c.meshKey===visual.menuColorMeshKey);
  if(part&&hex(part.color))return {hex:part.color.toLowerCase(),name:o.name};
  const fixed=visual.fixedColor;
  if(!hex(fixed))return undefined;
  if(visual.heatReveal&&hex(visual.heatReveal.coldColor))return {hex:visual.heatReveal.coldColor.toLowerCase(),name:'Термохромное покрытие · цвет задан вариантом'};
  return {hex:fixed.toLowerCase(),name:stockColors(p,id)[0]?.name??'Цвет задан вариантом'};
}

export function optionLabel(p:Product,id?:string) {
  const o=selectedOption(p,id);
  return o && [o.name,...o.properties.map(a=>a.name+' — '+a.value)].join(' · ');
}

export function garmentPrice(p:Product,project:Pick<Project,'optionId'>,qty:number,pricing?:Pricing) {
  const ownRow=p.options?.length ? selectedOption(p,project.optionId)?.rates : p.garmentRates;
  const row=ownRow ?? (!p.options?.length ? pricing?.garments?.[p.id] : undefined);
  if (!row || qty<1) return null;
  // Versioned custom tiers are explicit, even when they happen to have seven columns.
  if(ownRow && p.garmentTierStarts!==undefined) {
    const starts=p.garmentTierStarts;
    if(!validGarmentTierStarts(starts)||!validRow(row,starts))return null;
    return row[starts.filter(from=>qty>=from).length-1]??null;
  }
  // Old seven-column prices retain their original DTF-independent intervals.
  if (row.length===7) return row[legacyGarmentTier(qty)] ?? null;
  return row[DEFAULT_GARMENT_TIER_STARTS.filter(from=>qty>=from).length-1] ?? null;
}

export function stockColors(p:Product,id?:string) {
  const colors=selectedOption(p,id)?.colors ?? p.colors;
  const fixed=fixedOptionColor(p,id);
  if(!fixed)return colors;
  return [colors.find(c=>c.hex.toLowerCase()===fixed)??{name:'Цвет варианта',hex:fixed,dark:isDarkColor(fixed)}];
}

export function sewing(p:Product,s:Pick<Project,'optionId'|'color'|'quantity'|'supplierColor'>) {
  const item=selectedOption(p,s.optionId) ?? p;
  // Экранный HEX поставщика может совпадать у разных физических оттенков.
  // Выбор артикула поставщика не подтверждает наличие этой ткани на складе.
  const fixed=fixedOptionColor(p,s.optionId);
  const stock=fixed?stockColors(p,s.optionId)[0]:s.supplierColor ? undefined : item.colors.find(c=>c.hex.toLowerCase()===s.color.toLowerCase());
  const minimum=stock ? undefined : item.sewingMinimum;
  const needsApproval=!!minimum && s.quantity<minimum;
  if(!isApparel(p)) {
    const message=stock ? '' : 'Этот цвет доступен только под заказ.'+
      (minimum ? ' Минимальный тираж — '+minimum+' шт.' : '')+
      (needsApproval ? ' Можно отправить заявку на согласование меньшего тиража.' : '');
    return {stock,minimum,needsApproval,message};
  }
  const message=stock ? '' : 'Этот цвет доступен только под пошив.'+
    (minimum ? ' Минимальный тираж — '+minimum+' шт.' : '')+
    (needsApproval ? ' Можно отправить заявку на согласование меньшего тиража.' : '');
  return {stock,minimum,needsApproval,message};
}

export function sewingLabel(order:{madeToOrder?:boolean;sewingMinimum?:number;needsApproval?:boolean;productMode?:Product['productMode']}) {
  if (!order.madeToOrder) return '';
  if(!isApparel(order))return 'Под заказ'+(order.sewingMinimum?' от '+order.sewingMinimum+' шт.':'')+
    (order.needsApproval?' — нужно согласование тиража':'');
  return 'Пошив под заказ'+(order.sewingMinimum?' от '+order.sewingMinimum+' шт.':'')+
    (order.needsApproval?' · Нужно согласовать тираж':'');
}
