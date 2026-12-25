import { api, h, ApiError } from './api';
import { brandingSaved } from './branding';
import type { Branding } from '../../shared/branding';
import type { Product } from '../../shared/types';
import { stockColors } from '../../shared/productOptions';
import { DEFAULT_LIGHTING_3D, lighting3DKeys, lighting3DLimits, normalizeLighting3D, parseLighting3D, type Lighting3DSettings } from '../../shared/lighting3d';
import { Preview3D } from './preview3d';
import './lighting3dSettings.css';

export async function renderLighting3DSettings(panel:HTMLElement,onSaved:(settings:Lighting3DSettings)=>void) {
  const saved=normalizeLighting3D((await api<Branding>('/api/branding',{cache:'no-store'})).lighting3d);
  if(!panel.isConnected)return;
  const mode=h('select',{'aria-label':'Режим освещения'},
    h('option',{value:'off'},'Отключено'),
    h('option',{value:'static'},'Статический — относительно зрителя'),
    h('option',{value:'dynamic'},'Динамический — относительно изделия'));
  const save=h('button',{class:'primary',type:'submit'},'Сохранить освещение');
  const reset=h('button',{type:'button',class:'ghost'},'Восстановить стандартные');
  const status=h('div',{role:'status',class:'small-t'});
  const notice=h('div',{class:'muted small-t'});
  const fields=h('fieldset',{class:'lighting3d-fields'});
  const controls=lighting3DKeys.map(key=>{
    const limit=lighting3DLimits[key];
    const input=h('input',{type:'range',min:limit.min,max:limit.max,step:limit.step,
      'data-light-field':key,'aria-label':limit.title});
    const output=h('span',{class:'lighting3d-value'});
    fields.append(h('label',{class:'f lighting3d-field'},
      h('span',{class:'lighting3d-label'},h('span',{},limit.title),output),input,
      h('span',{class:'muted small-t'},limit.hint)));
    return {key,input,output};
  });

  // One WebGL preview, loaded only when this settings screen is opened.
  const modelSelect=h('select',{disabled:true,'aria-label':'Изделие для предпросмотра'},
    h('option',{},'Загрузка изделий…'));
  const color=h('input',{type:'color',value:'#ffffff','aria-label':'Цвет в предпросмотре'});
  const scene=h('div',{class:'lighting3d-viewport'});
  const previewInfo=h('p',{class:'muted small-t'},'Загрузка опубликованных моделей…');
  const viewButtons=h('div',{class:'lighting3d-views'});
  let preview:Preview3D|null=null;
  let products:Product[]=[];
  let saving=false;
  const read=()=>parseLighting3D({schemaVersion:2,mode:mode.value,...Object.fromEntries(controls.map(c=>[c.key,c.input.valueAsNumber]))});
  function renderControls() {
    const offMode=mode.value==='off';
    fields.disabled=saving||offMode;
    mode.disabled=reset.disabled=save.disabled=saving;
    notice.textContent=offMode?'Используется исходная фиксированная схема 3D. Сохранённые параметры света не применяются.':
      mode.value==='static'?'Свет расположен относительно зрителя. При повороте видимые стороны получают мягкое освещение; поворот и наклон задаются относительно камеры.':
      'Свет расположен относительно изделия и не следует за камерой. При вращении модели меняются освещённые участки. Настройте направления источников и яркость.';
    for(const {input,output,key} of controls) {
      const {min,max}=lighting3DLimits[key];
      output.textContent=input.valueAsNumber.toLocaleString('ru-RU',{maximumFractionDigits:2})+(key==='angle'||key==='elevation'?'°':'');
      input.style.setProperty('--range-progress',((input.valueAsNumber-min)/(max-min)*100)+'%');
    }
    preview?.setLighting(read());
  }
  function load(config:Lighting3DSettings) {
    mode.value=config.mode;
    for(const {key,input} of controls)input.value=String(config[key]);
    renderControls();
  }
  const form=h('form',{class:'card lighting3d-settings'},
    h('h2',{},'Освещение 3D'),
    h('p',{class:'muted small-t'},'Настройте свет для 3D-просмотра конструктора и админки. Изменения не влияют на исходный цвет ткани, размеры нанесений, расчёт цены или производственные файлы.'),
    h('div',{class:'lighting3d-grid'},
      h('div',{class:'lighting3d-controls'},
        h('label',{class:'f'},h('span',{},'Режим освещения'),mode),
        notice,fields),
      h('div',{class:'lighting3d-preview'},
        h('h3',{},'Живой предпросмотр'),
        h('label',{class:'f'},h('span',{},'Изделие'),modelSelect),
        h('label',{class:'row lighting3d-preview-color'},h('span',{class:'muted small-t grow'},'Цвет только для предпросмотра'),color),
        scene,viewButtons,previewInfo)),
    h('div',{class:'row'},save,reset),status);
  // Changes are visible immediately, but stored only through the explicit Save button.
  function changed(){status.textContent='';renderControls();}
  mode.onchange=changed;
  for(const {input} of controls)input.oninput=changed;
  reset.onclick=()=>{load(DEFAULT_LIGHTING_3D);status.textContent='Стандартные параметры восстановлены. Сохраните изменения.';};
  form.onsubmit=async e=>{
    e.preventDefault();if(saving)return;
    try {
      const json=read();saving=true;renderControls();
      status.className='muted small-t';status.textContent='Сохраняем…';
      const branding=await api<Branding>('/api/admin/lighting-3d',{method:'PUT',admin:true,json});
      const config=normalizeLighting3D(branding.lighting3d);
      load(config);onSaved(config);brandingSaved(branding);
      status.className='ok small-t';status.textContent='Настройки освещения сохранены.';
    }catch(error){
      status.className='err small-t';status.textContent=error instanceof ApiError||error instanceof Error?error.message:'Не удалось сохранить освещение.';
    }finally{saving=false;renderControls();}
  };
  function chooseModel(){
    const product=products.find(p=>p.id===modelSelect.value);
    if(!product||!preview)return;
    color.value=stockColors(product,product.options?.[0]?.id)[0]?.hex??'#ffffff';
    preview.setProduct(product);
    preview.setColor(color.value);
    preview.setLayers([]);
  }
  modelSelect.onchange=chooseModel;
  color.oninput=()=>preview?.setColor(color.value);
  for(const [side,label] of [['front','Спереди'],['back','Сзади'],['left','Слева'],['right','Справа']] as const)
    viewButtons.append(h('button',{type:'button',class:'small',onclick:()=>preview?.face(side)},label));
  load(saved);
  panel.replaceChildren(form);
  const cleanup=new MutationObserver(()=>{
    if(panel.isConnected)return;
    cleanup.disconnect();
    preview?.dispose();preview=null;
  });
  cleanup.observe(document.body,{childList:true,subtree:true});
  // Start loading a real model after the controls are already usable.
  try{
    const catalog=await api<(Product & {isDefault?:boolean})[]>('/api/products');
    if(!panel.isConnected)return;
    products=catalog.filter(p=>!!p.glbUrl);
    modelSelect.replaceChildren(...products.map(p=>h('option',{value:p.id},p.name)));
    if(!products.length){
      modelSelect.replaceChildren(h('option',{},'Нет опубликованных 3D-моделей'));
      previewInfo.textContent='Опубликуйте изделие с 3D-моделью, чтобы проверить свет здесь.';
      scene.hidden=true;viewButtons.hidden=true;color.disabled=true;return;
    }
    preview=new Preview3D(scene,true);
    preview.setLighting(read());
    modelSelect.value=(catalog.find(p=>p.isDefault&&p.glbUrl)??products[0]).id;
    modelSelect.disabled=false;
    previewInfo.textContent='Поворачивайте модель и регулируйте свет. Превью не сохраняет цвет и макет изделия.';
    chooseModel();
  }catch{
    if(!panel.isConnected)return;
    preview?.dispose();preview=null;
    previewInfo.textContent='Не удалось открыть 3D-превью. Настройки можно сохранить и проверить в конструкторе.';
    scene.hidden=true;viewButtons.hidden=true;color.disabled=true;
  }
}