import { api, h, ApiError } from './api';
import { brandHeader, brandingSaved } from './branding';
import { MAX_SAFE_MARGIN_MM } from '../../shared/printSafeZoneSettings';
import { appearances, type Appearance, brandLimits, defaultBranding, iconPath, logoFormats, logoMaxBytes, type Branding } from '../../shared/branding';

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
  let pdfLogo=await api<string|null>('/api/admin/branding/pdf-logo',{admin:true,cache:'no-store'});
  let pdfFile:File|undefined;
  let resetPdf=false;
  const title = h('input', { type:'text', maxLength:brandLimits.title, value:saved.title });
  const subtitle = h('textarea', { rows:2, maxLength:brandLimits.subtitle, value:saved.subtitle });
  const feedback = h('input',{type:'url',maxLength:2048,placeholder:'https://…',value:saved.feedbackUrl});
  const offer = h('input',{type:'url',maxLength:2048,placeholder:'https://…',value:saved.offerUrl ?? ''});
  const safeMargin = h('input',{type:'number',min:0,max:MAX_SAFE_MARGIN_MM,step:1,required:true,value:String(saved.safeMarginMm ?? defaultBranding.safeMarginMm)});
  const picker = h('input', { type:'file', class:'hidden', accept:'.svg,.png,.jpg,.jpeg,.webp,.gif,.avif' });
  const pdfPicker=picker.cloneNode() as HTMLInputElement;
  const pdfBox=h('div',{class:'logo-box'});
  const pdfChoose=h('button',{type:'button',onclick:()=>pdfPicker.click()},'Загрузить логотип ТЗ');
  const pdfReset=h('button',{type:'button',class:'ghost',onclick:()=>{
    pdfLogo=null; pdfFile=undefined; resetPdf=true; draw();
  }},'Вернуть фирменный знак');
  const choose = h('button', { type:'button', onclick:() => picker.click() });
  const remove = h('button', { type:'button', class:'ghost danger' }, 'Удалить логотип');
  const defaults = h('button', { type:'button', class:'ghost' }, 'Вернуть стандартное оформление');
  const save = h('button', { type:'submit', class:'primary' }, 'Сохранить');
  const sample = h('div', { class:'brand-sample' });
  const tabIcon = h('img', { width:16, height:16, alt:'Значок вкладки' });
  const logoBox = h('div', { class:'logo-box' });
  const status = h('div', { role:'status', class:'small-t' });
  let appearance=saved.appearance;
  const styles=(Object.keys(appearances) as Appearance[]).map(key=>{
    const radio=h('input',{type:'radio',name:'appearance',value:key,onchange:()=>{
      appearance=key;
      draw();
    }});
    return h('label',{class:'look-choice','data-look':key},
      h('span',{class:'look-demo','aria-hidden':'true'},h('i'),h('i'),h('i')),
      h('span',{class:'row'},radio,appearances[key]));
  });
  const form = h('form', { class:'card branding-settings' },
    h('h2', {}, 'Оформление'),
    h('fieldset',{class:'look-picker'},h('legend',{},'Стиль интерфейса'),...styles),
    h('div',{class:'muted small-t'},'После сохранения стиль изменится в конструкторе и админке. Оформление ТЗ останется прежним.'),
    h('div', { class:'brand-preview' },
      h('div', {}, h('h3', {}, 'В конструкторе'), sample),
      h('div', {}, h('h3', {}, 'На вкладке браузера'), h('div', { class:'tab-sample' }, tabIcon, 'Конструктор мерча'))),
    h('label', { class:'f' }, h('span', {}, 'Название'), title),
    h('label', { class:'f' }, h('span', {}, 'Подпись'), subtitle),
    h('label',{class:'f'},h('span',{},'Ссылка «Пожелания для доработки»'),feedback,
      h('span',{class:'muted small-t'},'Появится внизу левой панели. Оставьте поле пустым, чтобы скрыть ссылку.')),
    h('label',{class:'f'},h('span',{},'Ссылка на публичную оферту'),offer,
      h('span',{class:'muted small-t'},'Появится под расчётом цены. Если поле пустое, будет надпись «Сайт не является публичной офертой».')),
    h('label',{class:'f'},h('span',{},'Безопасный отступ от швов, мм (2D)'),safeMargin,
      h('span',{class:'muted small-t'},'Зона по внутреннему краю лекала. 0 — отключить. Скрытие принта только в 2D, исходный файл, 3D и ТЗ не меняются.')),
    h('div', { class:'logo-editor' }, logoBox,
      h('div', {}, h('div', { class:'row' }, choose, remove, picker),
        h('div', { class:'muted small-t' }, logoFormats + ' до 5 МБ. Этот же логотип станет значком вкладки (favicon).'))),
    h('h3',{},'Логотип в техническом задании'),
    h('div',{class:'logo-editor'},pdfBox,h('div',{},
      h('div',{class:'row'},pdfChoose,pdfReset,pdfPicker),
      h('div',{class:'muted small-t'},'Заменяет весь знак в правом верхнем углу PDF. Выберите логотип для белого фона до 5 МБ.'))),
    h('div', { class:'row brand-actions' }, save, defaults), status);

  function draw() {
    for (const style of styles) style.querySelector('input')!.checked=style.dataset.look===appearance;
    sample.replaceChildren(brandHeader({ title:title.value.trim(), subtitle:subtitle.value.trim(), logoUrl }));
    pdfBox.replaceChildren(pdfLogo ? h('img',{src:pdfLogo,alt:'Логотип ТЗ',style:{background:'white'}}) :
      h('strong',{style:{fontSize:'10px',textAlign:'center'}},'CUSTOM MERCH'));
    pdfReset.hidden=!pdfLogo;
    tabIcon.src = logoUrl ?? iconPath + '?default=1';
    logoBox.replaceChildren(logoUrl ? h('img', { src:logoUrl, alt:'Логотип' }) : h('span', { class:'brand-mark' }));
    choose.textContent = logoUrl ? 'Заменить логотип' : 'Загрузить логотип';
    remove.hidden = !logoUrl && !file;
    status.textContent = '';
  }
  function busy(value: boolean) {
    form.querySelector('fieldset')!.disabled=value;
    for (const control of [title, subtitle, feedback, offer, safeMargin, choose, remove, pdfChoose, pdfReset, defaults, save]) control.disabled = value;
  }
  title.oninput = subtitle.oninput = draw;
  for (const input of [picker,pdfPicker]) input.onchange = async () => {
    const next = input.files?.[0];
    if (!next) return;
    input.value = '';
    busy(true);
    try {
      const url=await previewLogo(next);
      if (input===pdfPicker) { pdfLogo=url; pdfFile=next; resetPdf=false; }
      else { logoUrl=url; file=next; }
      draw();
    } catch (e) {
      status.className = 'err small-t';
      status.textContent = (e as Error).message;
    } finally { busy(false); }
  };
  remove.onclick = () => { logoUrl = null; file = undefined; draw(); };
  defaults.onclick = () => {
    appearance=defaultBranding.appearance;
    title.value = defaultBranding.title;
    subtitle.value = defaultBranding.subtitle;
    feedback.value = '';
    safeMargin.value = String(defaultBranding.safeMarginMm);
    logoUrl = null;
    file = undefined;
    draw();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (save.disabled) return;
    const body = new FormData();
    body.set('appearance',appearance);
    body.set('title', title.value);
    body.set('subtitle', subtitle.value);
    body.set('feedbackUrl',feedback.value.trim());
    body.set('offerUrl',offer.value.trim());
    body.set('safeMarginMm',safeMargin.value);
    if (pdfFile) body.set('pdfLogo',pdfFile);
    else if (resetPdf) body.set('resetPdfLogo','true');
    if (file) body.set('logo', file);
    else if (!logoUrl && saved.logoUrl) body.set('removeLogo','true');
    busy(true);
    status.className = 'muted small-t';
    status.textContent = 'Сохраняем…';
    try {
      saved = await api<Branding>('/api/admin/branding', { admin:true, method:'PUT', body });
      file = undefined;
      pdfFile=undefined;
      resetPdf=false;
      logoUrl = saved.logoUrl;
      title.value = saved.title;
      subtitle.value = saved.subtitle;
      offer.value = saved.offerUrl;
      safeMargin.value = String(saved.safeMarginMm);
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
