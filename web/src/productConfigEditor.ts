import type { Product, ProductMode, SizeMode, PrintPricingMode } from '../../shared/types';
import { DTF_NAME } from '../../shared/dtf';
import { isApparel, productMode, sizeMode, printPricingMode, printTechniqueName } from '../../shared/productMode';
import { ApiError, h } from './api';

const modeNames: Record<ProductMode,string> = {
  apparel:'Одежда', flat:'Плоское изделие', volume:'Объёмное изделие',
};
const sizeNames: Record<SizeMode,string> = {
  apparel:'Размерный ряд одежды', dimensions:'Габариты (ширина × высота)', fixed:'Без размерной сетки',
};
export const productModeLabel=(p:Pick<Product,'productMode'>)=>modeNames[productMode(p)];

export function productConfigEditor(p:Product, changed:()=>void) {
  const panel=h('div',{class:'product-config-editor',style:{display:'grid',gap:'10px'}});
  const field=(title:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},title),input);
  function confirmFixed(mode:SizeMode) {
    return mode!=='fixed'||sizeMode(p)==='fixed'||p.sizes.length<=1||
      confirm('Режим без размерной сетки сохранит в черновике один размер. Продолжить?');
  }
  function render() {
    const current=productMode(p), currentSize=sizeMode(p), pricing=printPricingMode(p);
    const type=h('select',{'aria-label':'Режим изделия'},...(Object.entries(modeNames) as [ProductMode,string][]).map(([v,n])=>h('option',{value:v,selected:current===v},n)));
    type.onchange=()=>{
      const next=type.value as ProductMode;
      if(next===current)return;
      const nextSize=sizeMode({productMode:next});
      if(!confirmFixed(nextSize)){type.value=current;return;}
      if(p.status==='published'&&!confirm('Изменится только черновик изделия. Опубликованная версия сохранится до публикации правок. Продолжить?')){type.value=current;return;}
      p.productMode=next;
      p.sizeMode=nextSize;
      p.printPricing=printPricingMode({productMode:next});
      if(next==='volume' && p.screenPrinting) p.screenPrinting={enabled:false,hoodie:false};
      p.techniques=[printTechniqueName(p)];
      render();
      changed();
    };
    const allowedSizes=(current==='apparel'?['apparel','dimensions','fixed']:['dimensions','fixed']) as SizeMode[];
    if(!allowedSizes.includes(currentSize))allowedSizes.unshift(currentSize);
    const sizes=h('select',{'aria-label':'Режим размеров'},...allowedSizes.map(v=>h('option',{value:v,selected:v===currentSize},sizeNames[v])));
    sizes.onchange=()=>{
      const next=sizes.value as SizeMode;
      if(!confirmFixed(next)){sizes.value=currentSize;return;}
      p.sizeMode=next;
      render();
      changed();
    };
    const price=h('select',{'aria-label':'Расчёт нанесения'},h('option',{value:'dtf',selected:pricing==='dtf'},'По формату ДТФ'),h('option',{value:'quote',selected:pricing==='quote'},'Стоимость по запросу'));
    price.onchange=()=>{
      p.printPricing=price.value as PrintPricingMode;
      if(p.printPricing==='quote' && p.screenPrinting) p.screenPrinting={enabled:false,hoodie:false};
      p.techniques=[printTechniqueName(p)];
      render();
      changed();
    };
    const extra=h('div',{style:{display:'grid',gap:'8px'}});
    if(pricing==='quote') {
      const technique=h('input',{type:'text',maxLength:60,value:p.printTechnique??'',placeholder:'Например, Сублимация','aria-label':'Технология нанесения'});
      technique.oninput=()=>{p.printTechnique=technique.value;p.techniques=[printTechniqueName(p)];};
      extra.append(field('Название технологии для ТЗ',technique),h('div',{class:'muted small-t'},'Менеджер рассчитает стоимость вручную. Прайс ДТФ не используется.'));
    } else if(isApparel(p)) {
      const checkbox=h('input',{type:'checkbox',checked:p.techniques.length>0,onchange:(e:Event)=>{p.techniques=(e.target as HTMLInputElement).checked?[DTF_NAME]:[];}});
      extra.append(h('label',{class:'row'},checkbox,DTF_NAME));
    } else {
      extra.append(h('div',{class:'muted small-t'},'Нанесения рассчитываются по действующему прайсу ДТФ. Выбирайте эту опцию только для подходящих технологий.'));
    }
    if(pricing==='dtf' && current!=='volume') {
      const screen=h('input',{type:'checkbox',checked:p.screenPrinting?.enabled===true});
      const hoodie=h('input',{type:'checkbox',checked:p.screenPrinting?.hoodie===true,disabled:!screen.checked});
      screen.onchange=()=>{p.screenPrinting={enabled:screen.checked,hoodie:screen.checked&&hoodie.checked};hoodie.disabled=!screen.checked;if(!screen.checked)hoodie.checked=false;};
      hoodie.onchange=()=>{p.screenPrinting={enabled:screen.checked,hoodie:hoodie.checked};};
      extra.append(h('div',{class:'product-screen-options',style:{display:'grid',gap:'8px',borderTop:'1px solid var(--line)',paddingTop:'10px'}},
        h('label',{class:'row'},screen,'Разрешить шелкографию для этого изделия'),
        h('label',{class:'row'},hoodie,'Тариф толстовок (худи, свитшоты, изделия из футера)'),
        h('div',{class:'muted small-t'},'Доступность и стоимость зависят от общих настроек раздела «Нанесения → Шелкография». Правки появятся после публикации изделия.')));
    }
    const margin=h('input',{type:'number',min:0,max:50,step:1,value:p.printMarginMm??0,'aria-label':'Дополнительный отступ печати, мм'});
    margin.oninput=()=>p.printMarginMm=margin.valueAsNumber;
    panel.replaceChildren(h('h3',{},'Режим настройки изделия'),
      h('div',{class:'grid2'},field('Режим изделия',type),field('Режим размеров',sizes)),
      h('div',{class:'muted small-t'},current==='apparel'?'Лекала одежды, контрольные линии, размерная сетка.':current==='flat'?'Например, шоппер, полотенце или коврик. Габариты изделия задаются отдельно от прямоугольных либо фигурных зон нанесения.':'Например, кружка, бутылка или термос. Плоскую развёртку поверхности печати привяжите к UV-развёртке загруженной GLB-модели.'),
      field('Расчёт нанесения',price),extra,
      ...(!isApparel(p)?[field('Дополнительный отступ печати, мм (0–50)',margin),
        h('div',{class:'muted small-t'},'0 — печать до границы зоны. Укажите больший отступ, если требуется безопасный край.')]:[]));
  }
  render();
  return {panel,validate(){
    if(!isApparel(p)&&p.printMarginMm!==undefined&&(!Number.isInteger(p.printMarginMm)||p.printMarginMm<0||p.printMarginMm>50))
      throw new ApiError('Дополнительный отступ печати должен быть целым числом от 0 до 50 мм.');
  }};
}