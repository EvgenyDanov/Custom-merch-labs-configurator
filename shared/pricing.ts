import type { DtfGroupPlan, Pricing, PriceLine, PriceResponse, Product, Project } from './types';
import { isDarkColor, printColorCount } from './colors';
import { garmentPrice, selectedOption } from './productOptions';
import { variants } from './sizing';
import { groupPrints, sizeScale } from './prints';
import { DTF_NAME, initialRates, qtySteps, tier, validRates, validGarments, validRub } from './dtf';
import { planDtfGroups, planQuoteGroups } from './dtfGrouping';
import { printPricingMode, productMode, sizeMode, quotePriceIncludesPrint } from './productMode';

const rub2 = (n: number) => Math.round(n * 100) / 100;

/** Множитель наценки за тираж: форма кривой / тираж + пол. */
export function markup(pricing: Pricing, qty: number): number {
  return pricing.markupShape / qty + pricing.markupFloor;
}

/** Стоимость формы под один цвет для принта такой площади; null — принт больше максимального формата. */
export function formRub(pricing: Pricing, areaMm2: number): number | null {
  const tier = [...pricing.formTiers].sort((a, b) => a.maxAreaMm2 - b.maxAreaMm2).find((t) => areaMm2 <= t.maxAreaMm2);
  return tier ? tier.rub : null;
}

/**
 * Цена заказа. Для каждого принта (слои одной зоны одной детали):
 *   на изделие = площадь × база × наценка(тираж) × коэф. техники × коэф. ткани × (1 + шаг × (цветов − 1))
 *   формы      = цветов × стоимость формы формата (только печать красками по цветам)
 * Цвета: краски изображений и надписей + подложка на тёмной ткани + цвета самой техники.
 */
export function calcPrice(input: { project: Project; product: Product; pricing: Pricing }): PriceResponse {
  return calculate(input,false);
}

