// Общие типы сервера и клиента. Все размеры и координаты в миллиметрах,
// ось Y направлена вниз (как в SVG), начало координат детали в левом верхнем углу её габарита.

import type { TextTypography } from './textTypography';
export type { TextTypography } from './textTypography';
import type { SupplierColorSelection } from './supplierPalettes';
export type { SupplierColorSelection } from './supplierPalettes';

export type Pt = [number, number];

export type Side = 'front' | 'back' | 'left' | 'right' | 'other';

/** Положение габарита на общем холсте в мм. Не меняет локальные координаты детали. */
export interface Placement {
  x: number;
  y: number;
  rotation: 0 | 90 | 180 | 270;
}

export interface Piece {
  /** Ось длины рукава на исходном лекале до поворота в раскладке. */
  sleeveAxis?: 'x' | 'y';
  layout?: Placement;
  id: string;
  name: string;
  side: Side;
  /** Стабильный ключ детали для имени GLB-материала print_<glbKey>. */
  glbKey: string;
  contour: Pt[];
  width: number;
  height: number;
  /** Можно ли печатать на детали. По умолчанию да; кант и подобные узкие детали отключают. */
  printable?: boolean;
  /** Контрольные линии лекала в миллиметрах; используются для производственных размеров. */
  centerlineX?: number;
  necklineY?: number;
}

export interface ColorOption {
  name: string;
  hex: string;
  /** Тёмная ткань: для красок с подложкой это +1 цвет. */
  dark: boolean;
}

export interface SizeOption {
  widthCm?: number;
  lengthCm?: number;
  sleeveCm?: number;
  name: string;
  /** Во сколько раз изделие этого размера больше лекала (лекало на размер M — у M коэффициент 1). */
  scale: number;
}

/** Optional appearance of an existing volume-product variant, independent of price. */
export interface ProductOptionVisual {
  /** Stock body color; prevents arbitrary/supplier color selection for this variant. */
  fixedColor?: string;
  /** Named GLB meshes without print, individually recolored. */
  meshColors?: { meshKey:string; color:string }[];
  /** Optional configured mesh whose color is displayed in menus, never used for rendering or pricing. */
  menuColorMeshKey?: string;
  /** Visual-only glitter finish; recolors selected named meshes, including printed surface. */
  glitter?: { meshKeys:string[]; color:string };
  /** Visual-only heat demonstration; target outer meshes, including printed surface. */
  heatReveal?: { meshKeys:string[]; coldColor:string; hotColor:string };
}

export interface ProductColorway {
  id:string;
  name:string;
  visual:ProductOptionVisual;
}
export interface ColorwayCustomTargets {
  body?:boolean;
  meshKeys?:string[];
  glitter?:boolean;
}
export interface ColorwaySettings {
  locked:boolean;
  customTargets?:ColorwayCustomTargets;
}
export interface ProductOption {
  colorways?:ProductColorway[];
  colorwaySettings?:ColorwaySettings;
  visual?: ProductOptionVisual;
  colors: ColorOption[];
  sewingMinimum?: number;
  id: string;
  name: string;
  properties: { name:string; value:string }[];
  rates: (number | null)[];
}

export type ProductMode = 'apparel' | 'flat' | 'volume';
export type SizeMode = 'apparel' | 'dimensions' | 'fixed';
export type PrintPricingMode = 'dtf' | 'quote';

