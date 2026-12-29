import type { Product, ProductOption } from '../../shared/types';
import { optionEditor } from './optionEditor';
import { sizeMode, FIXED_SIZE, isApparel } from '../../shared/productMode';
import { measures, referenceMeasures, ratios, gridProblem } from '../../shared/sizing';
import { ApiError, h } from './api';

export function productGrid(ed: Product,showOption?:(option:ProductOption,hot:boolean,colorwayId?:string)=>void) {
  const {ratesBox,validateOptions,refreshMode:refreshOptionMode,refreshMeshes}=optionEditor(ed,showOption);
  const sizesBox = h('div',{class:'card'});
  let base = ed.sizes.find(s=>s.name===ed.baseSize) ?? ed.sizes.find(s=>s.scale===1) ?? ed.sizes[0];
  let previousMode=sizeMode(ed);
  let previousRows:Product['sizes']|undefined;
  let previousBase:string|undefined;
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
      output.textContent=(sizeMode(ed)==='dimensions'?[k.width,k.length]:[k.width,k.length,k.sleeve]).map(percent).join(' / ');
    }
  }
  function renderApparel() {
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
  function renderDimensions() {
    outputs.clear();baseFields.clear();
    sizesBox.replaceChildren(h('h2',{},'Габариты изделия'),
      h('div',{class:'muted'},'Ширина и высота самого изделия, а не зоны печати. Для нескольких габаритов зоны и позиции принтов пропорционально масштабируются относительно базового варианта, размеры принтов сохраняются.'),
      h('div',{class:'muted small-t'},'Для базового варианта укажите его реальные размеры. До публикации заполните габариты всех вариантов. 3D использует одну базовую модель; если форма отличается, создайте отдельную карточку изделия.'),
      h('div',{class:'scroll-x'},h('table',{class:'t'},h('thead',{},h('tr',{},...['Базовый','Название','Ширина, см','Высота, см','Масштаб Ш / В',''].map(x=>h('th',{},x)))),
        h('tbody',{},...ed.sizes.map((s,i)=>{
          const output=h('td',{class:'small-t',style:{whiteSpace:'nowrap',fontVariantNumeric:'tabular-nums'}});
          outputs.set(s,output);
          const fields=(['widthCm','lengthCm'] as const).map((key,index)=>{
            const input=h('input',{type:'number',step:'any',min:.1,max:1000,value:s[key]??'',placeholder:'—',
              'aria-label':['Ширина','Высота'][index]+' '+(s.name||i+1)});
            input.oninput=()=>{s[key]=input.value===''&&!input.validity.badInput?undefined:input.valueAsNumber;refreshGrid();};
            return h('td',{},input);
          });
          return h('tr',{},
            h('td',{},h('input',{type:'radio',name:'baseSize','aria-label':'Базовый вариант '+s.name,checked:s===base,onchange:()=>{base=s;render();}})),
            h('td',{},h('input',{type:'text',value:s.name,maxLength:20,'aria-label':'Название габарита '+(i+1),oninput:(e:Event)=>s.name=(e.target as HTMLInputElement).value})),
            ...fields,output,h('td',{},h('button',{class:'small danger',disabled:ed.sizes.length===1,'aria-label':'Удалить габарит '+s.name,onclick:()=>{
              ed.sizes.splice(i,1);if(s===base)base=ed.sizes[0];render();
            }},'×')));
        })))),
      h('button',{class:'small',disabled:ed.sizes.length>=30,onclick:()=>{ed.sizes.push({name:'',scale:1});base??=ed.sizes[0];render();}},'+ Габарит'));
    refreshGrid();
  }
  function canonicalFixed() {
    if(ed.sizes.length!==1||ed.sizes[0].name!==FIXED_SIZE) ed.sizes=[{name:FIXED_SIZE,scale:1}];
    else ed.sizes[0].scale=1;
    ed.baseSize=FIXED_SIZE;
    base=ed.sizes[0];
  }
  function render() {
    const mode=sizeMode(ed);
    if(mode==='fixed') {
      canonicalFixed();outputs.clear();baseFields.clear();
      sizesBox.replaceChildren(h('h2',{},'Без размерной сетки'),h('div',{class:'muted'},
        'У изделия фиксированные габариты. Покупатель указывает только количество; размер зон нанесения задаётся в разделе «'+(isApparel(ed)?'Детали и 3D':'Зоны нанесения и 3D')+'».'));
    } else if(mode==='dimensions') renderDimensions();
    else renderApparel();
  }
  function refreshMode() {
    const mode=sizeMode(ed);
    if(mode==='fixed'&&previousMode!=='fixed') {
      previousRows=structuredClone(ed.sizes);
      previousBase=base?.name;
      canonicalFixed();
    } else if(mode!=='fixed'&&previousMode==='fixed') {
      ed.sizes=previousRows?.length?previousRows:[{name:mode==='dimensions'?'Основной':'M',scale:1}];
      base=ed.sizes.find(s=>s.name===previousBase)??ed.sizes[0];
    }
    if(mode==='dimensions'&&previousMode==='apparel'&&ed.version===0&&ed.sizes.length===1&&ed.sizes[0].name==='M'&&
      ed.sizes[0].widthCm===undefined&&ed.sizes[0].lengthCm===undefined&&ed.sizes[0].sleeveCm===undefined) ed.sizes[0].name='Основной';
    if(!base||!ed.sizes.includes(base))base=ed.sizes.find(s=>s.name===ed.baseSize)??ed.sizes[0];
    previousMode=mode;
    render();
    refreshOptionMode();
  }
  render();
  function validateGrid() {
    if(sizeMode(ed)==='fixed'){canonicalFixed();validateOptions();return;}
    if (!ed.sizes.length) throw new ApiError('Добавьте размер.');
    for (const s of ed.sizes) s.name=s.name.trim();
    if (new Set(ed.sizes.map(s=>s.name)).size!==ed.sizes.length || ed.sizes.some(s=>!s.name)) throw new ApiError('Укажите уникальные названия размеров.');
    ed.baseSize=base.name;
    const problem=gridProblem(ed,base);
    if (problem) throw new ApiError(problem);
    for (const s of ed.sizes) s.scale=1;
    validateOptions();
  }
  return {sizesBox,ratesBox,validateGrid,refreshGrid,refreshMode,refreshMeshes};
}
