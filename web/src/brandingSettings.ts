import { api, h, ApiError } from './api';
import { brandHeader, brandingSaved } from './branding';
import { brandLimits, defaultBranding, iconPath, logoFormats, logoMaxBytes, type Branding } from '../../shared/branding';

async function previewLogo(file: File) {
  if (file.size > logoMaxBytes) throw new Error('Логотип должен весить не больше 5 МБ.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const scale = 256 / Math.max(img.naturalWidth, img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    canvas.getContext('2d')!.drawImage(img, (256-w)/2, (256-h)/2, w, h);
    return canvas.toDataURL();
  } catch {
    throw new Error('Не удалось открыть логотип. Выберите другой файл.');
  } finally { URL.revokeObjectURL(url); }
}

export async function renderBrandingSettings(panel: HTMLElement) {
  let saved = await api<Branding>('/api/branding', { cache:'no-store' });
  let logoUrl = saved.logoUrl;
  let file: File | undefined;
  const title = h('input', { type:'text', maxLength:brandLimits.title, value:saved.title });
  const subtitle = h('textarea', { rows:2, maxLength:brandLimits.subtitle, value:saved.subtitle });
  const picker = h('input', { type:'file', class:'hidden', accept:'.svg,.png,.jpg,.jpeg,.webp,.gif,.avif' });
  const choose = h('button', { type:'button', onclick:() => picker.click() });
  const remove = h('button', { type:'button', class:'ghost danger' }, 'Удалить логотип');
  const defaults = h('button', { type:'button', class:'ghost' }, 'Вернуть стандартное оформление');
  const save = h('button', { type:'submit', class:'primary' }, 'Сохранить');
  const sample = h('div', { class:'brand-sample' });
  const tabIcon = h('img', { width:16, height:16, alt:'Значок вкладки' });
  const logoBox = h('div', { class:'logo-box' });
  const status = h('div', { role:'status', class:'small-t' });
  const form = h('form', { class:'card branding-settings' },
    h('h2', {}, 'Оформление конструктора'),
    h('div', { class:'brand-preview' },
      h('div', {}, h('h3', {}, 'В конструкторе'), sample),
      h('div', {}, h('h3', {}, 'На вкладке браузера'), h('div', { class:'tab-sample' }, tabIcon, 'Конструктор мерча'))),
    h('label', { class:'f' }, h('span', {}, 'Название'), title),
    h('label', { class:'f' }, h('span', {}, 'Подпись'), subtitle),
    h('div', { class:'logo-editor' }, logoBox,
      h('div', {}, h('div', { class:'row' }, choose, remove, picker),
        h('div', { class:'muted small-t' }, logoFormats + ' до 5 МБ. Этот же логотип станет значком вкладки (favicon).'))),
    h('div', { class:'row brand-actions' }, save, defaults), status);

  function draw() {
    sample.replaceChildren(brandHeader({ title:title.value.trim(), subtitle:subtitle.value.trim(), logoUrl }));
    tabIcon.src = logoUrl ?? iconPath + '?default=1';
    logoBox.replaceChildren(logoUrl ? h('img', { src:logoUrl, alt:'Логотип' }) : h('span', { class:'brand-mark' }));
    choose.textContent = logoUrl ? 'Заменить логотип' : 'Загрузить логотип';
    remove.hidden = !logoUrl && !file;
    status.textContent = '';
  }
  function busy(value: boolean) {
    for (const control of [title, subtitle, choose, remove, defaults, save]) control.disabled = value;
  }
  title.oninput = subtitle.oninput = draw;
  picker.onchange = async () => {
    const next = picker.files?.[0];
    if (!next) return;
    picker.value = '';
    busy(true);
    try {
      logoUrl = await previewLogo(next);
      file = next;
      draw();
    } catch (e) {
      status.className = 'err small-t';
      status.textContent = (e as Error).message;
    } finally { busy(false); }
  };
  remove.onclick = () => { logoUrl = null; file = undefined; draw(); };
  defaults.onclick = () => {
    title.value = defaultBranding.title;
    subtitle.value = defaultBranding.subtitle;
    logoUrl = null;
    file = undefined;
    draw();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (save.disabled) return;
    const body = new FormData();
    body.set('title', title.value);
    body.set('subtitle', subtitle.value);
    if (file) body.set('logo', file);
    else if (!logoUrl && saved.logoUrl) body.set('removeLogo','true');
    busy(true);
    status.className = 'muted small-t';
    status.textContent = 'Сохраняем…';
    try {
      saved = await api<Branding>('/api/admin/branding', { admin:true, method:'PUT', body });
      file = undefined;
      logoUrl = saved.logoUrl;
      title.value = saved.title;
      subtitle.value = saved.subtitle;
      draw();
      brandingSaved(saved);
      status.className = 'ok small-t';
      status.textContent = 'Оформление сохранено.';
    } catch (e) {
      status.className = 'err small-t';
      status.textContent = e instanceof ApiError ? e.message : 'Не удалось сохранить оформление.';
    } finally { busy(false); }
  };
  draw();
  panel.replaceChildren(form);
}