export interface Product {
  /** Optional for existing garment records; mode determines the configuration workflow. */
  productMode?: ProductMode;
  sizeMode?: SizeMode;
  printPricing?: PrintPricingMode;
  /** Opt-in for non-apparel quote mode: the configured product rate already includes printing. */
  quotePriceIncludesPrint?: boolean;
  printTechnique?: string;
  /** Opt-in per published product; legacy products retain DTF only. */
  screenPrinting?: {
    enabled?: boolean;
    /** @deprecated Тариф определяется полем fabric, старый флаг сохраняется только для совместимости снимков. */
    hoodie?: boolean;
  };
  /** Extra inward print margin on non-apparel zones; zero means boundary only. */
  printMarginMm?: number;
  options?: ProductOption[];
  sewingMinimum?: number;
  kind?: string;
  baseSize?: string;
  /** Starts of contiguous quantity intervals, shared by every variant; absent = legacy defaults. */
  garmentTierStarts?: number[];
  garmentRates?: (number | null)[];
  description?: string;
  id: string;
  name: string;
  status: 'draft' | 'published';
  /** Номер последней опубликованной версии (0 — ещё не публиковалось). Проекты хранят версию, с которой начаты. */
  version: number;
  patternId: string;
  pieces: Piece[];
  colors: ColorOption[];
  sizes: SizeOption[];
  /** Названия техник из прайса. */
  techniques: string[];
  /** Название ткани из прайса. */
  fabric: string;

  glbUrl?: string;
  textile?: import('./textile').Textile;
  meshTextiles?: import('./textile').MeshTextile[];
  /** Как меши GLB связаны с деталями выкройки. Пусто — привязка определяется автоматически по именам. */
  glbBindings?: GlbBinding[];
  /** Поворот модели вокруг вертикали, чтобы перед смотрел на камеру. */
  glbRotateY?: 0 | 90 | 180 | 270;

  createdAt: string;
  updatedAt: string;
}

export interface Pattern {
  id: string;
  originalName: string;
  /** Миллиметров в одной единице SVG. */
  mmPerUnit: number;
  pieces: Array<Pick<Piece, 'name' | 'contour' | 'width' | 'height'>>;
  warnings: string[];
  createdAt: string;
}

/** Per-print choice. Absent in older designs: use project-level legacy settings. */
/** Effect IDs identify effective choices, including the stable IDs of color variants. */
export type PrintApplication = { technique: 'dtf' } | { technique: 'screen'; technology: import('./screenSettings').ScreenTechnology; effects?: string[]; colorEffects?: import('./screenColorEffects').ScreenColorEffect[] };

export interface Layer {
  id: string;
  pieceId: string;
  type: 'image' | 'text';
  application?: PrintApplication;
  /** Имя загруженного файла (только имя, без пути). */
  file?: string;
  text?: string;
  color?: string;
  fontFamily?: 'DejaVu Sans' | 'Arial' | 'Georgia' | 'Courier New';
  /** Новое форматирование. Без него прежний рендер надписи не меняется. */
  typography?: TextTypography;
  /** Центр слоя и размеры, мм на лекале, в системе координат детали. */
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** Градусы. */
  rotation: number;
  visible: boolean;
  /** Заполняет сервер по данным загрузки: размер файла и основные цвета. */
  srcWidthPx?: number;
  srcHeightPx?: number;
  palette?: string[];
}

export interface Project {
  optionId?: string;
  colorwayId?:string;
  colorwayCustomHex?:string;
  id: string;
  productId: string;
  productVersion: number;
  color: string;
  supplierColor?: SupplierColorSelection;
  size: string;
  technique: string;
  /** Legacy per-detail ink/effects; new designs use individual Layer.application. */
  screenPrinting?: { pieces?: Record<string, { technology: import('./screenSettings').ScreenTechnology; effects?: string[] }> };
  quantity: number;
  sizeQuantities?: Record<string, number>;
  layers: Layer[];
  createdAt: string;
  updatedAt: string;
  orderedAt?: string;
  /** Безопасный отступ, зафиксированный сервером в снимке новой заявки; старые заявки не меняются. */
  safeMarginMm?: number;
}

// ---------- цена ----------

export interface TechniqueRule {
  name: string;
  /** Коэффициент техники к базовой цене (пластизоль на белой ткани = 1). */
  coef: number;
  /** spot — печать красками по цветам (формы, подложка, надбавка за цвет); full — полноцвет без форм (DTF, сублимация). */
  mode: 'spot' | 'full';
  /** На тёмной ткани нужна подложка: считается как ещё один цвет. */
  underbase: boolean;
  /** Сколько цветов добавляет сама техника (водные и вытравные краски, эффекты — по +1). */
  extraColors: number;
}

