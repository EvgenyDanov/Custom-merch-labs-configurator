import { api, h } from './api';
import type { SupplierColorSelection, SupplierPaletteDetail, SupplierPaletteSummary } from '../../shared/supplierPalettes';

const pageSize = 120;
type PaletteColor = SupplierPaletteDetail['colors'][number];

/** A bounded grid: thousands of entries never produce thousands of DOM nodes at once. */
export function paletteColorGrid(detail: SupplierPaletteDetail, selectColor?: (color: PaletteColor) => void, selectedId?: string) {
  const search = h('input', {type:'text', placeholder:'Например, 101 или #AABBCC', 'aria-label':'Поиск по коду или названию оттенка'});
  const status = h('div', {class:'small-t muted', role:'status'});
  const grid = h('div', {class:'supplier-colors'});
  const more = h('button', {type:'button', class:'small'}, 'Показать ещё');
  let offset=0;
  const matching=() => {
    const q=search.value.trim().toLocaleLowerCase();
    return q ? detail.colors.filter(c=>c.code.toLocaleLowerCase().includes(q)||c.hex.toLowerCase().includes(q)||(c.name??'').toLocaleLowerCase().includes(q)||(c.description??'').toLocaleLowerCase().includes(q)) : detail.colors;
  };
  const tile=(color:PaletteColor) => {
    const title=[color.code, color.name && color.name!==color.code ? color.name : undefined, color.hex.toUpperCase(), color.description].filter(Boolean).join(' · ');
    const contents=[h('span',{class:'supplier-color-sample',style:{backgroundColor:color.hex},'aria-hidden':'true'}),
      h('span',{class:'supplier-color-code'},color.code),
      ...(color.name && color.name!==color.code ? [h('span',{class:'supplier-color-code muted'},color.name)] : [])];
    return selectColor ? h('button',{type:'button',class:'supplier-color',title,'aria-label':'Выбрать цвет '+title,
      'aria-pressed':String(color.id===selectedId),onclick:()=>selectColor(color)},...contents)
      : h('div',{class:'supplier-color',title},...contents,h('small',{class:'muted supplier-color-hex'},color.hex.toUpperCase()));
  };
  function append(reset=false) {
    if (reset) {offset=0;grid.replaceChildren();}
    const colors=matching();
    grid.append(...colors.slice(offset,offset+pageSize).map(tile));
    offset=Math.min(colors.length,offset+pageSize);
    more.hidden=offset>=colors.length;
    status.textContent=colors.length?`Показано ${offset} из ${colors.length.toLocaleString('ru-RU')} оттенков`:'По этому запросу ничего не найдено.';
  }
  search.oninput=()=>append(true);
  more.onclick=()=>append();
  append(true);
  return h('div',{class:'supplier-grid-section'},
    h('label',{class:'f'},h('span',{},'Поиск по коду, названию или HEX'),search),status,grid,more);
}

export function openSupplierPalettePicker(productId:string, optionId:string|undefined, current: SupplierColorSelection|undefined,
  onSelect:(color:SupplierColorSelection)=>void) {
  const url='/api/supplier-palettes';
  const params=new URLSearchParams({productId});
  if(optionId) params.set('optionId',optionId);
  const query='?'+params.toString();
  const paletteOptions=h('select',{'aria-label':'Палитра ткани',hidden:true});
  const pickerLabel=h('label',{class:'f',hidden:true},h('span',{},'Коллекция поставщика'),paletteOptions);
  const body=h('div',{class:'supplier-picker-body'},h('div',{class:'muted',role:'status'},'Загружаем доступные палитры…'));
  const dialog=h('dialog',{class:'supplier-palette-dialog','aria-label':'Палитра ткани'},
    h('div',{class:'row'},h('h2',{class:'grow'},'Палитра ткани'),h('button',{type:'button',class:'small','aria-label':'Закрыть',onclick:()=>dialog.close()},'✕')),
    h('p',{class:'muted small-t'},'Оттенки поставщиков для пошива под заказ. Цвет на экране приблизительный; наличие и точный оттенок уточняются.'),
    pickerLabel,body);
  let request=0;
  async function loadPalette(summary:SupplierPaletteSummary) {
    const seq=++request;
    body.replaceChildren(h('div',{class:'muted',role:'status'},'Загружаем оттенки…'));
    try {
      const detail=await api<SupplierPaletteDetail>(url+'/'+encodeURIComponent(summary.id)+query,{cache:'no-store'});
      if(seq!==request||!dialog.open) return;
      body.replaceChildren(paletteColorGrid(detail,color=>{
        dialog.close();
        onSelect({paletteId:detail.id,colorId:color.id,supplier:detail.supplier,paletteName:detail.name,code:color.code,hex:color.hex,...(color.name?{name:color.name}:{}),...(color.description?{description:color.description}:{})});
      },current?.paletteId===detail.id?current.colorId:undefined));
    } catch(e) {
      if(seq!==request||!dialog.open) return;
      body.replaceChildren(h('div',{class:'err',role:'alert'},e instanceof Error?e.message:'Не удалось загрузить оттенки.'),
        h('button',{type:'button',class:'small',onclick:()=>void loadPalette(summary)},'Повторить'));
    }
  }
  async function loadSummaries() {
    body.replaceChildren(h('div',{class:'muted',role:'status'},'Загружаем доступные палитры…'));
    try {
      const list=await api<SupplierPaletteSummary[]>(url+query,{cache:'no-store'});
      if(!dialog.open)return;
      if(!list.length){
        body.replaceChildren(h('p',{class:'muted'},'Для выбранного изделия пока нет палитр поставщиков. Можно выбрать складской оттенок или указать свой цвет.'));return;
      }
      const initial=list.find(p=>p.id===current?.paletteId)??list[0];
      paletteOptions.replaceChildren(...list.map(p=>h('option',{value:p.id,selected:p.id===initial.id},p.supplier+' · '+p.name+' ('+p.colorCount+')')));
      pickerLabel.hidden=false;paletteOptions.hidden=false;
      paletteOptions.onchange=()=>{const p=list.find(p=>p.id===paletteOptions.value);if(p)void loadPalette(p);};
      void loadPalette(initial);
    }catch(e){
      if(!dialog.open)return;
      body.replaceChildren(h('div',{class:'err',role:'alert'},e instanceof Error?e.message:'Не удалось загрузить палитры.'),
        h('button',{type:'button',class:'small',onclick:()=>void loadSummaries()},'Повторить'));
    }
  }
  dialog.onclose=()=>{request++;dialog.remove();};
  document.body.append(dialog);dialog.showModal();void loadSummaries();
}
