import { DEFAULT_PRINT_SAFE_ZONE_SETTINGS, type PrintSafeZoneSettings } from './printSafeZoneSettings';

export const appearances = {
  neo:'Неоморфизм',
  light:'легкий',
  bento:'Бенто',
} as const;
export type Appearance = keyof typeof appearances;
export interface Branding extends PrintSafeZoneSettings {
  feedbackUrl: string;
  offerUrl: string;
  appearance: Appearance;
  title: string;
  subtitle: string;
  logoUrl: string | null;
}

export const defaultBranding: Branding = {
  feedbackUrl: '',
  offerUrl: '',
  ...DEFAULT_PRINT_SAFE_ZONE_SETTINGS,
  appearance: 'neo',
  title: 'Конструктор',
  subtitle: 'макет на выкройке, принты в реальном размере',
  logoUrl: null,
};

export const brandLimits = { title: 60, subtitle: 180 };
export const iconPath = '/api/branding/icon';
export const logoFormats = 'SVG, PNG, JPEG, WebP, GIF, AVIF';
export const logoMaxBytes = 5 * 1024 * 1024;
