import type { Product, Pricing } from '../../shared/types';
import { maxQty, qtySteps, validRub } from '../../shared/dtf';
import { measures, referenceMeasures, ratios, gridProblem } from '../../shared/sizing';
import { ApiError, h } from './api';

export function productGrid(ed: Product, pricing: Pricing) {
  const rates = ed.garmentRates ??= pricing.garments?.[ed.id]?.slice() ?? qtySteps.map(()=>null);
  const ranges = qtySteps.map((from,i)=>from+'–'+((qtySteps[i+1] ?? maxQty+1)-1));
  const ratesBox = h('div',{class:'card'},h('h2',{},'Цена изделия без печати'),
    h('div',{class:'muted'},'Цена за штуку по общему тиражу всех размеров. Пустая ячейка означает «по запросу».'),
    h('div',{class:'dtf-scroll'},h('table',{class:'t dtf-table'},
      h('thead',{},h('tr',{},h('th',{},'Тираж, шт.'),...ranges.map(label=>h('th',{},label)))),
      h('tbody',{},h('tr',{},h('th',{},'₽ / шт.'),...rates.map((v,i)=>{
        const input = h('input',{type:'number',step:0.01,min:0.01,max:1000000,value:v ?? '',placeholder:'—','aria-label':'Цена за '+ranges[i]+' шт.'});
        input.oninput=()=>rates[i]=input.value==='' && !input.validity.badInput ? null : input.valueAsNumber;
        return h('td',{},input);
      }))))));
  const sizesBox = h('div',{class:'card'});
  let base = ed.sizes.find(s=>s.name===ed.baseSize) ?? ed.sizes.find(s=>s.scale===1) ?? ed.sizes[0];
  const outputs=new Map<typeof base,HTMLElement>();
  const baseFields=new Map<typeof measures[number],HTMLInputElement>();
  function refreshGrid() {
    if (!base) return;
    const ref=referenceMeasures(ed,base);
    for (const [key,input] of baseFields) {
      const value=ref[key];
      input.placeholder=value && !base[key] ? '≈ '+Number(value.toFixed(2)) : '—';
    }
    const percent=(k?:number)=>k && Number.isFinite(k) ? (100*k).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%' : '—';
    for (const [row,output] of outputs) {
      const k=ratios(ed,base,row);
      output.textContent=[k.width,k.length,k.sleeve].map(percent).join(' / ');
    }
  }
  function render() {
    outputs.clear();
    baseFields.clear();
    sizesBox.replaceChildren(h('h2',{},'Размерная сетка'),
      h('div',{class:'muted'},'Выберите размер загруженных лекал. Он соответствует 100%. Для других размеров введите мерки готового изделия в сантиметрах. Проценты пересчитываются автоматически.'),
      h('div',{class:'muted small-t'},'Знак ≈ означает оценку по контуру лекала. Если есть припуски, введите точные мерки вместо подсказки. Для изделий без рукавов оставьте C пустым.'),
      h('div',{class:'scroll-x'},h('table',{class:'t'},h('thead',{},h('tr',{},...['Базовый','Размер','A · Ширина, см','B · Длина, см','C · Длина рукава, см','Масштаб A / B / C',''].map(x=>h('th',{},x)))),
        h('tbody',{},...ed.sizes.map((s,i)=>{
          const output=h('td',{class:'small-t',style:{whiteSpace:'nowrap',fontVariantNumeric:'tabular-nums'}});
          outputs.set(s,output);
          const fields=measures.map((key,index)=>{
            const input=h('input',{type:'number',step:'any',min:.1,max:1000,value:s[key] ?? '',placeholder:'—',
              'aria-label':['Ширина','Длина','Длина рукава'][index]+' '+s.name});
            if (s===base) baseFields.set(key,input);
            input.oninput=()=>{
              s[key]=input.value==='' && !input.validity.badInput ? undefined : input.valueAsNumber;
              refreshGrid();
            };
            return h('td',{},input);
          });
          return h('tr',{},
            h('td',{},h('input',{type:'radio',name:'baseSize','aria-label':'Базовый '+s.name,checked:s===base,onchange:()=>{
              base=s; render();
            }})),
            h('td',{},h('input',{type:'text',value:s.name,maxLength:20,'aria-label':'Размер '+(i+1),oninput:(e:Event)=>s.name=(e.target as HTMLInputElement).value})),
            ...fields,output,
            h('td',{},h('button',{class:'small danger',disabled:ed.sizes.length===1,'aria-label':'Удалить '+s.name,onclick:()=>{
              ed.sizes.splice(i,1);
              if (s===base) base=ed.sizes[0];
              render();
            }},'×')));
        })))),
      h('div',{class:'row'},h('button',{class:'small',disabled:ed.sizes.length>=30,onclick:()=>{
        ed.sizes.push({name:'',scale:1}); base ??=ed.sizes[0]; render();
      }},'＋ Размер'),h('button',{class:'small',onclick:()=>{
        for (const name of ['XS','S','M','L','XL','XXL']) if (ed.sizes.length<30 && !ed.sizes.some(s=>s.name===name)) ed.sizes.push({name,scale:1});
        const order=['XS','S','M','L','XL','XXL'];
        ed.sizes.sort((a,b)=>order.indexOf(a.name)-order.indexOf(b.name));
        base ??=ed.sizes.find(s=>s.name==='M')!; render();
      }},'Добавить XS–XXL')));
    refreshGrid();
  }
  render();
  function validateGrid() {
    if (!ed.sizes.length) throw new ApiError('Добавьте размер.');
    for (const s of ed.sizes) s.name=s.name.trim();
    if (new Set(ed.sizes.map(s=>s.name)).size!==ed.sizes.length || ed.sizes.some(s=>!s.name)) throw new ApiError('Укажите уникальные названия размеров.');
    ed.baseSize=base.name;
    const problem=gridProblem(ed,base);
    if (problem) throw new ApiError(problem);
    for (const s of ed.sizes) s.scale=1;
    if (!rates.every(v=>v===null || validRub(v))) throw new ApiError('Укажите положительные цены с точностью до копейки.');
  }
  return {sizesBox,ratesBox,validateGrid,refreshGrid};
}
