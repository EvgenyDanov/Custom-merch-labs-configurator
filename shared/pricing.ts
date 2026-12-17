import type { Pricing, PriceLine, PriceResponse, Product, Project } from './types';
import { isDarkColor, printColorCount } from './colors';
import { groupPrints, sizeScale } from './prints';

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
  const { project, product, pricing } = input;
  const problems: string[] = [];
  const warnings: string[] = [];
  const qty = Math.max(1, Math.floor(project.quantity || 1));

  const tech = pricing.techniques.find((t) => t.name === project.technique);
  if (!tech) problems.push(`Техники «${project.technique}» нет в прайсе.`);
  const fabric = pricing.fabrics.find((f) => f.name === product.fabric);
  if (!fabric) problems.push(`Ткани «${product.fabric}» нет в прайсе.`);

  const scale = sizeScale(product, project.size);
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
  return errors.length ? { ok: false, errors } : { ok: true, pricing };
}
