import { DEFAULT_PRINT_SAFE_ZONE_SETTINGS, type PrintSafeZoneSettings } from './printSafeZoneSettings';
import { DEFAULT_LIGHTING_3D, type Lighting3DSettings } from './lighting3d';

export const appearances = {
  neo:'Неоморфизм',
  light:'легкий',
  bento:'Бенто',
} as const;
export type Appearance = keyof typeof appearances;
export const defaultPrivacyPolicyUrl = 'https://custom-merch.ru/privacy-policy';

/** Пустое поле возвращает стандартную ссылку, некорректный адрес не публикуется. */
export function parsePrivacyPolicyUrl(raw:unknown):string|null {
  if (typeof raw !== 'string') return null;
  const value=raw.trim();
  if (!value) return defaultPrivacyPolicyUrl;
  if (value.length>2048 || !/^https?:\/\/[^/\s\\?#]/i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  try {
    const url=new URL(value);
    return url.hostname && !url.username && !url.password ? value : null;
  } catch { return null; }
}

export interface Branding extends PrintSafeZoneSettings {
  lighting3d: Lighting3DSettings;
  feedbackUrl: string;
  offerUrl: string;
  privacyPolicyUrl: string;
  appearance: Appearance;
  title: string;
  subtitle: string;
  logoUrl: string | null;
}

export const defaultBranding: Branding = {
  feedbackUrl: '',
  offerUrl: '',
  privacyPolicyUrl: defaultPrivacyPolicyUrl,
  ...DEFAULT_PRINT_SAFE_ZONE_SETTINGS,
  lighting3d:{...DEFAULT_LIGHTING_3D},
  appearance: 'neo',
  title: 'Конструктор',
  subtitle: 'макет на выкройке, принты в реальном размере',
  logoUrl: null,
};

export const brandLimits = { title: 60, subtitle: 180 };
export const iconPath = '/api/branding/icon';
export const logoFormats = 'SVG, PNG, JPEG, WebP, GIF, AVIF';
export const logoMaxBytes = 5 * 1024 * 1024;
