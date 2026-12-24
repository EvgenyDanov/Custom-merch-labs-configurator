import type { Layer } from './types';

/** Форматирование нового текста. У старых слоёв поля typography нет. */
export type BuiltinTypographyFontId = 'sans' | 'serif' | 'mono' | 'russo' | 'lobster' | 'rubik-mono' | 'play';
export type TypographyFontId = BuiltinTypographyFontId | `custom:${string}`;
export interface TextTypography {
  font: TypographyFontId;
  weight: 'normal' | 'bold';
  italic: boolean;
  align: 'left' | 'center' | 'right';
  /** Межстрочный интервал в em. */
  lineHeight: number;
  /** Дополнительное расстояние между графемами в em. */
  letterSpacing: number;
}

export const DEFAULT_TYPOGRAPHY: Readonly<TextTypography> = {
  font: 'sans', weight: 'normal', italic: false, align: 'center', lineHeight: 1.2, letterSpacing: 0,
};

const FAMILIES = {
  sans: 'CMLabs Sans',
  serif: 'CMLabs Serif',
  mono: 'CMLabs Mono',
  russo: 'CMLabs Russo One',
  lobster: 'CMLabs Lobster',
  'rubik-mono': 'CMLabs Rubik Mono One',
  play: 'CMLabs Play',
} as const;

export interface TypographyFontFace {
  family: typeof FAMILIES[keyof typeof FAMILIES];
  file: string;
  weight: TextTypography['weight'];
  italic: boolean;
}

/** Один каталог локальных шрифтов для браузера и производственного экспорта. */
export const TYPOGRAPHY_FONTS: readonly TypographyFontFace[] = [
  { family: FAMILIES.sans, file: 'DejaVuSans.ttf', weight: 'normal', italic: false },
  { family: FAMILIES.sans, file: 'DejaVuSans-Bold.ttf', weight: 'bold', italic: false },
  { family: FAMILIES.sans, file: 'DejaVuSans-Oblique.ttf', weight: 'normal', italic: true },
  { family: FAMILIES.sans, file: 'DejaVuSans-BoldOblique.ttf', weight: 'bold', italic: true },
  { family: FAMILIES.serif, file: 'DejaVuSerif.ttf', weight: 'normal', italic: false },
  { family: FAMILIES.serif, file: 'DejaVuSerif-Bold.ttf', weight: 'bold', italic: false },
  { family: FAMILIES.serif, file: 'DejaVuSerif-Italic.ttf', weight: 'normal', italic: true },
  { family: FAMILIES.serif, file: 'DejaVuSerif-BoldItalic.ttf', weight: 'bold', italic: true },
  { family: FAMILIES.mono, file: 'DejaVuSansMono.ttf', weight: 'normal', italic: false },
  { family: FAMILIES.mono, file: 'DejaVuSansMono-Bold.ttf', weight: 'bold', italic: false },
  { family: FAMILIES.mono, file: 'DejaVuSansMono-Oblique.ttf', weight: 'normal', italic: true },
  { family: FAMILIES.mono, file: 'DejaVuSansMono-BoldOblique.ttf', weight: 'bold', italic: true },
  { family: FAMILIES.russo, file: 'RussoOne-Regular.ttf', weight: 'normal', italic: false },
  { family: FAMILIES.lobster, file: 'Lobster-Regular.ttf', weight: 'normal', italic: false },
  { family: FAMILIES['rubik-mono'], file: 'RubikMonoOne-Regular.ttf', weight: 'normal', italic: false },
  { family: FAMILIES.play, file: 'Play-Regular.ttf', weight: 'normal', italic: false },
  { family: FAMILIES.play, file: 'Play-Bold.ttf', weight: 'bold', italic: false },
];

export interface TypographyCatalogEntry {
  id: TypographyFontId;
  name: string;
  family: string;
  active: boolean;
  builtin: boolean;
  faces: Array<{weight: TextTypography['weight']; italic: boolean; url: string; cyrillic?: boolean}>;
}

const NAMES: Record<BuiltinTypographyFontId, string> = {
  sans: 'DejaVu Sans', serif: 'DejaVu Serif', mono: 'DejaVu Sans Mono',
  russo: 'Russo One', lobster: 'Lobster', 'rubik-mono': 'Rubik Mono One', play: 'Play',
};

export const BUILTIN_FONT_CATALOG: readonly TypographyCatalogEntry[] = (Object.keys(FAMILIES) as BuiltinTypographyFontId[]).map(id => ({
  id, name: NAMES[id], family: FAMILIES[id], active: true, builtin: true,
  faces: TYPOGRAPHY_FONTS.filter(face => face.family === FAMILIES[id]).map(face => ({
    weight: face.weight, italic: face.italic, url: '/fonts/' + face.file, cyrillic: true,
  })),
}));

export const CUSTOM_FONT_ID = /^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isTypographyFontId(raw: unknown): raw is TypographyFontId {
  return typeof raw === 'string' && (Object.hasOwn(FAMILIES, raw) || CUSTOM_FONT_ID.test(raw));
}

