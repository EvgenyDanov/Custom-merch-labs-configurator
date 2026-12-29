import type { Product } from './types';

export const MAX_MESH_LABEL_LENGTH = 80;

/** A name is decorative metadata, never a mesh identifier or binding target. */
export function normalizedMeshLabel(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const label = raw.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, MAX_MESH_LABEL_LENGTH).trim();
  return label || undefined;
}

const commonNames: Readonly<Record<string, string>> = {
  print_wrap: 'Печатная область', mug_print: 'Печатная область',
  exterior_body: 'Корпус', mug_body: 'Корпус',
  interior_rim: 'Внутренняя часть и край', mug_inner: 'Внутренняя часть',
  mug_rim: 'Верхний край', handle: 'Ручка', mug_handle: 'Ручка',
  handle_roots: 'Крепления ручки', mug_handle_roots: 'Крепления ручки',
  mug_bottom: 'Дно',
};

export function meshDisplayName(product: Pick<Product, 'glbBindings'>, meshKey: string): string {
  const custom = normalizedMeshLabel(product.glbBindings?.find(b => b.mesh === meshKey)?.label);
  if (custom) return custom;
  const suffix = meshKey.match(/#\d+$/)?.[0] ?? '';
  const base = (suffix ? meshKey.slice(0, -suffix.length) : meshKey).toLowerCase();
  const translated = Object.prototype.hasOwnProperty.call(commonNames, base) ? commonNames[base] : undefined;
  return translated ? translated + (suffix ? ' ' + suffix : '') : meshKey;
}
