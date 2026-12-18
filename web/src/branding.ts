import { api, h } from './api';
import { defaultBranding, iconPath, type Branding } from '../../shared/branding';

export function brandHeader({ title, subtitle, logoUrl }: Branding) {
  return h('div', { class:'brand' },
    logoUrl ? h('img', { src:logoUrl, alt:'Логотип', width:30, height:30 }) : h('span', { class:'brand-mark', 'aria-hidden':'true' }),
    h('div', { class:'brand-copy' }, title && h('b', {}, title), subtitle && h('span', { class:'muted small-t' }, subtitle)));
}

export function setFavicon(branding: Branding) {
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) icon.href = branding.logoUrl ?? iconPath + '?default=1';
}

// Вкладки на том же домене подхватывают сохранённые изменения без перезагрузки макета.
const updates = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('labs-branding') : null;

export function brandingSaved(branding: Branding) {
  setFavicon(branding);
  updates?.postMessage('saved');
}

export function watchBranding(header?: HTMLElement) {
  async function refresh() {
    try {
      const current = await api<Branding>('/api/branding', { cache:'no-store' });
      setFavicon(current);
      header?.replaceChildren(brandHeader(current));
    } catch { /* Сохраняем исходное оформление при недоступности сервера. */ }
  }
  header?.replaceChildren(brandHeader(defaultBranding));
  updates?.addEventListener('message', refresh);
  void refresh();
}
