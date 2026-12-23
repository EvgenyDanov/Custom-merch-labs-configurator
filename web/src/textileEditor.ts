import type { Product } from '../../shared/types';
import { textiles, type Textile } from '../../shared/textile';
import { api,h } from './api';

export function textileEditor(product:Product,refresh:()=>void) {
  const panel=h('div',{class:'textile-editor'});
  let custom=product.textile?.image;
  let normal=product.textile?.normal??false;
  let busy=false;
  const pick=h('input',{type:'file',accept:'image/jpeg,image/png',hidden:true});
  const message=h('div',{role:'status',class:'muted small-t'});
  pick.onchange=async()=>{
    const file=pick.files?.[0];
    if (!file) return;
    pick.value='';
    busy=true;
    message.textContent='Загружаем текстуру…';
    message.className='muted small-t';
    render();
    try {
      const body=new FormData();
      body.append('file',file);
      const result=await api<{url:string}>('/api/admin/textile',{method:'POST',admin:true,body});
      custom=result.url;
      normal=false;
      choose('custom');
    } catch (e) {
      message.className='err small-t';
      message.textContent=(e as Error).message;
    } finally {busy=false;render();}
  };
  function choose(kind?:Textile['kind']) {
    product.textile=kind?{kind,size:kind==='cotton'?26:30,strength:40,...(kind==='custom'?{image:custom,normal}:{})}:undefined;
    message.textContent='';
    refresh();
    render();
  }
  function render() {
    const t=product.textile;
    const button=(label:string,kind?:Textile['kind'])=>h('button',{type:'button',class:'chip',
      disabled:busy,'aria-pressed':String(t?.kind===kind),onclick:()=>choose(kind)},label);
    const slider=(key:'size'|'strength',label:string,unit:string,min:number,max:number)=>{
      const input=h('input',{type:'range',min,max,step:1,value:String(t![key]),'aria-label':label});
      const value=h('strong',{},t![key]+unit);
      input.oninput=()=>{t![key]=input.valueAsNumber;value.textContent=t![key]+unit;refresh();};
      return h('label',{},h('div',{class:'row'},label,value),input);
    };
    panel.replaceChildren(h('h3',{},'Фактура поверхности'),
      h('div',{class:'chips'},button('Исходный вид'),button(textiles.cotton,'cotton'),button(textiles.poplin,'poplin'),
        button(textiles.denim,'denim'),custom?button('Своя текстура','custom'):null),
      ...(t?[slider('size','Размер повтора',' см',5,80),slider('strength','Выраженность',' %',0,100)]:[]),
      t?.kind==='custom'?h('div',{class:'row'},h('img',{src:custom,width:56,height:56,alt:'Своя текстура'}),
        h('label',{class:'row'},h('input',{type:'checkbox',checked:normal,onchange:(e:Event)=>{
          t.normal=normal=(e.target as HTMLInputElement).checked;refresh();
        }}),'Карта нормалей OpenGL (синяя)')):document.createDocumentFragment(),
      h('div',{class:'row'},pick,h('button',{type:'button',disabled:busy,onclick:()=>pick.click()},custom?'Заменить текстуру':'+ Загрузить текстуру')),
      message,
      h('div',{class:'muted small-t'},'Подойдёт квадратная бесшовная текстура JPG или PNG до 4096 px. Для фото ткани используется рельеф, цвет выбирается отдельно.'),
      h('div',{class:'muted small-t'},'Материал меняет только 3D-превью. Сохраните черновик или опубликуйте правки.'));
  }
  render();
  return {panel,isBusy:()=>busy};
}
