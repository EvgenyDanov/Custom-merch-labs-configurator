import crypto from 'node:crypto';
import type { ColorOption, GlbBinding, MeshRole, Piece, Pricing, Product, SizeOption } from '../../shared/types';
import { gridProblem } from '../../shared/sizing';
import { isDarkColor } from '../../shared/colors';

export const HEX = /^#[0-9a-f]{6}$/i;
export const num = (v: unknown, min: number, max: number, def: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
export const str = (v: unknown, max: number, def = ''): string => (typeof v === 'string' ? v.trim().slice(0, max) : def);
export const uuid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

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

/** Что мешает опубликовать изделие. Пустой список — можно. */
export function publishProblems(p: Product, pricing: Pricing): string[] {
  const out: string[] = [];
  if (!p.glbUrl) out.push('Не загружена 3D-модель GLB.');
  if (!p.pieces.length) out.push('Нет деталей.');
  else if (!p.pieces.some((x) => x.printable !== false)) out.push('Нет деталей, на которые можно печатать.');
  for (const piece of p.pieces) {
    if (piece.side === 'front' || piece.side === 'back') {
      if (piece.centerlineX === undefined) out.push(`Для детали «${piece.name}» не задана центральная линия.`);
      if (piece.necklineY === undefined) out.push(`Для детали «${piece.name}» не задана контрольная линия горловины.`);
    }
  }
  if (!p.colors.length && !p.options?.length) out.push('Не задано ни одного цвета.');
  if (!p.sizes.length) out.push('Не задано ни одного размера.');
  if (p.baseSize) {
    const base=p.sizes.find(s=>s.name===p.baseSize);
    const problem=base ? gridProblem(p,base,true) : 'Выберите базовый размер.';
    if (problem) out.push(problem);
  }
  if (!p.techniques.length) out.push('Не выбрано ни одной техники печати.');
  for (const t of p.techniques) if (!pricing.techniques.some((x) => x.name === t)) out.push(`Техники «${t}» нет в прайсе.`);
  if (!pricing.fabrics.some((f) => f.name === p.fabric)) out.push(`Ткани «${p.fabric}» нет в прайсе.`);
  return out;
}

/** Содержимое, которое видит клиент: по нему понимаем, есть ли у рабочей копии неопубликованные правки. */
export const contentKey = (p: Product) => JSON.stringify([p.name, p.kind, p.baseSize, p.garmentRates, p.options, p.sewingMinimum, p.description ?? '', p.pieces, p.colors, p.sizes, p.techniques, p.fabric, p.glbUrl, p.glbBindings ?? [], p.glbRotateY ?? 0,p.textile,p.meshTextiles??[]]);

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
