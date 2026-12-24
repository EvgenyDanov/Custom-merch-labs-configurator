/** Экранная модель sRGB. LAB — D65/2°, CMYK — формульная аппроксимация без ICC. */
export type RGB = [number, number, number];
export type HSV = [number, number, number];
export type LAB = [number, number, number];
export type CMYK = [number, number, number, number];

const clamp = (x: number, lower: number, upper: number) => Math.min(upper, Math.max(lower, x));
const unit = (x: number) => clamp(x, 0, 1);
const toByte = (x: number) => Math.round(unit(x) * 255);
const normHue = (h: number) => (h % 360 + 360) % 360;

export function parsePaletteHex(raw: string): RGB | undefined {
  const match = /^#?([\da-f]{6})$/i.exec(raw.trim());
  if (!match) return undefined;
  return [0, 2, 4].map(i => Number.parseInt(match[1].slice(i, i + 2), 16)) as RGB;
}

export function rgbToPaletteHex(rgb: RGB): string {
  return '#' + rgb.map(c => toByte(c / 255).toString(16).padStart(2, '0')).join('');
}

/** H — градусы, S и B(V) — проценты. Для ахроматических цветов сохраняем прежний оттенок. */
export function paletteRgbToHsv([r, g, b]: RGB, oldHue = 0): HSV {
  const [R, G, B] = [r, g, b].map(c => clamp(c, 0, 255) / 255);
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = oldHue;
  if (d) h = normHue(60 * (max === R ? (G - B) / d : max === G ? (B - R) / d + 2 : (R - G) / d + 4));
  return [h, max ? 100 * d / max : 0, max * 100];
}

export function paletteHsvToRgb([h, s, v]: HSV): RGB {
  const H = normHue(h) / 60, S = unit(s / 100), V = unit(v / 100);
  const c = V * S, x = c * (1 - Math.abs(H % 2 - 1)), m = V - c;
  const [r, g, b] = H < 1 ? [c, x, 0] : H < 2 ? [x, c, 0] : H < 3 ? [0, c, x] :
    H < 4 ? [0, x, c] : H < 5 ? [x, 0, c] : [c, 0, x];
  return [toByte(r + m), toByte(g + m), toByte(b + m)];
}

const linearize = (v: number) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
const gamma = (v: number) => v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055;
const d = 6 / 29;
const labF = (t: number) => t > d ** 3 ? Math.cbrt(t) : t / (3 * d * d) + 4 / 29;
const labInvF = (t: number) => t > d ? t ** 3 : 3 * d * d * (t - 4 / 29);

export function paletteRgbToLab(rgb: RGB): LAB {
  const [r, g, b] = rgb.map(x => linearize(unit(x / 255)));
  const x = (.4124564 * r + .3575761 * g + .1804375 * b) / .95047;
  const y = .2126729 * r + .7151522 * g + .072175 * b;
  const z = (.0193339 * r + .119192 * g + .9503041 * b) / 1.08883;
  const [fx, fy, fz] = [x, y, z].map(labF);
  return [clamp(116 * fy - 16, 0, 100), 500 * (fx - fy), 200 * (fy - fz)];
}

/** При выходе за охват экрана значения каналов обрезаются, UI показывает предупреждение. */
export function paletteLabToRgb([l, a, b]: LAB): { rgb: RGB; clipped: boolean } {
  const fy = (l + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const x = .95047 * labInvF(fx), y = labInvF(fy), z = 1.08883 * labInvF(fz);
  const r = 3.2404542 * x - 1.5371385 * y - .4985314 * z;
  const g = -.969266 * x + 1.8760108 * y + .041556 * z;
  const B = .0556434 * x - .2040259 * y + 1.0572252 * z;
  const linear = [r, g, B];
  return {rgb:linear.map(v => toByte(gamma(v))) as RGB,clipped:linear.some(v => v < -1e-5 || v > 1+1e-5)};
}

export function paletteRgbToCmyk(rgb: RGB): CMYK {
  const [r, g, b] = rgb.map(x => unit(x / 255));
  const k = 1 - Math.max(r, g, b);
  return k === 1 ? [0, 0, 0, 100] : [100*(1-r-k)/(1-k), 100*(1-g-k)/(1-k), 100*(1-b-k)/(1-k), k*100];
}

export function paletteCmykToRgb([c, m, y, k]: CMYK): RGB {
  const black = 1 - unit(k / 100);
  return [c, m, y].map(v => toByte((1 - unit(v / 100)) * black)) as RGB;
}
