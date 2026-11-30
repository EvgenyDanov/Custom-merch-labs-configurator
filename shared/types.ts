// Общие типы сервера и клиента. Все размеры и координаты в миллиметрах,
// ось Y направлена вниз (как в SVG), начало координат детали в левом верхнем углу её габарита.

export type Pt = [number, number];

export type Side = 'front' | 'back' | 'left' | 'right' | 'other';

export interface PrintZone {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Положение детали в 3D-превью: сантиметры и градусы. */
export interface Placement3D {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  /** На сколько градусов деталь огибает вертикальную ось: 0 — плоская, 180 — половина торса, 330 — рукав-труба. */
  bendDeg: number;
}

export interface Piece {
  id: string;
  name: string;
  side: Side;
  contour: Pt[];
  width: number;
  height: number;
  zones: PrintZone[];
  placement: Placement3D;
}

export interface ColorOption {
  name: string;
  hex: string;
  /** Тёмная ткань: для красок с подложкой это +1 цвет. */
  dark: boolean;
}

export interface SizeOption {
  name: string;
  /** Во сколько раз изделие этого размера больше лекала (лекало на размер M — у M коэффициент 1). */
  scale: number;
}

export interface Product {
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

export interface Layer {
  id: string;
  pieceId: string;
  type: 'image' | 'text';
  /** Имя загруженного файла (только имя, без пути). */
  file?: string;
  text?: string;
  color?: string;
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
  id: string;
  productId: string;
  productVersion: number;
  color: string;
  size: string;
  technique: string;
  quantity: number;
  layers: Layer[];
  createdAt: string;
  updatedAt: string;
  orderedAt?: string;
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

export interface PriceLine {
  label: string;
  areaMm2: number;
  colors: number;
  /** Переменная часть на одно изделие, руб. */
  perItemRub: number;
  /** Разовые затраты на формы, руб. */
  setupRub: number;
}

export interface PriceResult {
  qty: number;
  perItem: number;
  total: number;
  lines: PriceLine[];
  notes: string[];
}

export interface PriceResponse {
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
  comment: string;
}

export type OrderStatus = 'new' | 'in_work' | 'done' | 'cancelled';

/** Всё, что нужно, чтобы воспроизвести заявку, даже если изделие потом изменят или снимут с публикации. */
export interface OrderSnapshot {
  project: Project;
  product: Product;
  price: PriceResponse;
}

export interface Order {
  id: number;
  projectId: string;
  customer: Customer;
  status: OrderStatus;
  productName: string;
  size: string;
  color: string;
  technique: string;
  quantity: number;
  price: PriceResult | null;
  problems: string[];
  warnings: string[];
  webhook: 'none' | 'sent' | 'failed';
  webhookError: string;
  createdAt: string;
}