export interface FabricRule {
  name: string;
  coef: number;
}

export interface FormTier {
  /** Принт до этой площади (мм²) укладывается в формат формы. */
  maxAreaMm2: number;
  /** Изготовление формы под один цвет, руб. */
  rub: number;
}

export interface Pricing {
  dtf?: import('./dtf').DtfRates;
  garments?: import('./dtf').GarmentRates;
  /** Цена 1 мм² печати пластизолью на белой ткани до наценки, руб. */
  baseRubPerMm2: number;
  /** Наценка зависит от тиража: markupShape / тираж + markupFloor. */
  markupShape: number;
  markupFloor: number;
  /** Надбавка к переменной части за каждый цвет сверх первого (0.03 = 3%). */
  colorStep: number;
  /** Больше цветов печатать красками по цветам нельзя: нужна полноцветная техника. */
  maxSpotColors: number;
  techniques: TechniqueRule[];
  fabrics: FabricRule[];
  /** Формы по форматам, по возрастанию площади. */
  formTiers: FormTier[];
  /** Для тиража меньше minOrderBelowQty итог не ниже minOrderRub (0 — не применять). */
  minOrderRub: number;
  minOrderBelowQty: number;
}

/** Сохранённый состав и габариты одного производственного нанесения ДТФ.
 * Координаты в системе детали выбранного размера, до legacy-масштаба.
 * Индексы слоёв однозначны даже для старых макетов с повторяющимися ID.
 */
