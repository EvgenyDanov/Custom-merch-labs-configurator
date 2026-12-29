import type { MultiOrderItemSummary, Order } from '../../shared/types';
import { sewingLabel } from '../../shared/productOptions';
import { sizeMode } from '../../shared/productMode';
import { bundledPrintSubtotal } from '../../shared/multiOrder';

const escapeHtml=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const short=(s:string,n:number)=>s.length<=n?s:s.slice(0,Math.max(0,n-1)).replace(/[\uD800-\uDBFF]$/,'')+'…';
const value=(s:string,n:number)=>escapeHtml(short(s,n));
const copyable=(s:string)=>'<code>'+escapeHtml(s)+'</code>';
const rub=(amount:number)=>amount.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
export const telegramVisibleLength=(s:string)=>s.replace(/<\/?(?:b|code)>/g,'').replace(/&(?:amp|lt|gt);/g,'x').length;

function itemCaption(item:MultiOrderItemSummary,index:number,compact:boolean) {
  const price=item.price.price;
  const amount=price
    ? price.includesPrint?'С нанесением '+rub(price.total):price.garmentTotal===null?'Печать '+rub(price.total)+'; изделие по запросу':rub(price.total)
    : item.price.knownGarmentTotal!==undefined?'Изделия '+rub(item.price.knownGarmentTotal)+'; печать по запросу':'по запросу';
  const sizelist=Object.entries(item.sizeQuantities??{}).filter(([,n])=>n).map(([name,n])=>name+' × '+n).join(' · ');
  const sizes=sizeMode(item)==='fixed'?'':sizelist||item.size;
  const hex=item.color.toUpperCase();
  // Never abbreviate a displayed supplier SKU. If the entire row doesn't fit,
  // omit the row and tell the recipient where the complete positions are.
  const color=item.supplierColor
    ? copyable(item.supplierColor.code)+' · '+(!compact?value(item.supplierColor.supplier,45)+' · ':'')+copyable(hex)
    : (!compact&&item.colorName&&item.colorName.toUpperCase()!==hex?value(item.colorName,45)+' · ':'')+copyable(hex);
  const warnings=item.price.problems.length+item.price.warnings.length;
  return [
    (index+1)+'. <b>'+value(item.productName,compact?72:120)+'</b> · '+item.quantity+' шт.',
    ...(item.optionLabel?['Вариант · '+value(item.optionLabel,compact?50:180)]:[]),
    ...(sizes?['Размеры · '+value(sizes,compact?55:180)]:[]),
    (item.colorwayId?'Цвет корпуса · ':'Цвет · ')+color+(item.menuColor&&item.menuColor.hex.toUpperCase()!==hex?' · сочетание '+copyable(item.menuColor.hex.toUpperCase()):''),
    'Нанесение · '+value(item.technique,compact?40:90),
    'Цена · <b>'+amount+'</b>',
    ...(item.madeToOrder?['<b>'+escapeHtml(sewingLabel(item))+'</b>']:item.needsApproval?['<b>Нужно согласование</b>']:[]),
    ...(warnings?['Замечаний · '+warnings]:[]),
  ].join('\n');
}

/** One caption per order. The contact block and honest totals get priority over item summaries. */
export function multiOrderCaption(order:Order,target:'media'|'text'):string {
  const items=order.items??[], totals=order.multiTotals, c=order.customer;
  // Leave space for the document-generation failure message appended by deliver().
  const media=target==='media', limit=media?1024:4000;
  const quantity=totals?.quantity??items.reduce((sum,item)=>sum+item.quantity,0);
  const bundled=bundledPrintSubtotal(items);
  const blank=totals?Math.max(0,Math.round((totals.knownGarmentTotal-bundled)*100)/100):0;
  const header=[
    '<b>Заявка №'+order.id+' · Позиций: '+items.length+'</b>',
    'Общий тираж · <b>'+quantity+' шт.</b>',
    totals&&totals.total!==null?'<b>Предварительно · '+rub(totals.total)+'</b>':'<b>Общая стоимость по запросу</b>',
    ...(!totals||totals.total!==null||!totals.knownTotal?[]:['Известная часть · '+rub(totals.knownTotal)]),
    ...(totals&&totals.knownPrintTotal>0?[(bundled?'Печать отдельно':'Печать')+' · '+rub(totals.knownPrintTotal)]:[]),
    ...(totals&&blank>0?[(bundled?'Изделия без нанесения':'Изделия')+' · '+rub(blank)]:[]),
    ...(totals&&bundled>0?['Изделия с нанесением · '+rub(bundled)]:[]),
    ...(totals?.unpricedItems?['Нужен расчёт позиций · '+totals.unpricedItems]:[]),
  ].join('\n');
  const contacts=[
    '<b>Клиент</b>',
    'Имя · '+copyable(c.name),
    'Телефон · '+copyable(c.phone),
    ...(c.telegram?['Telegram · '+copyable(c.telegram)]:[]),
    ...(c.vk?['VK · '+copyable(c.vk)]:[]),
    ...(c.email?['Почта · '+copyable(c.email)]:[]),
  ].join('\n');
  const reference=media?'в ТЗ':'в заявке админки';
  const commentTitle='\n\n<b>Комментарий</b>\n';
  const commentRef='\n\nКомментарий полностью '+reference+'.';
  const omitted=(n:number)=>n?'Осталось позиций: '+n+' · полностью '+reference+'.': '';
  const shown:string[]=[];
  let comment=c.comment?media?commentRef:commentTitle+copyable(c.comment):'';
  const base=(rows:readonly string[],remaining:number)=>[
    header,...(rows.length?['<b>Позиции</b>\n'+rows.join('\n\n')]:[]),
    ...(remaining?[omitted(remaining)]:[]),contacts,
  ].join('\n\n');

  // A validated comment fits in the fallback text. Keep a defensive limit for
  // imported or older records with unexpected lengths.
  if(!media&&c.comment&&telegramVisibleLength(base([],items.length)+comment)>limit) {
    const room=limit-telegramVisibleLength(base([],items.length)+commentTitle+commentRef);
    comment=room>0?commentTitle+copyable(short(c.comment,room))+commentRef:commentRef;
  }
  for(const [index,item] of items.entries()) {
    const variants=media?[itemCaption(item,index,true)]:[itemCaption(item,index,false),itemCaption(item,index,true)];
    const remaining=items.length-index-1;
    const candidate=variants.find(row=>telegramVisibleLength(base([...shown,row],remaining)+comment)<=limit);
    if(!candidate)break;
    shown.push(candidate);
  }
  const body=base(shown,items.length-shown.length);
  if(media&&c.comment) {
    if(telegramVisibleLength(body+commentTitle+copyable(c.comment))<=limit)comment=commentTitle+copyable(c.comment);
    else {
      const room=limit-telegramVisibleLength(body+commentTitle+commentRef);
      if(room>=22)comment=commentTitle+copyable(short(c.comment,room))+commentRef;
    }
  }
  return body+comment;
}
