import { api, h, ApiError } from './api';
import { brandingSaved } from './branding';
import type { Branding } from '../../shared/branding';
import { DEFAULT_PRINT_SAFE_ZONE_SETTINGS, MAX_SAFE_MARGIN_MM, MAX_SAFE_ZONE_MESSAGE, MAX_SAFE_ZONE_SECONDS, normalizePrintSafeZoneSettings, parsePrintSafeZoneSettings, type PrintSafeZoneSettings } from '../../shared/printSafeZoneSettings';

export async function renderPrintSafeZoneSettings(panel:HTMLElement) {
  const saved=normalizePrintSafeZoneSettings(await api<Branding>('/api/branding',{cache:'no-store'}));
  const margin=h('input',{type:'number',min:0,max:MAX_SAFE_MARGIN_MM,step:1,required:true});
  const color=h('input',{type:'color',style:{width:'100%',minHeight:'40px'}});
  const message=h('textarea',{rows:3,maxLength:MAX_SAFE_ZONE_MESSAGE,required:true});
  const seconds=h('input',{type:'number',min:1,max:MAX_SAFE_ZONE_SECONDS,step:1,required:true});
  const save=h('button',{type:'submit',class:'primary'},'Сохранить');
  const defaults=h('button',{type:'button',class:'ghost'},'Вернуть стандартные настройки');
  const status=h('div',{role:'status',class:'small-t'});
  const colorValue=h('span',{class:'muted small-t'});
  const sample=h('div',{class:'safe-zone-notice safe-zone-notice--sample'});
  const disabledHint=h('span',{class:'muted small-t',hidden:true},'Безопасная зона выключена.');
  const preview=h('div',{class:'safe-zone-preview'},sample,disabledHint);
  function draw() {
    colorValue.textContent=color.value.toUpperCase();
    sample.style.setProperty('--seam-warning-color',color.value);
    sample.hidden=margin.valueAsNumber===0;
    disabledHint.hidden=!sample.hidden;
    sample.textContent=message.value.trim() || DEFAULT_PRINT_SAFE_ZONE_SETTINGS.safeZoneMessage;
  }
  function load(settings:PrintSafeZoneSettings) {
    margin.value=String(settings.safeMarginMm);
    color.value=settings.safeZoneColor;
    message.value=settings.safeZoneMessage;
    seconds.value=String(settings.safeZoneSeconds);
    draw();
  }
  const field=(title:string,input:HTMLElement,hint:string)=>h('label',{class:'f'},h('span',{},title),input,h('span',{class:'muted small-t'},hint));
  const form=h('form',{class:'card safe-zone-settings'},
    h('h2',{},'Безопасная зона'),
    h('div',{class:'muted small-t'},'Настройки применяются ко всем лекалам. За границей отступа принт обрезается в 2D, 3D и новых технических заданиях. Исходное изображение не изменяется.'),
    h('div',{class:'grid2'},
      field('Отступ от швов, мм',margin,'0 — отключить безопасную зону.'),
      field('Время показа предупреждения, сек.',seconds,'1–30 секунд; затем подсветка и сообщение постепенно исчезнут.')),
    h('label',{class:'f'},h('span',{},'Цвет подсветки'),color,colorValue),
    field('Текст предупреждения',message,'Появится при пересечении безопасной зоны. До 200 символов.'),
    h('div',{class:'safe-zone-preview-group'},h('h3',{},'Предпросмотр сообщения'),preview),
    h('div',{class:'row'},save,defaults),
    status,
  );
  form.oninput=()=>{ status.textContent='';draw(); };
  defaults.onclick=()=>{load(DEFAULT_PRINT_SAFE_ZONE_SETTINGS);status.textContent='';};
  form.onsubmit=async e=>{
    e.preventDefault();
    if (save.disabled) return;
    const controls=[margin,color,message,seconds,save,defaults];
    try {
      const json=parsePrintSafeZoneSettings({
        safeMarginMm:margin.value,safeZoneColor:color.value,
        safeZoneMessage:message.value,safeZoneSeconds:seconds.value,
      });
      controls.forEach(c=>c.disabled=true);
      status.className='muted small-t';
      status.textContent='Сохраняем…';
      const branding=await api<Branding>('/api/admin/print-safe-zone',{method:'PUT',admin:true,json});
      load(normalizePrintSafeZoneSettings(branding));
      brandingSaved(branding);
      status.className='ok small-t';
      status.textContent='Настройки безопасной зоны сохранены.';
    } catch (error) {
      status.className='err small-t';
      status.textContent=error instanceof ApiError || error instanceof Error ? error.message : 'Не удалось сохранить настройки.';
    } finally {controls.forEach(c=>c.disabled=false);}
  };
  load(saved);
  panel.replaceChildren(form);
}