function calculate(input: {project:Project; product:Product; pricing:Pricing}, rowIsSized:boolean):PriceResponse {
  const { project, product, pricing } = input;
  const problems: string[] = [];
  const warnings: string[] = [];
  const quote=printPricingMode(product)==='quote';
  if(quote) {
    // Без форматных ограничений и тарифов ДТФ. Сохраняем единый производственный план для зоны.
    const dtfGroups:DtfGroupPlan[]=[];
    if(project.quantity===0) return {price:null,problems,warnings,dtfGroups};
    for(const row of variants(product,project)) {
      if(row.count<=0) continue;
      const result=planQuoteGroups(row.product,row.project,sizeScale(row.product,row.project.size));
      dtfGroups.push(...result.prints.map(p=>p.plan));
      const prefix=sizeMode(product)==='fixed'?'':row.project.size+' · ';
      if(!result.prints.length) problems.push(prefix+'В макете нет принтов внутри зоны нанесения.');
      for(const o of result.outside) warnings.push(prefix+ (o.reason==='not-printable'
        ? `На зоне «${o.piece.name}» нанесение отключено.`
        : o.reason==='fully-clipped' ? `Принт на зоне «${o.piece.name}» полностью вне границ печати.`
        : `Принт на зоне «${o.piece.name}» находится за пределами зоны.`));
    }
    if(!dtfGroups.length && !problems.length) problems.push('В макете нет принтов внутри зоны нанесения.');
    if(quotePriceIncludesPrint(product)) {
      // The variant/base rate already covers the product and its configured
      // application. Its price does not depend on image area, layers or the
      // number of quote groups, but the physical plan is still mandatory
      // for production and checkout (including missing/invalid art problems).
      const qty=project.quantity;
      const unit=garmentPrice(product,project,qty,pricing);
      if(!Number.isSafeInteger(qty)||qty<1||!validRub(unit)) {
        if(qty>0) warnings.push('Стоимость изделия с нанесением уточнит менеджер.');
        return {price:null,problems,warnings,dtfGroups};
      }
      const total=rub2(unit*qty);
      return {price:{qty,perItem:unit,total,garmentTotal:total,printTotal:0,lines:[],
        notes:['Нанесение включено в стоимость изделия.'],includesPrint:true},problems,warnings,dtfGroups};
    }
    if(dtfGroups.length) warnings.push('Стоимость нанесения уточнит менеджер.');
    // У складских вариантов объёмного изделия может быть известна стоимость
    // самого изделия, даже когда нанесение пока рассчитывает менеджер. Не
    // превращаем её в полный price и не меняем историю обычных изделий.
    const blank=productMode(product)==='volume'&&selectedOption(product,project.optionId)
      ? garmentPrice(product,project,project.quantity,pricing) : null;
    return {price:null,problems,warnings,dtfGroups,
      ...(blank!==null&&project.quantity>0?{knownGarmentTotal:rub2(blank*project.quantity)}:{})};
  }
  const dtf = project.technique === DTF_NAME;
  if(!rowIsSized && sizeMode(product)==='dimensions' && !project.sizeQuantities)
    return calculate({...input,project:{...project,sizeQuantities:{[project.size]:project.quantity}}},false);
  const dtfGroups: DtfGroupPlan[] = [];
  if (project.quantity === 0 && project.sizeQuantities) return { price:null, problems:[], warnings:[], ...(dtf?{dtfGroups}:{}) };
  if (project.sizeQuantities) {
    // Каждое нанесение проверяем на своём лекале, ставку берём по сумме всех размеров.
    const rows = variants(product,project);
    const qty = rows.reduce((sum,row)=>sum+row.count,0);
    const lines: PriceLine[] = [];
    let printTotal=0, garmentTotal:number|null=null;
    for (const row of rows) {
      const result = calculate({pricing,product:row.product,project:{...row.project,quantity:qty,sizeQuantities:undefined}},true);
      const prefix = sizeMode(product)==='fixed'?'':row.project.size+' · ';
      warnings.push(...result.warnings.map(m=>prefix+m));
      problems.push(...result.problems.map(m=>prefix+m));
      if (result.dtfGroups) dtfGroups.push(...result.dtfGroups);
      if (!result.price) continue;
      garmentTotal=result.price.garmentTotal ?? null;
      printTotal += (result.price.printTotal ?? result.price.total)*row.count/qty;
      lines.push(...result.price.lines.map(line=>({...line,label:prefix+line.label,count:row.count})));
    }
    if (!qty || problems.length) return {price:null,problems,warnings,...(dtf?{dtfGroups}:{})};
    printTotal=rub2(printTotal);
    const total=rub2(printTotal+(garmentTotal ?? 0));
    return {price:{qty,total,perItem:rub2(total/qty),printTotal,garmentTotal,lines,notes:[]},problems,warnings,...(dtf?{dtfGroups}:{})};
  }
  const qty = Math.max(1, Math.floor(project.quantity || 1));

  const scale = sizeScale(product, project.size);
  if (dtf) {
    const rates = pricing.dtf ?? initialRates;
    const index = tier(qty);
    // Даже для индивидуального расчёта план сохраняется в заказе, чтобы ТЗ
    // не менялось при следующем изменении прайса. Берём последний тариф.
    const {prints, outside, approximate} = planDtfGroups(product,project,scale,rates,index<0?qtySteps.length-1:index);
    dtfGroups.push(...prints.map(p=>p.plan));
    for (const o of outside) warnings.push(o.reason === 'not-printable'
      ? `На детали «${o.piece.name}» печать не предусмотрена: слой не напечатается и в цену не входит.`
      : o.reason === 'fully-clipped'
        ? `Слой на детали «${o.piece.name}» полностью скрыт безопасной зоной: он не напечатается и в цену не входит.`
        : `Слой на детали «${o.piece.name}» стоит за её пределами: он не напечатается и в цену не входит.`);
    for (const p of prints) if (p.outsideRatio > 0.05) warnings.push(`Принт на детали «${p.piece.name}» частично выходит за контур детали (${Math.round(p.outsideRatio * 100)}%).`);
    if (approximate) warnings.push('Для сложной раскладки из большого количества принтов подобран экономичный вариант объединения. Итог подтвердит менеджер.');
    if (!prints.length) problems.push('В макете нет принтов внутри зоны печати.');
    if (index < 0 && prints.length) problems.push('Для тиража свыше 1000 шт. стоимость уточнит менеджер.');
    const lines: PriceLine[] = [];
    for (const p of prints) {
      const widthMm = (p.x1 - p.x0) * scale, heightMm = (p.y1 - p.y0) * scale;
      const format = p.format;
      if (!format) {
        problems.push(`«${p.label}» не помещается в формат 38 × 48 см. Уменьшите принт или запросите расчёт.`);
        continue;
      }
      if(index<0)continue;
      lines.push({ label:p.label, format:format.name, widthMm, heightMm, members:p.members,
        areaMm2:Math.round(widthMm * heightMm), colors:0, setupRub:0, perItemRub:rates[format.key][index] });
    }
    if (problems.length) return { price:null, problems, warnings, dtfGroups };
    const printUnit = rub2(lines.reduce((sum, line) => sum + line.perItemRub, 0));
    const garment = garmentPrice(product,project,qty,pricing);
    const perItem = rub2(printUnit + (garment ?? 0));
    const garmentTotal = garment === null ? null : rub2(garment * qty);
    return { price:{ qty, perItem, total:rub2(perItem * qty), printTotal:rub2(printUnit * qty), garmentTotal, lines, notes:[] }, problems, warnings, dtfGroups };
  }

  // Шелкография и другие способы нанесения сохраняют прежнюю группировку.
  const tech = pricing.techniques.find((t) => t.name === project.technique);
  if (!tech) problems.push(`Техники «${project.technique}» нет в прайсе.`);
  const fabric = pricing.fabrics.find((f) => f.name === product.fabric);
  if (!fabric) problems.push(`Ткани «${product.fabric}» нет в прайсе.`);
  const { prints, outside } = groupPrints(product, project);
  for (const o of outside) warnings.push(o.reason === 'not-printable' ? `На детали «${o.piece.name}» печать не предусмотрена: слой не напечатается и в цену не входит.` : `Слой на детали «${o.piece.name}» стоит за её пределами: он не напечатается и в цену не входит.`);
  for (const p of prints) if (p.outsideRatio > 0.05) warnings.push(`Принт на детали «${p.piece.name}» частично выходит за контур детали (${Math.round(p.outsideRatio * 100)}%).`);
  if (!prints.length) problems.push('В макете нет принтов.');
  if (!tech || !fabric || !prints.length) return { price: null, problems, warnings };

  const dark = product.colors.find((c) => c.hex.toLowerCase() === project.color.toLowerCase())?.dark ?? isDarkColor(project.color);
  const m = markup(pricing, qty);
  const lines: PriceLine[] = [];
  for (const p of prints) {
    const areaMm2 = (p.x1 - p.x0) * scale * (p.y1 - p.y0) * scale;
    const label = p.label;
    if (tech.mode === 'full') {
      lines.push({ label, areaMm2: Math.round(areaMm2), colors: 0, perItemRub: rub2(areaMm2 * pricing.baseRubPerMm2 * m * tech.coef * fabric.coef), setupRub: 0 });
      continue;
    }
    const n = printColorCount(p.layers) + (tech.underbase && dark ? 1 : 0) + tech.extraColors;
    if (n > pricing.maxSpotColors) {
      problems.push(`Принт «${label}» тянет на ${n} цв. (с подложкой): техника «${tech.name}» печатает не больше ${pricing.maxSpotColors}. Выберите полноцветную технику или упростите рисунок.`);
      continue;
    }
    const form = formRub(pricing, areaMm2);
    if (form === null) {
      problems.push(`Принт «${label}» больше максимального формата формы.`);
      continue;
    }
    lines.push({
      label,
      areaMm2: Math.round(areaMm2),
      colors: n,
      perItemRub: rub2(areaMm2 * pricing.baseRubPerMm2 * m * tech.coef * fabric.coef * (1 + pricing.colorStep * (n - 1))),
      setupRub: n * form,
    });
  }
  if (problems.length) return { price: null, problems, warnings };

  const notes: string[] = [];
  let total = lines.reduce((s, l) => s + l.perItemRub * qty + l.setupRub, 0);
  if (pricing.minOrderRub > 0 && qty < pricing.minOrderBelowQty && total < pricing.minOrderRub) {
    total = pricing.minOrderRub;
    notes.push(`Минимальная стоимость заказа тиражом меньше ${pricing.minOrderBelowQty} шт — ${pricing.minOrderRub} руб.`);
  }
  total = Math.round(total);
  return { price: { qty, total, perItem: rub2(total / qty), lines, notes }, problems, warnings };
}