/** Не имитируем начертания, отсутствующие в выбранном семействе. */
export function withSupportedTypography(t: TextTypography, entry: TypographyCatalogEntry): TextTypography {
  const match = entry.faces.find(f => f.weight === t.weight && f.italic === t.italic)
    ?? entry.faces.find(f => f.weight === t.weight && !f.italic)
    ?? entry.faces.find(f => f.weight === 'normal' && f.italic === t.italic)
    ?? entry.faces.find(f => f.weight === 'normal' && !f.italic);
  return {...t, font: entry.id, weight: match?.weight ?? 'normal', italic: match?.italic ?? false};
}

const bounded = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** Только известные гарнитуры и допустимые параметры; отсутствие поля сохраняет старый режим. */
export function normalizeTypography(raw: unknown): TextTypography | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Partial<TextTypography>;
  return {
    font: isTypographyFontId(r.font) ? r.font : 'sans',
    weight: r.weight === 'bold' ? 'bold' : 'normal',
    italic: r.italic === true,
    align: r.align === 'left' || r.align === 'right' ? r.align : 'center',
    lineHeight: bounded(r.lineHeight, 1, 2, DEFAULT_TYPOGRAPHY.lineHeight),
    letterSpacing: bounded(r.letterSpacing, 0, 0.3, DEFAULT_TYPOGRAPHY.letterSpacing),
  };
}

export function typographyFontFamily(t: TextTypography): string {
  return CUSTOM_FONT_ID.test(t.font) ? 'CMLabs Custom ' + t.font.slice(7) : FAMILIES[t.font as BuiltinTypographyFontId] ?? FAMILIES.sans;
}

export function typographyFontCss(t: TextTypography, size: number): string {
  return `${t.italic ? 'italic' : 'normal'} ${t.weight} ${size}px "${typographyFontFamily(t)}"`;
}

type TextMetric = Pick<TextMetrics, 'width' | 'actualBoundingBoxAscent' | 'actualBoundingBoxDescent' | 'actualBoundingBoxLeft' | 'actualBoundingBoxRight'>;

/** Общая подвыборка Canvas API. Не привязываемся к DOM- или нативным типам красок. */
interface TextContext {
  font: string;
  fillStyle: string | object;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  measureText(text: string): TextMetric;
  fillText(text: string, x: number, y: number): void;
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const graphemes = (s: string) => segmenter ? Array.from(segmenter.segment(s), x => x.segment) : Array.from(s);
const finiteOr = (x: number, fallback: number) => Number.isFinite(x) ? x : fallback;

type Run = { text: string; x: number };
type Line = { runs: Run[]; left: number; width: number; ascent: number; descent: number };

/** При нулевом трекинге рисуем всю строку, сохраняя кернинг и лигатуры. Иначе
 * браузер и сервер добавляют одинаковый зазор между графемами, не полагаясь на
 * поддержку Canvas.letterSpacing в конкретном браузере. */
function measureLine(ctx: TextContext, text: string, spacing: number): Line {
  const tokens = spacing === 0 ? [text] : graphemes(text);
  let x = 0, left = 0, right = 0, ascent = 0, descent = 0;
  const runs: Run[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], m = ctx.measureText(token);
    runs.push({ text: token, x });
    left = Math.min(left, x - finiteOr(m.actualBoundingBoxLeft, 0));
    right = Math.max(right, x + finiteOr(m.actualBoundingBoxRight, m.width));
    ascent = Math.max(ascent, finiteOr(m.actualBoundingBoxAscent, 0));
    descent = Math.max(descent, finiteOr(m.actualBoundingBoxDescent, 0));
    x += m.width + (i + 1 < tokens.length ? spacing : 0);
  }
  right = Math.max(right, x);
  return { runs, left, width: right - left, ascent, descent };
}

/** Рисует только новый форматированный текст. Начало координат — центр слоя;
 * сохраняем заданный пользователем физический прямоугольник, включая поворот
 * и независимую ширину/высоту. Подгоняем размер текста с учётом выносов глифов. */
export function drawStyledText(ctx: TextContext, layer: Pick<Layer, 'type' | 'text' | 'color' | 'width' | 'height' | 'typography'>): void {
  const t = normalizeTypography(layer.typography);
  if (!t || layer.type !== 'text' || !layer.text || layer.width <= 0 || layer.height <= 0) return;
  const em = 100;
  ctx.save();
  try {
    ctx.font = typographyFontCss(t, em);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(layer.color ?? '') ? layer.color! : '#000000';
    const lines = layer.text.replace(/\r\n?/g, '\n').split('\n').map(s => measureLine(ctx, s, t.letterSpacing * em));
    const widest = Math.max(...lines.map(l => l.width));
    const ascent = Math.max(...lines.map(l => l.ascent));
    const descent = Math.max(...lines.map(l => l.descent));
    const step = Math.max(em * t.lineHeight, ascent + descent);
    const total = ascent + (lines.length - 1) * step + descent;
    if (widest <= 0 || total <= 0) return;
    // Малый запас вокруг видимых пикселей: дробный размер холста и сглаживание
    // не должны обрезать край наклонного или выступающего глифа.
    const sx = layer.width * 0.99 / widest, sy = layer.height * 0.99 / total;
    ctx.scale(sx, sy);
    const y0 = ascent - total / 2;
    lines.forEach((line, i) => {
      const offset = (t.align === 'left' ? -widest / 2 : t.align === 'right' ? widest / 2 - line.width : -line.width / 2) - line.left;
      for (const run of line.runs) ctx.fillText(run.text, offset + run.x, y0 + i * step);
    });
  } finally {
    ctx.restore();
  }
}
