import type { Product, ProductOption } from '../../shared/types';
import { emptyRates, garmentRangeLabels, DEFAULT_GARMENT_TIER_STARTS, MAX_GARMENT_QTY, MAX_GARMENT_TIERS, validGarmentTierStarts, optionProblem, optionVisualProblems, validMinimum, validRow, optionMenuColor } from '../../shared/productOptions';
import { meshDisplayName } from '../../shared/meshDisplayName';
import { isDarkColor } from '../../shared/colors';
import { isApparel, productMode, sizeMode, quotePriceIncludesPrint } from '../../shared/productMode';
import { ApiError, h, uuid } from './api';

export function optionEditor(ed:Product,showOption?:(option:ProductOption,hot:boolean)=>void) {
  const box=h('section',{class:'card option-editor'});
  const options=ed.options ??= [];
  const starts=[...(ed.garmentTierStarts??DEFAULT_GARMENT_TIER_STARTS)];
  const previousRates=ed.garmentTierStarts===undefined&&ed.garmentRates?.length===7 && ed.garmentRates.some(n=>n!==null);
  if (!validRow(ed.garmentRates,starts)) ed.garmentRates=emptyRates(starts);
  const baseRates=ed.garmentRates;
  const label=(title:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},title),input);
  function text(value:string,title:string,maxLength:number,on:(v:string)=>void) {
    const input=h('input',{type:'text',value,maxLength,placeholder:title,'aria-label':title});
    input.oninput=()=>on(input.value);
    return input;
  }
  const rateLabel=(range:string)=>(quotePriceIncludesPrint(ed)?'Цена с нанесением за ':'Цена за ')+range+' шт.';
  function ratesTable(row:ProductOption['rates']) {
    const ranges=garmentRangeLabels(starts);
    return h('div',{class:'scroll-x'},h('table',{class:'t variant-rates','aria-label':quotePriceIncludesPrint(ed)?'Цены с нанесением':'Цены изделия без нанесения',style:{minWidth:Math.max(440,starts.length*115)+'px'}},
      h('thead',{},h('tr',{},...ranges.map(range=>h('th',{class:'garment-range-header'},range+' шт.')))),
      h('tbody',{},h('tr',{},...row.map((v,i)=>{
        const input=h('input',{type:'number',step:0.01,min:0.01,max:1000000,value:v ?? '',placeholder:'—','aria-label':rateLabel(ranges[i])});
        input.oninput=()=>row[i]=input.value==='' && !input.validity.badInput ? null : input.valueAsNumber;
        return h('td',{},input);
      })))));
  }
  const allRows=()=>[baseRates,...options.map(o=>o.rates)];
  const rememberStarts=()=>{
    ed.garmentTierStarts=starts.every((v,i)=>v===DEFAULT_GARMENT_TIER_STARTS[i])&&starts.length===DEFAULT_GARMENT_TIER_STARTS.length
      ?undefined:[...starts];
  };
  function updateRangeLabels(){
    const ranges=garmentRangeLabels(starts);
    box.querySelectorAll('.variant-rates').forEach(t=>{
      t.querySelectorAll('.garment-range-header').forEach((th,i)=>th.textContent=ranges[i]+' шт.');
      t.querySelectorAll('input').forEach((input,i)=>input.setAttribute('aria-label',rateLabel(ranges[i])));
    });
  }
  let tierOpen=!!ed.garmentTierStarts;
  function tierEditor(){
    const valid=validGarmentTierStarts(starts);
    const warning=h('div',{class:'warn small-t',hidden:valid},'Границы должны строго возрастать: целые числа от 1 до 100 000.');
    const add=h('button',{type:'button',class:'small',disabled:!valid||starts.length>=MAX_GARMENT_TIERS||starts.at(-1)!>=MAX_GARMENT_QTY,onclick:()=>{
      if(!validGarmentTierStarts(starts)||starts.length>=MAX_GARMENT_TIERS||starts.at(-1)!>=MAX_GARMENT_QTY)return;
      const last=starts.at(-1)!;
      starts.push(Math.min(MAX_GARMENT_QTY,Math.max(last+1,last*2)));
      allRows().forEach(row=>row.push(null));
      rememberStarts();render();
    }},'＋ Тираж');
    const changed=()=>{
      rememberStarts();updateRangeLabels();
      const ok=validGarmentTierStarts(starts);
      warning.hidden=ok;add.disabled=!ok||starts.length>=MAX_GARMENT_TIERS||starts.at(-1)!>=MAX_GARMENT_QTY;
    };
    return h('details',{class:'option-appearance garment-tiers',open:tierOpen,ontoggle:(event:Event)=>{tierOpen=(event.currentTarget as HTMLDetailsElement).open;}},
      h('summary',{},'Тиражные диапазоны'),
      h('div',{class:'option-fields'},
        h('div',{class:'muted small-t'},'Задайте начало каждого диапазона. Первый начинается с 1 шт., последний действует без верхней границы. Диапазоны общие для всех вариантов изделия, цены у каждого свои.'),
        h('div',{class:'garment-tier-grid'},...starts.map((start,index)=>{
          const input=h('input',{type:'number',min:1,max:MAX_GARMENT_QTY,step:1,value:Number.isFinite(start)?start:'',disabled:index===0,'aria-label':'Тираж от '+(index+1)});
          input.oninput=()=>{starts[index]=input.valueAsNumber;changed();};
          return h('div',{class:'garment-tier-row'},label('От, шт.',input),
            h('button',{type:'button',class:'small danger',disabled:index===0,'aria-label':'Удалить тиражный диапазон '+(index+1),onclick:()=>{
              if(index===0||!confirm('Удалить диапазон и его цены во всех вариантах?'))return;
              starts.splice(index,1);allRows().forEach(row=>row.splice(index,1));
              rememberStarts();render();
            }},'×'));
        })),warning,add));
  }
  function stock(item:Product|ProductOption) {
    const minimum=h('input',{type:'number',min:1,max:100000,step:1,value:item.sewingMinimum ?? '',placeholder:'Не задан','aria-label':isApparel(ed)?'Минимальный тираж пошива':'Минимальный тираж под заказ'});
    minimum.oninput=()=>item.sewingMinimum=minimum.value==='' && !minimum.validity.badInput ? undefined : minimum.valueAsNumber;
    const colors=h('div',{class:'option-colors'});
    function draw() {
      colors.replaceChildren(...item.colors.map((c,i)=>{
        const pick=h('input',{type:'color',value:c.hex,'aria-label':'Складской цвет '+(i+1)});
        pick.oninput=()=>{c.hex=pick.value;c.dark=isDarkColor(c.hex);};
        return h('div',{class:'row'},pick,text(c.name,'Название цвета',40,v=>c.name=v),
          h('button',{class:'small danger','aria-label':'Удалить цвет '+(i+1),onclick:()=>{item.colors.splice(i,1);draw();}},'×'));
      }),h('button',{class:'small',disabled:item.colors.length>=40,onclick:()=>{
        let hex='#808080';
        while (item.colors.some(c=>c.hex.toLowerCase()===hex)) hex='#'+(parseInt(hex.slice(1),16)+1).toString(16);
        item.colors.push({name:'',hex,dark:isDarkColor(hex)});draw();
      }},'＋ Цвет'));
    }
    draw();
    return h('div',{class:'grid2'},h('div',{class:'f'},h('span',{},'Складские цвета'),colors),
      label(isApparel(ed)?'Минимальный тираж пошива, шт.':'Минимальный тираж под заказ, шт.',minimum));
  }
  /** No special product category: these controls work on named meshes of any volume GLB. */
  function appearance(o:ProductOption,stockPanel:HTMLElement) {
    const details=h('details',{class:'option-appearance',open:!!o.visual});
    const body=h('div',{class:'option-fields'});
    const bindings=()=>ed.glbBindings??[];
    const validColorMeshes=()=>bindings().filter(b=>b.role==='fabric'||b.role==='static').map(b=>b.mesh);
    const validHeatMeshes=()=>bindings().filter(b=>b.role!=='hidden').map(b=>b.mesh);
    const ensure=()=>o.visual??={};
    const clean=()=>{
      const v=o.visual;
      if(v?.menuColorMeshKey&&!v.meshColors?.some(c=>c.meshKey===v.menuColorMeshKey))delete v.menuColorMeshKey;
      if(v?.meshColors?.length===0)delete v.meshColors;
      if(v&&!v.fixedColor&&!v.heatReveal&&!v.meshColors?.length)delete o.visual;
    };
    function redraw(){
      const v=o.visual;
      stockPanel.classList.toggle('hidden',productMode(ed)==='volume'&&!!v?.fixedColor);
      if(productMode(ed)!=='volume'){
        body.replaceChildren(h('div',{class:'warn small-t'},'Настройки внешнего вида доступны только для объёмных изделий.'),
          h('button',{class:'small danger',type:'button',onclick:()=>{delete o.visual;render();}},'Удалить настройки внешнего вида'));
        return;
      }
      const fixed=h('input',{type:'checkbox',checked:!!v?.fixedColor,disabled:!!v?.heatReveal,'aria-label':'Фиксированный цвет варианта'});
      fixed.onchange=()=>{
        if(fixed.checked)ensure().fixedColor=o.colors[0]?.hex??'#ffffff';
        else if(o.visual)delete o.visual.fixedColor;
        clean();redraw();
      };
      const fixedPicker=h('input',{type:'color',value:v?.fixedColor??'#ffffff','aria-label':'Цвет корпуса варианта'});
      fixedPicker.oninput=()=>{
        const a=ensure();a.fixedColor=fixedPicker.value;
        if(a.heatReveal)a.heatReveal.hotColor=fixedPicker.value;
        refreshMenuPreview();
      };
      const available=validColorMeshes();
      const colors=v?.meshColors??[];
      const free=()=>available.filter(key=>!colors.some(c=>c.meshKey===key)&&!v?.heatReveal?.meshKeys.includes(key));
      const rows=colors.map((item,i)=>{
        const choices=[item.meshKey,...free()];
        const mesh=h('select',{'aria-label':'Меш цвета '+(i+1)},...choices.map(key=>h('option',{value:key,selected:key===item.meshKey},meshDisplayName(ed,key)+(available.includes(key)?'':' (нет подходящей привязки)'))));
        mesh.onchange=()=>{if(v?.menuColorMeshKey===item.meshKey)v.menuColorMeshKey=mesh.value;item.meshKey=mesh.value;redraw();};
        const color=h('input',{type:'color',value:item.color,'aria-label':'Цвет детали '+item.meshKey});
        color.oninput=()=>{item.color=color.value;refreshMenuPreview();};
        return h('div',{class:'row'},mesh,color,h('button',{class:'small danger',type:'button','aria-label':'Удалить цвет детали '+item.meshKey,onclick:()=>{colors.splice(i,1);clean();redraw();}},'×'));
      });
      const add=h('button',{class:'small',type:'button',disabled:!free().length||colors.length>=100,onclick:()=>{
        const next=ensure();(next.meshColors??=[]).push({meshKey:free()[0],color:'#ffffff'});redraw();
      }},'＋ Цвет детали модели');
      const heat=h('input',{type:'checkbox',checked:!!v?.heatReveal,disabled:!v?.heatReveal&&!bindings().some(b=>b.role==='print'),'aria-label':'Демонстрация термохромного покрытия'});
      heat.onchange=()=>{
        if(heat.checked){
          const next=ensure();
          next.fixedColor??='#ffffff';
          next.heatReveal={meshKeys:bindings().filter(b=>b.role==='print').slice(0,100).map(b=>b.mesh),coldColor:'#1a1a1a',hotColor:next.fixedColor};
        }else if(o.visual)delete o.visual.heatReveal;
        clean();redraw();
      };
      const effect=v?.heatReveal;
      const preview=showOption&&ed.glbUrl?h('div',{class:'row'},
        h('button',{class:'small',type:'button',onclick:()=>showOption(o,false)},effect?'Показать холодное покрытие':'Показать на 3D'),
        effect?h('button',{class:'small',type:'button',onclick:()=>showOption(o,true)},'Прогреть'):null):null;
      const heatFields=effect?(()=>{
        const cooler=h('input',{type:'color',value:effect.coldColor,'aria-label':'Цвет холодного покрытия'});
        cooler.oninput=()=>{effect.coldColor=cooler.value;refreshMenuPreview();};
        const eligible=validHeatMeshes().filter(key=>!colors.some(c=>c.meshKey===key));
        const keys=[...new Set([...eligible,...effect.meshKeys])];
        const choices=keys.map(key=>{
          const cb=h('input',{type:'checkbox',checked:effect.meshKeys.includes(key),'aria-label':'Прогрев '+key});
          cb.onchange=()=>{
            if(cb.checked&&effect.meshKeys.length>=100){cb.checked=false;return;}
            effect.meshKeys=cb.checked?[...new Set([...effect.meshKeys,key])]:effect.meshKeys.filter(k=>k!==key);
          };
          return h('label',{class:'row small-t'},cb,meshDisplayName(ed,key)+(eligible.includes(key)?'':' (проверьте привязку)'));
        });
        return h('div',{class:'option-fields'},
          label('Холодный цвет',cooler),
          h('span',{class:'small-t muted'},'После прогрева покрытие приобретает цвет корпуса (см. выше), а принт проявляется. Выберите наружные детали, которые меняют цвет; ручку и внутреннюю часть обычно не включают.'),
          h('div',{class:'option-heat-meshes',style:{maxHeight:'180px',overflowY:'auto'}},...choices),
          !keys.length?h('span',{class:'warn small-t'},'Сначала загрузите модель и настройте привязки мешей.'):null);
      })():null;
      const menuSelect=h('select',{'aria-label':'Цвет в меню'},
        h('option',{value:'',selected:!v?.menuColorMeshKey},'Цвет корпуса (по умолчанию)'),
        ...colors.map(c=>h('option',{value:c.meshKey,selected:c.meshKey===v?.menuColorMeshKey},meshDisplayName(ed,c.meshKey))));
      const menuSwatch=h('span',{class:'sw option-menu-preview','aria-hidden':'true',style:{display:'inline-block',width:'26px',height:'26px',flexShrink:'0'}});
      function refreshMenuPreview(){
        const color=optionMenuColor(ed,o.id);
        menuSwatch.style.backgroundColor=color?.hex??o.colors[0]?.hex??'#ffffff';
        menuSwatch.title=color?.hex??'Цвет корпуса';
      }
      menuSelect.onchange=()=>{
        if(menuSelect.value)ensure().menuColorMeshKey=menuSelect.value;
        else if(o.visual)delete o.visual.menuColorMeshKey;
        clean();refreshMenuPreview();
      };
      refreshMenuPreview();
      body.replaceChildren(
        h('label',{class:'row'},fixed,'Фиксированный цвет корпуса (только этот складской цвет)'),
        ...(v?.fixedColor?[label(effect?'Цвет корпуса после прогрева':'Цвет корпуса',fixedPicker)]:[]),
        h('div',{class:'small-t muted'},'Цвета отдельных непечатных мешей, например внутренней части и ручки.'),
        ...rows,add,
        h('div',{class:'row'},h('div',{class:'grow'},label('Цвет в меню',menuSelect)),menuSwatch),
        h('div',{class:'small-t muted'},'Выберите, цвет какой части показывать в списке вариантов. Это не меняет цвет модели или печати.'),
        ...(!bindings().length?[h('div',{class:'small-t muted'},'Названия деталей станут доступны после загрузки GLB и настройки привязок.')]:[]),
        h('label',{class:'row'},heat,'Термохромное покрытие (хамелеон)'),
        ...(heatFields?[heatFields]:[]),...(preview?[preview]:[]));
    }
    details.append(h('summary',{},'Внешний вид 3D'),body);
    redraw();
    return details;
  }
  function card(o:ProductOption,index:number) {
    const props=h('div',{class:'option-fields'});
    function fields() {
      props.replaceChildren(...o.properties.map((a,i)=>h('div',{class:'row'},
        text(a.name,'Свойство',40,v=>a.name=v),text(a.value,'Значение',100,v=>a.value=v),
        h('button',{class:'small danger','aria-label':'Удалить свойство',onclick:()=>{o.properties.splice(i,1);fields();}},'×'))),
        h('div',{},h('button',{class:'small',disabled:o.properties.length>=12,onclick:()=>{
          o.properties.push({name:'',value:''});fields();
        }},'＋ Свойство')));
    }
    fields();
    const stockPanel=stock(o);
    return h('section',{class:'option-card'},
      h('div',{class:'row'},h('h3',{class:'grow'},'Вариант '+(index+1)),
        h('button',{class:'small',disabled:options.length>=50,onclick:()=>{
          const copy=structuredClone(o);
          copy.id=uuid();copy.name='';copy.rates=emptyRates(starts);
          options.splice(index+1,0,copy);render(copy);
        }},'Дублировать'),
        h('button',{class:'small danger',onclick:()=>{
          if (!confirm('Удалить вариант «'+(o.name || index+1)+'» и его настройки?'+(options.length===1?' Вернутся настройки основной модели.':''))) return;
          options.splice(index,1);render();
        }},'Удалить вариант')),
      label('Название варианта',text(o.name,'Название варианта',80,v=>o.name=v)),
      props,ratesTable(o.rates),stockPanel,
      ...(productMode(ed)==='volume'||o.visual?[appearance(o,stockPanel)]:[]));
  }
  function render(focus?:ProductOption) {
    const included=quotePriceIncludesPrint(ed);
    box.replaceChildren(h('h2',{},included?'Варианты и цены с нанесением':'Варианты и цены изделия'),
      h('div',{class:'muted small-t'},'Цена в рублях за штуку '+(included?'с нанесением':'без печати')+' '+(sizeMode(ed)==='fixed'?'по общему тиражу.':'по сумме всех размеров.')+' Пустая ячейка означает «по запросу».'+(included?' Отдельный расчёт нанесения не требуется.':'')),
      h('div',{class:'muted small-t'},isApparel(ed)?'У вариантов общие лекала и размерная сетка. Для каждого можно задать ткань, плотность и другие свойства. Цвета вне склада доступны под пошив. При тираже ниже минимума клиент сможет отправить заявку на согласование.':'У вариантов общие зоны нанесения и модель. Можно задать материал, объём, характеристики и цвета. Цвета вне склада доступны под заказ. При тираже ниже минимума клиент сможет отправить заявку на согласование.'),
      ...(previousRates ? [h('div',{class:'warn'},'У этой модели были цены по прежней сетке тиражей. Заполните новые ставки перед публикацией.')] : []),
      tierEditor(),
      ...(options.length ? options.map(card) : [ratesTable(baseRates),stock(ed)]),
      h('div',{},h('button',{class:'small',disabled:options.length>=50,onclick:()=>{
        const o:ProductOption={id:uuid(),name:'',properties:[],colors:structuredClone(ed.colors),
          rates:options.length ? emptyRates(starts) : baseRates.slice(),sewingMinimum:ed.sewingMinimum};
        options.push(o);render(o);
      }},'＋ Добавить вариант')));
    if (focus) box.querySelectorAll<HTMLInputElement>('input[aria-label="Название варианта"]')[options.indexOf(focus)]?.focus();
  }
  render();
  return {ratesBox:box,refreshMode:()=>render(),refreshMeshes:()=>render(),validateOptions(){
    if(!validGarmentTierStarts(starts))throw new ApiError('Границы тиража должны строго возрастать, начиная с 1, до 100 000.');
    const problem=optionProblem(options,starts);
    if (problem) throw new ApiError(problem);
    const visualProblem=optionVisualProblems(ed,false)[0];
    if(visualProblem)throw new ApiError(visualProblem);
    if (!validRow(baseRates,starts)) throw new ApiError('Укажите положительные цены с точностью до копейки.');
    if (!validMinimum(ed.sewingMinimum)) throw new ApiError('Укажите целый минимальный тираж от 1 до 100 000.');
    if (new Set(ed.colors.map(c=>c.hex.toLowerCase())).size!==ed.colors.length) throw new ApiError('Складские цвета должны различаться.');
  }};
}
