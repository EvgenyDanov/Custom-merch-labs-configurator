import type { Product, ProductOption } from '../../shared/types';
import { emptyRates, garmentRanges, optionProblem, validMinimum, validRow } from '../../shared/productOptions';
import { isDarkColor } from '../../shared/colors';
import { isApparel, sizeMode } from '../../shared/productMode';
import { ApiError, h, uuid } from './api';

export function optionEditor(ed:Product) {
  const box=h('section',{class:'card option-editor'});
  const options=ed.options ??= [];
  const previousRates=ed.garmentRates?.length===7 && ed.garmentRates.some(n=>n!==null);
  if (!validRow(ed.garmentRates)) ed.garmentRates=emptyRates();
  const baseRates=ed.garmentRates;
  const label=(title:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},title),input);
  function text(value:string,title:string,maxLength:number,on:(v:string)=>void) {
    const input=h('input',{type:'text',value,maxLength,placeholder:title,'aria-label':title});
    input.oninput=()=>on(input.value);
    return input;
  }
  function ratesTable(row:ProductOption['rates']) {
    return h('div',{class:'scroll-x'},h('table',{class:'t variant-rates'},
      h('thead',{},h('tr',{},...garmentRanges.map(range=>h('th',{},range+' шт.')))),
      h('tbody',{},h('tr',{},...row.map((v,i)=>{
        const input=h('input',{type:'number',step:0.01,min:0.01,max:1000000,value:v ?? '',placeholder:'—','aria-label':'Цена за '+garmentRanges[i]+' шт.'});
        input.oninput=()=>row[i]=input.value==='' && !input.validity.badInput ? null : input.valueAsNumber;
        return h('td',{},input);
      })))));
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
    return h('section',{class:'option-card'},
      h('div',{class:'row'},h('h3',{class:'grow'},'Вариант '+(index+1)),
        h('button',{class:'small',disabled:options.length>=50,onclick:()=>{
          const copy=structuredClone(o);
          copy.id=uuid();copy.name='';copy.rates=emptyRates();
          options.splice(index+1,0,copy);render(copy);
        }},'Дублировать'),
        h('button',{class:'small danger',onclick:()=>{
          if (!confirm('Удалить вариант «'+(o.name || index+1)+'» и его настройки?'+(options.length===1?' Вернутся настройки основной модели.':''))) return;
          options.splice(index,1);render();
        }},'Удалить вариант')),
      label('Название варианта',text(o.name,'Название варианта',80,v=>o.name=v)),
      props,ratesTable(o.rates),stock(o));
  }
  function render(focus?:ProductOption) {
    box.replaceChildren(h('h2',{},'Варианты и цены изделия'),
      h('div',{class:'muted small-t'},sizeMode(ed)==='fixed'?'Цена в рублях за штуку без печати по общему тиражу. Пустая ячейка означает «по запросу».':'Цена в рублях за штуку без печати по сумме всех размеров. Пустая ячейка означает «по запросу».'),
      h('div',{class:'muted small-t'},isApparel(ed)?'У вариантов общие лекала и размерная сетка. Для каждого можно задать ткань, плотность и другие свойства. Цвета вне склада доступны под пошив. При тираже ниже минимума клиент сможет отправить заявку на согласование.':'У вариантов общие зоны нанесения и модель. Можно задать материал, объём, характеристики и цвета. Цвета вне склада доступны под заказ. При тираже ниже минимума клиент сможет отправить заявку на согласование.'),
      ...(previousRates ? [h('div',{class:'warn'},'У этой модели были цены по прежней сетке тиражей. Заполните новые ставки перед публикацией.')] : []),
      ...(options.length ? options.map(card) : [ratesTable(baseRates),stock(ed)]),
      h('div',{},h('button',{class:'small',disabled:options.length>=50,onclick:()=>{
        const o:ProductOption={id:uuid(),name:'',properties:[],colors:structuredClone(ed.colors),
          rates:options.length ? emptyRates() : baseRates.slice(),sewingMinimum:ed.sewingMinimum};
        options.push(o);render(o);
      }},'＋ Добавить вариант')));
    if (focus) box.querySelectorAll<HTMLInputElement>('input[aria-label="Название варианта"]')[options.indexOf(focus)]?.focus();
  }
  render();
  return {ratesBox:box,refreshMode:()=>render(),validateOptions(){
    const problem=optionProblem(options);
    if (problem) throw new ApiError(problem);
    if (!validRow(baseRates)) throw new ApiError('Укажите положительные цены с точностью до копейки.');
    if (!validMinimum(ed.sewingMinimum)) throw new ApiError('Укажите целый минимальный тираж от 1 до 100 000.');
    if (new Set(ed.colors.map(c=>c.hex.toLowerCase())).size!==ed.colors.length) throw new ApiError('Складские цвета должны различаться.');
  }};
}