export interface DtfGroupPlan {
  size: string;
  pieceId: string;
  layerIds: string[];
  layerIndices: number[];
  label: string;
  format?: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PriceLine {
  /** Слои, входящие в одно нанесение ДТФ, в фактических мм. Цена только у группы. */
  members?: Array<{label:string; widthMm:number; heightMm:number}>;
  count?: number;
  format?: string;
  widthMm?: number;
  heightMm?: number;
  label: string;
  areaMm2: number;
  colors: number;
  /** Переменная часть на одно изделие, руб. */
  perItemRub: number;
  /** Разовые затраты на формы, руб. */
  setupRub: number;
  /** New screen-printing order: shared preparation and combined run quantity. */
  screenGroup?: { groupIndex: number; runQty: number; forms: number; setupRub: number };
}

export interface PriceResult {
  /** The product rate covers the selected print technique; no separate print rate is charged. */
  includesPrint?: true;
  /** Для ДТФ без цены бланка total и perItem относятся только к печати. */
  printTotal?: number;
  garmentTotal?: number | null;
  qty: number;
  perItem: number;
  total: number;
  lines: PriceLine[];
  notes: string[];
}

export interface PriceResponse {
  /** Известная стоимость изделий при нанесении по запросу; полный итог остаётся неизвестным. */
  knownGarmentTotal?: number;
  /** План новых заявок; отсутствие поля отличает прежний неизменяемый снимок. */
  dtfGroups?: DtfGroupPlan[];
  /** Immutable plan of a new screen-printing quote/order (not the legacy area price). */
  screenGroups?: import('./screenPricing').ScreenGroupPlan[];
  /** Per-source-layer visible ink palette for assigning scoped finishes. */
  screenPalettes?: import('./screenColorEffects').ScreenLayerPalette[];
  /** null — прайс не настроен или посчитать нельзя; причины в problems. */
  price: PriceResult | null;
  problems: string[];
  warnings: string[];
}

// ---------- заявки ----------

export interface Customer {
  name: string;
  phone: string;
  email: string;
  telegram?: string;
  vk?: string;
  comment: string;
}

export interface TelegramSettings {
  bot: string;
  account: string;
  hasToken: boolean;
  connected: boolean;
}

export type OrderStatus = 'new' | 'in_work' | 'done' | 'cancelled';

/** Всё, что нужно, чтобы воспроизвести заявку, даже если изделие потом изменят или снимут с публикации. */
export interface OrderSnapshot {
  project: Project;
  product: Product;
  price: PriceResponse;
}

/** One independent configured design within a customer's multi-item draft. */
export interface MultiOrderLine extends OrderSnapshot {
  id: string;
}

export interface MultiOrderTotals {
  quantity: number;
  /** Sum of actually calculated portions only; not a final total when any item is unpriced. */
  knownTotal: number;
  knownPrintTotal: number;
  knownGarmentTotal: number;
  total: number | null;
  unpricedItems: number;
}

export interface MultiOrderDraftResponse {
  id: string;
  revision: number;
  items: MultiOrderLine[];
  totals: MultiOrderTotals;
}

/** Immutable multi-item order, alongside the exact legacy OrderSnapshot shape. */
export interface MultiOrderSnapshot {
  kind: 'multi';
  draftId: string;
  items: MultiOrderLine[];
  totals: MultiOrderTotals;
}

export interface MultiOrderItemSummary {
  id: string;
  productName: string;
  productMode?: ProductMode;
  sizeMode?: SizeMode;
  optionLabel?: string;
  colorwayId?: string;
  colorwayCustomHex?: string;
  menuColor?: {hex:string;name:string};
  optionVisual?: ProductOptionVisual;
  madeToOrder?: boolean;
  sewingMinimum?: number;
  needsApproval?: boolean;
  size: string;
  color: string;
  colorName?: string;
  supplierColor?: SupplierColorSelection;
  technique: string;
  quantity: number;
  sizeQuantities?: Record<string, number>;
  price: PriceResponse;
}

/** Admin-only submit receipt; token and source bytes never exposed through API. */
export interface EskizIntakeStatus {
  state:'none'|'sending'|'pending'|'sent'|'failed'; enabled:boolean;canSend:boolean;attempts:number;
  requestId?:string;sha256?:string;lastAttempt?:string;error:string;
}
export interface Order {
  eskizIntake?:EskizIntakeStatus;
  /** Стоимость изделий в заявке без подтверждённого тарифа нанесения. */
  knownGarmentTotal?: number;
  items?: MultiOrderItemSummary[];
  multiTotals?: MultiOrderTotals;
  id: number;
  projectId: string;
  customer: Customer;
  status: OrderStatus;
  productName: string;
  productMode?: ProductMode;
  sizeMode?: SizeMode;
  optionLabel?: string;
  colorwayId?: string;
  colorwayCustomHex?: string;
  menuColor?: {hex:string;name:string};
  optionVisual?: ProductOptionVisual;
  madeToOrder?: boolean;
  sewingMinimum?: number;
  needsApproval?: boolean;
  size: string;
  color: string;
  colorName?: string;
  supplierColor?: SupplierColorSelection;
  technique: string;
  quantity: number;
  sizeQuantities?: Record<string, number>;
  price: PriceResult | null;
  problems: string[];
  warnings: string[];
  webhook: 'none' | 'sent' | 'failed';
  webhookError: string;
  telegram: 'none' | 'pending' | 'sending' | 'sent' | 'linked' | 'failed';
  telegramError: string;
  createdAt: string;
}

/** Роль меша в 3D: печать на детали, цвет ткани, оставить как есть (пуговицы, бирки) или скрыть (манекен). */
export type MeshRole = 'print' | 'fabric' | 'static' | 'hidden';

export interface GlbBinding {
  /** Ключ меша: имя, для одинаковых имён с суффиксом #N. См. shared/glbBinding.ts. */
  mesh: string;
  /** Optional user-visible name; technical mesh key never changes. */
  label?: string;
  role: MeshRole;
  /** Деталь выкройки, на которую ложится принт (для role = print). */
  pieceId?: string;
  /** Поправки ориентации развёртки меша относительно выкройки. */
  flipU?: boolean;
  flipV?: boolean;
  rotate?: 0 | 90 | 180 | 270;
}
