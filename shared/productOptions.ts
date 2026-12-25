import type { Product, ProductOption, Pricing, Project } from './types';
import { legacyGarmentTier, validRub } from './dtf';
import { isApparel } from './productMode';

export const garmentRanges = ['1–25','26–100','101–300','301+'];
export const emptyRates = () => garmentRanges.map(():number|null=>null);

export function validRow(row:unknown):row is ProductOption['rates'] {
  return Array.isArray(row) && row.length===garmentRanges.length && row.every(n=>n===null || validRub(n));
}

export function validMinimum(n:unknown) {
  return n==null || (typeof n==='number' && Number.isInteger(n) && n>=1 && n<=100000);
}

export function optionProblem(options:unknown):string | undefined {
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
    if (!validRow(o.rates)) return 'Проверьте цены варианта «'+o.name+'».';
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

export function optionLabel(p:Product,id?:string) {
  const o=selectedOption(p,id);
  return o && [o.name,...o.properties.map(a=>a.name+' — '+a.value)].join(' · ');
}

export function garmentPrice(p:Product,project:Pick<Project,'optionId'>,qty:number,pricing?:Pricing) {
  const row=p.options?.length ? selectedOption(p,project.optionId)?.rates : p.garmentRates ?? pricing?.garments?.[p.id];
  if (!row || qty<1) return null;
  // Не переносим прежние семь ставок в несовпадающие интервалы новых карточек.
  if (row.length===7) return row[legacyGarmentTier(qty)] ?? null;
  return row[qty<=25 ? 0 : qty<=100 ? 1 : qty<=300 ? 2 : 3] ?? null;
}

export function stockColors(p:Product,id?:string) {
  return selectedOption(p,id)?.colors ?? p.colors;
}

export function sewing(p:Product,s:Pick<Project,'optionId'|'color'|'quantity'|'supplierColor'>) {
  const item=selectedOption(p,s.optionId) ?? p;
  // Экранный HEX поставщика может совпадать у разных физических оттенков.
  // Выбор артикула поставщика не подтверждает наличие этой ткани на складе.
  const stock=s.supplierColor ? undefined : item.colors.find(c=>c.hex.toLowerCase()===s.color.toLowerCase());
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