/** Проверка прайса, пришедшего от клиента. Возвращает нормализованный прайс или список ошибок. */
export function parsePricing(raw: any): { ok: true; pricing: Pricing } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const n = (v: unknown, label: string, min: number, max: number): number => {
    const x = typeof v === 'number' ? v : Number(v);
    if (v === '' || v === null || !Number.isFinite(x) || x < min || x > max) {
      errors.push(`${label}: число от ${min} до ${max}.`);
      return min;
    }
    return x;
  };
  const name = (v: unknown, label: string): string => {
    const s = typeof v === 'string' ? v.trim().slice(0, 60) : '';
    if (!s) errors.push(`${label}: пустое название.`);
    return s;
  };
  const techniques = (Array.isArray(raw?.techniques) ? raw.techniques : []).slice(0, 40).map((t: any, i: number) => ({
    name: name(t?.name, `Техника ${i + 1}`),
    coef: n(t?.coef, `Коэффициент техники ${i + 1}`, 0.01, 100),
    mode: t?.mode === 'full' ? ('full' as const) : ('spot' as const),
    underbase: t?.underbase === true,
    extraColors: Math.round(n(t?.extraColors ?? 0, `Доп. цвета техники ${i + 1}`, 0, 5)),
  }));
  const fabrics = (Array.isArray(raw?.fabrics) ? raw.fabrics : []).slice(0, 40).map((f: any, i: number) => ({
    name: name(f?.name, `Ткань ${i + 1}`),
    coef: n(f?.coef, `Коэффициент ткани ${i + 1}`, 0.01, 100),
  }));
  const formTiers = (Array.isArray(raw?.formTiers) ? raw.formTiers : []).slice(0, 10).map((t: any, i: number) => ({
    maxAreaMm2: n(t?.maxAreaMm2, `Площадь формата ${i + 1}, мм²`, 1, 10_000_000),
    rub: n(t?.rub, `Цена формы ${i + 1}`, 0, 1_000_000),
  }));
  if (!techniques.length) errors.push('Добавьте хотя бы одну технику.');
  if (!fabrics.length) errors.push('Добавьте хотя бы одну ткань.');
  if (techniques.some((t: any) => t.mode === 'spot') && !formTiers.length) errors.push('Для печати красками нужен хотя бы один формат формы.');
  for (const [list, label] of [[techniques, 'Техники'], [fabrics, 'Ткани']] as const) {
    const names = (list as Array<{ name: string }>).map((x) => x.name);
    if (new Set(names).size !== names.length) errors.push(`${label}: названия повторяются.`);
  }
  const pricing: Pricing = {
    dtf: raw?.dtf,
    garments: raw?.garments,
    baseRubPerMm2: n(raw?.baseRubPerMm2, 'Цена за мм²', 0.000001, 1000),
    markupShape: n(raw?.markupShape, 'Форма кривой тиража', 0, 100000),
    markupFloor: n(raw?.markupFloor, 'Пол наценки', 0, 1000),
    colorStep: n(raw?.colorStep, 'Надбавка за цвет', 0, 1),
    maxSpotColors: Math.round(n(raw?.maxSpotColors, 'Максимум цветов', 1, 20)),
    techniques,
    fabrics,
    formTiers: formTiers.sort((a: any, b: any) => a.maxAreaMm2 - b.maxAreaMm2),
    minOrderRub: n(raw?.minOrderRub, 'Минимальный заказ, руб', 0, 10_000_000),
    minOrderBelowQty: Math.round(n(raw?.minOrderBelowQty, 'Порог тиража для минимального заказа', 0, 1_000_000)),
  };
  if (raw?.dtf !== undefined && !validRates(raw.dtf)) errors.push('Укажите все ставки ДТФ в рублях от 0,01 до 1 000 000 с точностью до копейки.');
  if (raw?.garments !== undefined && !validGarments(raw.garments)) errors.push('Проверьте цены изделий. Неизвестные цены оставьте пустыми.');
  return errors.length ? { ok: false, errors } : { ok: true, pricing };
}
