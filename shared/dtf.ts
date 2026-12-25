import type { Product } from './types';
import { printTechniqueName } from './productMode';

export const DTF_NAME = 'ДТФ-печать';

// Размеры из прайса производства, включая его округлённые форматы A6–А4.
export const formats = [
  { key:'A6', name:'A6', w:100, h:150 },
  { key:'A5', name:'A5', w:150, h:200 },
  { key:'A4', name:'A4', w:200, h:300 },
  { key:'A3', name:'A3', w:300, h:420 },
  { key:'max', name:'Макс.', w:380, h:480 },
] as const;
export const qtySteps = [1, 10, 26, 51, 101, 301, 501];
// Старый семиколоночный прайс заготовок относится к прежним интервалам,
// его сохранённые ставки не переопределяем при изменении границы ДТФ.
const legacyGarmentQtySteps = [1, 10, 27, 51, 101, 301, 501];
export const maxQty = 1000;
export type DtfRates = Record<typeof formats[number]['key'], number[]>;
export type GarmentRates = Record<string, (number | null)[]>;

export const initialRates: DtfRates = {
  A6: [210,195,130,110,104,100,90],
  A5: [320,200,165,150,145,140,120],
  A4: [430,250,220,200,200,175,175],
  A3: [540,350,300,300,275,265,230],
  max: [650,520,500,475,440,420,385],
};

export function validRub(v: unknown): v is number {
  return typeof v === 'number' && v > 0 && v <= 1_000_000 && Math.round(v * 100) / 100 === v;
}

export function validRates(raw: unknown): raw is DtfRates {
  if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== formats.length) return false;
  return Object.entries(initialRates).every(([key, defaults]) => {
    const row = (raw as Record<string, unknown>)[key];
    return Array.isArray(row) && row.length === defaults.length && row.every(validRub);
  });
}

export function validGarments(raw: unknown): raw is GarmentRates {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw) &&
    Object.entries(raw).every(([id,row]) => /^[a-f0-9-]{36}$/i.test(id) && Array.isArray(row)
      && row.length === qtySteps.length && row.every(v => v === null || validRub(v)));
}

export function tier(value: number) {
  if (!Number.isInteger(value) || value > maxQty) return -1;
  return qtySteps.filter(from => value >= from).length - 1;
}

export function legacyGarmentTier(value: number) {
  if (!Number.isInteger(value) || value > maxQty) return -1;
  return legacyGarmentQtySteps.filter(from => value >= from).length - 1;
}

export function dtfFormat(widthMm: number, heightMm: number) {
  const w = Math.min(widthMm, heightMm), h = Math.max(widthMm, heightMm);
  // Поворот на 90° даёт погрешность в последних знаках координат.
  if (w <= 0) return undefined;
  return formats.find(f => w <= f.w + 1e-7 && h <= f.h + 1e-7);
}

/** У опубликованных ранее изделий сохраняем исходный набор техник для админки. */
export function forConstructor(product: Product): Product {
  return { ...product, techniques: [printTechniqueName(product)] };
}
