import type { MultiOrderTotals, Product, PriceResponse } from '../../shared/types';
import { optionLabel } from '../../shared/productOptions';
import { h } from './api';
import { lineProblem, type LocalOrderLine, type MultiOrderSession } from './multiOrderState';
import { MAX_ORDER_DRAFT_ITEMS } from '../../shared/multiOrder';
import './multiOrder.css';

const fmt=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2});
const rub=(n:number)=>fmt(n)+' ₽';
export function multiTotalsText(totals:MultiOrderTotals):string {
  if(totals.total!==null)return rub(totals.total);
  if(totals.knownTotal>0)return 'Рассчитано '+rub(totals.knownTotal)+' · остальное по запросу';
  return 'Стоимость по запросу';
}
export function linePriceText(price:PriceResponse|null,quantity:number):string {
  if(!quantity)return 'Тираж не указан';
  if(!price)return 'Расчёт…';
  if(!price.price)return price.knownGarmentTotal!=null?'Изделия '+rub(price.knownGarmentTotal)+' · нанесение по запросу':'По запросу';
  if(price.price.includesPrint)return rub(price.price.total)+' · с нанесением';
  return price.price.garmentTotal===null?'Рассчитано '+rub(price.price.total)+' + изделия':rub(price.price.total);
}
function thumbnail(product:Product,reuse?:HTMLElement) {
  const key=product.id+':'+product.version;
  if(reuse?.dataset.productVersion===key)return reuse;
  const fallback=h('span',{class:'multi-order-thumb-fallback','aria-hidden':'true'},'◇');
  const box=h('span',{class:'multi-order-thumb','data-product-version':key},fallback);
  if(product.glbUrl) {
    const img=h('img',{alt:'',loading:'lazy',decoding:'async'});
    img.onload=()=>{img.dataset.loaded='1';fallback.hidden=true};
    img.onerror=()=>img.remove();
    img.src='/api/products/'+encodeURIComponent(product.id)+'/thumbnail?v='+encodeURIComponent(String(product.version));
    box.append(img);
  }
  return box;
}
export interface OrderPanelActions {
  toggle:()=>void;
  add:()=>void;
  edit:(id:string)=>void;
  duplicate:(id:string)=>void;
  move:(id:string,delta:-1|1)=>void;
  remove:(id:string)=>void;
  retry:()=>void;
  reload:()=>void;
}
export function orderPanel(items:readonly LocalOrderLine[],activeId:string,session:MultiOrderSession|null,expanded:boolean,busy:boolean,actions:OrderPanelActions,thumbnails:ReadonlyMap<string,HTMLElement>=new Map()):HTMLElement {
  const top=h('div',{class:'multi-order-head'},
    h('button',{type:'button',class:'multi-order-toggle','data-order-action':'toggle','aria-expanded':String(expanded),onclick:actions.toggle},
      h('span',{},'Мой заказ'),h('span',{class:'multi-order-count'},String(items.length)),h('span',{'aria-hidden':'true'},expanded?'⌃':'⌄')),
    h('button',{type:'button',class:'small multi-order-add','data-order-action':'add',disabled:busy||items.length>=MAX_ORDER_DRAFT_ITEMS,
      title:items.length>=MAX_ORDER_DRAFT_ITEMS?'В заказе до 10 позиций':'Добавить изделие',onclick:actions.add},'＋ Добавить'));
  const root=h('section',{class:'multi-order-panel','aria-label':'Мой заказ'},top);
  if(!expanded && !session)return root;
  if(expanded) {
    const list=h('div',{class:'multi-order-lines'});
    for(const [index,line] of items.entries()) {
      const problem=lineProblem(line);
      const issues=[...(line.price?.problems??[]),...(line.price?.warnings??[])];
      const row=h('div',{class:'multi-order-line','data-line-id':line.id,'data-active':String(line.id===activeId)},
        h('button',{type:'button',class:'multi-order-select','data-order-action':'edit','aria-pressed':String(line.id===activeId),
          title:'Редактировать '+line.product.name,disabled:busy,onclick:()=>actions.edit(line.id)},
          thumbnail(line.product,thumbnails.get(line.id)),h('span',{class:'multi-order-copy'},
            h('strong',{},line.product.name),line.id===activeId&&session?h('span',{class:'multi-order-active-label'},'Редактируется'):null,optionLabel(line.product,line.state.optionId,line.state.colorwayId,line.state.colorwayCustomHex)?h('span',{class:'multi-order-option'},optionLabel(line.product,line.state.optionId,line.state.colorwayId,line.state.colorwayCustomHex)!):null,
            h('span',{class:'multi-order-row-price'},line.state.quantity.toLocaleString('ru-RU')+' шт. · '+linePriceText(line.price,line.state.quantity)))),
        problem?h('div',{class:'multi-order-line-note err',title:problem},problem):issues.length?h('div',{class:'multi-order-line-note muted',title:issues.join('\n')},issues[0]+(issues.length>1?' · ещё '+(issues.length-1):'')):null,
        h('div',{class:'multi-order-line-controls'},
          h('button',{type:'button',class:'small','data-order-action':'duplicate','aria-label':'Дублировать позицию '+(index+1),title:'Дублировать',disabled:busy||items.length>=MAX_ORDER_DRAFT_ITEMS,onclick:()=>actions.duplicate(line.id)},'⧉'),
          session?h('button',{type:'button',class:'small','data-order-action':'up','aria-label':'Переместить выше позицию '+(index+1),title:'Выше',disabled:busy||index===0,onclick:()=>actions.move(line.id,-1)},'↑'):null,
          session?h('button',{type:'button',class:'small','data-order-action':'down','aria-label':'Переместить ниже позицию '+(index+1),title:'Ниже',disabled:busy||index===items.length-1,onclick:()=>actions.move(line.id,1)},'↓'):null,
          session?h('button',{type:'button',class:'small danger','data-order-action':'delete','aria-label':'Удалить позицию '+(index+1),title:items.length===1?'Оставьте хотя бы одну позицию':'Удалить',disabled:busy||items.length===1,onclick:()=>actions.remove(line.id)},'✕'):null));
      list.append(row);
    }
    root.append(list);
  }
  if(session) {
    const incomplete=items.filter(line=>!!lineProblem(line)).length;
    root.append(h('div',{class:'multi-order-total','aria-live':'polite'},
      h('strong',{},session.totals?multiTotalsText(session.totals):'Рассчитываем заказ…'),
      h('span',{},items.reduce((sum,line)=>sum+line.state.quantity,0)+' шт. · '+items.length+' поз.'),
      incomplete?h('span',{class:'err'},'Нужно завершить: '+incomplete+' поз.'):null,
      session.error?h('span',{class:'err',role:'alert'},session.error+(session.conflict||session.staleSelection?' Изменения остались в этой вкладке.':' ')):
      h('span',{class:'muted'},session.dirty||session.saving?'Сохранение…':'Заказ сохранён'),
      session.error?h('button',{type:'button',class:'small','data-order-action':session.conflict||session.staleSelection?'reload':'retry',
        onclick:session.conflict||session.staleSelection?actions.reload:actions.retry},session.conflict?'Загрузить сохранённую версию':session.staleSelection?'Обновить каталог':'Повторить сохранение'):null));
  }
  return root;
}
