import { api, h, ApiError } from './api';
import './brandingSettings.css';
import { brandHeader, brandingSaved } from './branding';
import { appearances, type Appearance, brandLimits, defaultBranding, iconPath, logoFormats, logoMaxBytes, type Branding } from '../../shared/branding';

async function previewLogo(file: File, forPdf=false) {
  if (file.size > logoMaxBytes) throw new Error('Логотип должен весить не больше 5 МБ.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    const scale = 256 / Math.max(img.naturalWidth, img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    // The favicon and web logo are square; the PDF mark preserves the source aspect ratio.
    canvas.width=forPdf?Math.max(1,Math.round(w)):256;
    canvas.height=forPdf?Math.max(1,Math.round(h)):256;
    canvas.getContext('2d')!.drawImage(img,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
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
  const privacy = h('input',{type:'url',maxLength:2048,placeholder:defaultBranding.privacyPolicyUrl,value:saved.privacyPolicyUrl ?? defaultBranding.privacyPolicyUrl});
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
  const group=(id:string,label:string,...content:HTMLElement[])=>h('section',{class:'branding-group','aria-labelledby':id},
    h('h3',{id,class:'branding-group-title'},label),...content);
  const identityControls=h('div',{class:'branding-controls'},
    h('div',{class:'branding-logo-control'},
      h('h4',{},'Логотип сайта и значок вкладки'),
      h('div',{class:'logo-editor'},logoBox,
        h('div',{},h('div',{class:'row'},choose,remove,picker),
          h('div',{class:'muted small-t'},logoFormats+' до 5 МБ. Один логотип используется в шапке и как favicon.')))),
    h('label',{class:'f'},h('span',{},'Название'),title),
    h('label',{class:'f'},h('span',{},'Подпись'),subtitle));
  const livePreview=h('div',{class:'brand-preview','aria-label':'Предпросмотр оформления сайта'},
    h('div',{class:'branding-preview-caption'},'Так будет выглядеть'),
    h('div',{class:'branding-preview-item'},
      h('h4',{},'В конструкторе'),sample),
    h('div',{class:'branding-preview-item'},
      h('h4',{},'На вкладке браузера'),
      h('div',{class:'tab-sample'},tabIcon,h('span',{},'Конструктор мерча'))));
  const pdfControls=h('div',{class:'branding-controls'},
    h('div',{class:'muted small-t'},'Отдельный логотип для документов. Заменяет фирменный знак в правом верхнем углу PDF и используется на изображениях заявок в Telegram. На логотип сайта и favicon не влияет.'),
    h('div',{class:'row branding-upload-actions'},pdfChoose,pdfReset,pdfPicker),
    h('div',{class:'muted small-t'},logoFormats+' до 5 МБ. Выберите вариант для белого фона.'));
  const pdfPreview=h('div',{class:'branding-pdf-preview','aria-label':'Предпросмотр логотипа в ТЗ'},
    h('div',{class:'branding-preview-caption'},'В техническом задании'),
    h('div',{class:'branding-pdf-sheet'},
      h('div',{class:'branding-pdf-heading'},h('b',{},'Техническое задание'),h('span',{},'Фрагмент страницы')),
      pdfBox));
  const form=h('form',{class:'card branding-settings'},
    h('h2',{},'Оформление'),
    h('section',{class:'branding-group branding-theme'},
      h('fieldset',{class:'look-picker'},h('legend',{},'Стиль интерфейса'),...styles),
      h('div',{class:'muted small-t'},'После сохранения стиль изменится в конструкторе и админке. Оформление ТЗ останется прежним.')),
    group('branding-identity','Шапка и логотип конструктора',
      h('div',{class:'branding-editor-grid'},identityControls,livePreview)),
    group('branding-pdf','Логотип в техническом задании',
      h('div',{class:'branding-editor-grid'},pdfControls,pdfPreview)),
    group('branding-links','Ссылки и документы',
      h('label',{class:'f branding-link-field'},h('span',{},'Ссылка «Пожелания для доработки»'),feedback,
        h('span',{class:'muted small-t'},'Появится внизу левой панели. Оставьте поле пустым, чтобы скрыть ссылку.')),
      h('label',{class:'f branding-link-field'},h('span',{},'Ссылка на публичную оферту'),offer,
        h('span',{class:'muted small-t'},'Появится под расчётом цены. Если поле пустое, будет надпись «Сайт не является публичной офертой».')),
      h('label',{class:'f branding-link-field'},h('span',{},'Ссылка на политику конфиденциальности'),privacy,
        h('span',{class:'muted small-t'},'Появится в тексте согласия при оформлении заявки. Если поле пустое, используется стандартная ссылка.'))),
    h('div',{class:'brand-actions-wrap'},
      h('div',{class:'row brand-actions'},save,defaults),
      h('div',{class:'muted small-t'},'Сброс возвращает тему, шапку, логотип сайта и ссылку пожеланий к стандартным значениям. Оферта, политика конфиденциальности и логотип ТЗ сохраняются.'),
      status));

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
    for (const control of [title, subtitle, feedback, offer, privacy, choose, remove, pdfChoose, pdfReset, defaults, save]) control.disabled = value;
  }
  title.oninput = subtitle.oninput = draw;
  for (const input of [picker,pdfPicker]) input.onchange = async () => {
    const next = input.files?.[0];
    if (!next) return;
    input.value = '';
    busy(true);
    try {
      const url=await previewLogo(next,input===pdfPicker);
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
    body.set('privacyPolicyUrl',privacy.value.trim());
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
      privacy.value = saved.privacyPolicyUrl ?? defaultBranding.privacyPolicyUrl;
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
