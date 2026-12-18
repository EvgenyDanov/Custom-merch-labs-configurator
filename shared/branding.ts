export interface Branding {
  title: string;
  subtitle: string;
  logoUrl: string | null;
}

export const defaultBranding: Branding = {
  title: 'Конструктор',
  subtitle: 'макет на выкройке, принты в реальном размере',
  logoUrl: null,
};

export const brandLimits = { title: 60, subtitle: 180 };
export const iconPath = '/api/branding/icon';
export const logoFormats = 'SVG, PNG, JPEG, WebP, GIF, AVIF';
export const logoMaxBytes = 5 * 1024 * 1024;
