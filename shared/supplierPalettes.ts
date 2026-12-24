/** Небольшой публичный каталог подгружается только по запросу клиента. */
export interface SupplierPaletteScope {
  productId: string;
  /** Без варианта — доступно для всех вариантов изделия. */
  optionId?: string;
}

export interface SupplierPaletteSummary {
  id: string;
  name: string;
  supplier: string;
  colorCount: number;
}

export interface AdminSupplierPalette extends SupplierPaletteSummary {
  active: boolean;
  /** Пустой список — для всех изделий. */
  scope: SupplierPaletteScope[];
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPaletteColor {
  id: string;
  code: string;
  name?: string;
  description?: string;
  /** Приближённый экранный образец, не эталон физической ткани. */
  hex: string;
}

export interface SupplierPaletteDetail extends SupplierPaletteSummary {
  colors: SupplierPaletteColor[];
}

/** Неизменяемый снимок выбранного образца в проекте и заявке. */
export interface SupplierColorSelection {
  paletteId: string;
  colorId: string;
  supplier: string;
  paletteName: string;
  code: string;
  name?: string;
  description?: string;
  hex: string;
}

/** Код выводим первым, чтобы он сохранился и в коротких уведомлениях. */
export function supplierColorLabel(color: SupplierColorSelection): string {
  return [color.code, ...(color.name && color.name!==color.code ? [color.name] : []), color.supplier, color.paletteName].join(' · ');
}
