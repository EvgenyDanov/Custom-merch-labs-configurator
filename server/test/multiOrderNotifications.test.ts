import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Db, TelegramDeliveryProgress } from '../lib/db';
import type { MultiOrderItemSummary, Order, PriceResponse } from '../../shared/types';
import { orderCaption, Telegram } from '../lib/telegram';
import { telegramVisibleLength } from '../lib/telegramMultiOrder';
import { sendOrderWebhook } from '../lib/webhook';

const quoted:PriceResponse={price:null,problems:['Стоимость по запросу'],warnings:[]};
const partial:PriceResponse={price:{qty:2,perItem:430,total:860,printTotal:860,garmentTotal:null,lines:[],notes:[]},problems:[],warnings:['Принт обрезан']};
const full:PriceResponse={price:{qty:3,perItem:500,total:1500,printTotal:900,garmentTotal:600,lines:[],notes:[]},problems:[],warnings:[]};
const supplierColor={paletteId:'palette-test',colorId:'sample-test',code:'TEST-ART-55',supplier:'Тестовый поставщик',paletteName:'Тестовая палитра',hex:'#223344'};
const items:MultiOrderItemSummary[]=[
  {id:'item-1',productName:'Футболка <тест>',productMode:'apparel',optionLabel:'Хлопок & плотный',size:'M',sizeQuantities:{M:1,L:1},color:'#223344',
    supplierColor,technique:'ДТФ-печать',quantity:2,price:partial,madeToOrder:true,sewingMinimum:5,needsApproval:true},
  {id:'item-2',productName:'Кружка',productMode:'volume',sizeMode:'fixed',size:'Единый',color:'#ffffff',technique:'Сублимация',quantity:1,price:quoted},
  {id:'item-3',productName:'Шоппер',productMode:'flat',sizeMode:'fixed',size:'Единый',color:'#eeeeee',technique:'ДТФ-печать',quantity:3,price:full},
];
const legacy:Order={
  id:9,projectId:'legacy-project',customer:{name:'Тест Клиент',phone:'+7 900 123-45-67',email:'client@example.test',comment:'Комментарий & <текст>'},
  status:'new',productName:'Одиночное изделие',size:'M',sizeQuantities:{M:2},color:'#223344',
  supplierColor,technique:'ДТФ-печать',quantity:2,price:partial.price,problems:[],warnings:partial.warnings,
  telegram:'none',telegramError:'',webhook:'none',webhookError:'',createdAt:'2026-12-25T10:00:00.000Z',
};
const multi:Order={...legacy,items,multiTotals:{quantity:6,knownTotal:2360,knownPrintTotal:1760,knownGarmentTotal:600,total:null,unpricedItems:2},
  // The legacy columns must never substitute the first position for the whole order.
  productName:'НЕ ПОКАЗЫВАТЬ СТАРОЕ ПОЛЕ',quantity:2,price:partial.price,
  problems:['Позиция 2: по запросу'],warnings:['Позиция 1: принт обрезан']};
const plain=(text:string)=>text.replace(/\u00a0/g,' ').replace(/\u202f/g,' ');
const html=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

test('Многопозиционная подпись: общая сумма не подменяется первой позицией, неизвестные части честно отмечены',()=>{
  const text=plain(orderCaption(multi,'text'));
  assert.match(text,/Заявка №9 · Позиций: 3/);
  assert.match(text,/Общий тираж · <b>6 шт\.<\/b>/);
  assert.match(text,/Общая стоимость по запросу/);
  assert.match(text,/Известная часть · 2 360 ₽/);
  assert.match(text,/Печать · 1 760 ₽/);
  assert.match(text,/Изделия · 600 ₽/);
  assert.match(text,/Нужен расчёт позиций · 2/);
  assert.match(text,/Футболка &lt;тест&gt;/);
  assert.match(text,/Хлопок &amp; плотный/);
  assert.match(text,/<code>TEST-ART-55<\/code>/);
  assert.match(text,/M × 1 · L × 1/);
  assert.match(text,/Кружка/);
  assert.match(text,/Сублимация/);
  assert.match(text,/Шоппер/);
  assert.match(text,/Печать 860 ₽; изделие по запросу/);
  assert.doesNotMatch(text,/Единый|НЕ ПОКАЗЫВАТЬ/);
  assert.match(text,/<code>Комментарий &amp; &lt;текст&gt;<\/code>/);
  const known={...multi,items:[items[2]],multiTotals:{quantity:3,knownTotal:1500,knownPrintTotal:900,knownGarmentTotal:600,total:1500,unpricedItems:0}};
  const complete=plain(orderCaption(known));
  assert.match(complete,/Предварительно · 1 500 ₽/);
  assert.doesNotMatch(complete,/Общая стоимость по запросу/);
});

test('Лимит Telegram на большой список учитывает UTF-16 и не сокращает контакты, артикул и полный текст комментария в резервном сообщении',()=>{
  const comment='🧵&<'.repeat(400);
  const customer={name:'Тест Клиент '+('Ф'.repeat(80)),phone:'+7 900 123-45-67',telegram:'@test_universal_client',vk:'https://vk.com/'+('t'.repeat(70)),email:'client-'+('u'.repeat(40))+'@example.test',comment};
  const longItems=Array.from({length:20},(_,i):MultiOrderItemSummary=>({...items[0],id:'item-'+i,productName:'Длинное изделие '+i+' '+('Я'.repeat(100)),optionLabel:'Материал & '+('A'.repeat(300)),supplierColor:{...supplierColor,code:'SKU-'+i+'-'+('1'.repeat(75))},
    sizeQuantities:Object.fromEntries(Array.from({length:15},(_,j)=>['Размер-'+j+'-Длинный',1]))}));
  const order={...multi,customer,items:longItems,multiTotals:{quantity:40,knownTotal:17200,knownPrintTotal:17200,knownGarmentTotal:0,total:null,unpricedItems:20}};
  for(const target of ['media','text'] as const) {
    const caption=orderCaption(order,target);
    assert.ok(telegramVisibleLength(caption)<=(target==='media'?1024:4000));
    for(const field of [customer.name,customer.phone,customer.telegram,customer.vk,customer.email])assert.ok(caption.includes('<code>'+html(field)+'</code>'));
    assert.match(caption,/Осталось позиций: \d+ · полностью/);
    const skuMatches=[...caption.matchAll(/<code>(SKU-[^<]+)<\/code>/g)].map(m=>m[1]);
    for(const sku of skuMatches)assert.ok(longItems.some(item=>item.supplierColor?.code===sku),'Supplier code is never truncated');
    assert.equal((caption.match(/<code>/g)??[]).length,(caption.match(/<\/code>/g)??[]).length);
    assert.equal((caption.match(/<b>/g)??[]).length,(caption.match(/<\/b>/g)??[]).length);
    if(target==='text')assert.ok(caption.includes('<code>'+html(comment)+'</code>'));
    else assert.match(caption,/Комментарий полностью в ТЗ/);
  }
});

test('Webhook: многопозиционная заявка получает явные позиции и неполный итог, одиночный контракт сохранён',async t=>{
  const received:Record<string,unknown>[]=[];
  const server=createServer((req,res)=>{
    let data='';req.setEncoding('utf8');req.on('data',chunk=>data+=chunk);
    req.on('end',()=>{received.push(JSON.parse(data));res.end('ok');});
  }).listen(0,'127.0.0.1');
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const cfg={url:'http://127.0.0.1:'+(server.address() as AddressInfo).port,publicUrl:'https://example.test/'};
  assert.equal(await sendOrderWebhook(cfg,multi),null);
  const cart=received[0];
  assert.equal(cart.event,'order.created');
  assert.equal(cart.orderId,multi.id);
  assert.deepEqual(cart.customer,multi.customer);
  assert.equal(cart.quantity,6);
  assert.equal(cart.total,null);
  assert.deepEqual(cart.items,JSON.parse(JSON.stringify(items)));
  assert.deepEqual(cart.multiTotals,multi.multiTotals);
  assert.deepEqual(cart.problems,multi.problems);
  assert.deepEqual(cart.warnings,multi.warnings);
  assert.equal(cart.adminUrl,'https://example.test/admin.html#order=9');
  for(const key of ['product','productMode','sizeMode','option','size','sizeQuantities','color','colorName','supplierColor','technique','perItem','printTotal','garmentTotal'])assert.ok(!(key in cart),key);
  assert.equal(await sendOrderWebhook(cfg,legacy),null);
  assert.deepEqual(received[1],{
    event:'order.created',orderId:legacy.id,createdAt:legacy.createdAt,customer:legacy.customer,
    product:legacy.productName,size:legacy.size,sizeQuantities:legacy.sizeQuantities,color:legacy.color,supplierColor,
    technique:legacy.technique,quantity:legacy.quantity,total:860,perItem:430,printTotal:860,garmentTotal:null,
    problems:legacy.problems,warnings:legacy.warnings,adminUrl:'https://example.test/admin.html#order=9'
  });
});

test('Telegram передаёт один комплект документов по общей заявке и сохраняет контакты при ошибке генерации',async()=>{
  const store=new Map<string,string>();
  let preview:{bot:string;chatId:number;messageId:number}|null=null;
  let progress:TelegramDeliveryProgress|null=null;
  const db={
    getSetting:(key:string)=>store.get(key),
    setSetting:(key:string,v:string)=>store.set(key,v),
    getTelegramPreview:()=>preview,
    setTelegramPreview:(_id:number,bot:string,chatId:number,messageId:number)=>{preview={bot,chatId,messageId};},
    getTelegramProgress:()=>progress,
    setTelegramProgress:(_id:number,v:TelegramDeliveryProgress)=>{progress=v;},
  } as unknown as Db;
  const photos:FormData[]=[], media:FormData[]=[], messages:string[]=[];
  const request:typeof fetch=async(url,init)=>{
    const method=String(url).split('/').pop();
    if(method==='getMe')return Response.json({ok:true,result:{username:'Multi_smoke_bot'}});
    if(method==='getUpdates')return Response.json({ok:true,result:[{message:{text:'/start',chat:{id:123,type:'private'},from:{id:123,is_bot:false,username:'smoke_receiver'}}}]});
    if(method==='sendPhoto'){assert.ok(init?.body instanceof FormData);photos.push(init.body);return Response.json({ok:true,result:{message_id:77}});}
    if(method==='sendMediaGroup'){assert.ok(init?.body instanceof FormData);media.push(init.body);return Response.json({ok:true,result:[]});}
    if(method==='sendMessage'){messages.push(JSON.parse(String(init?.body)).text);return Response.json({ok:true,result:{message_id:88}});}
    assert.fail('Unexpected outbound call');
  };
  const bot=new Telegram(db,'synthetic-only-passphrase',request);
  bot.save({bot:'Multi_smoke_bot',account:'smoke_receiver',token:'123456:'+('A'.repeat(40))});
  await bot.test();
  const pdf=Uint8Array.from([1,2,3,4]),zip=Buffer.from([5,6,7,8]);
  await bot.deliver(multi,async()=>({pdf,zip,preview:Buffer.from([9]),basename:'multi-order-test'}));
  assert.equal(photos.length,1);assert.equal(media.length,1);
  assert.equal(photos[0].get('caption'),orderCaption(multi));
  assert.deepEqual(JSON.parse(String(media[0].get('reply_parameters'))),{message_id:77,allow_sending_without_reply:true});
  assert.deepEqual(new Uint8Array(await (media[0].get('pdf') as Blob).arrayBuffer()),pdf);
  assert.deepEqual(Buffer.from(await (media[0].get('zip') as Blob).arrayBuffer()),zip);
  // No photo: one caption on the PDF, not on both documents.
  preview=null;progress=null;
  await bot.deliver(multi,async()=>({pdf,zip,basename:'multi-order-test'}));
  assert.equal(photos.length,1);assert.equal(media.length,2);
  const group=JSON.parse(String(media[1].get('media')));
  assert.equal(group.length,2);assert.equal(group[0].caption,orderCaption(multi));assert.equal(group[1].caption,undefined);
  preview=null;progress=null;
  await assert.rejects(bot.deliver(multi,async()=>{throw new Error('test generation failure');}));
  const fallback=messages.at(-1)!,header=messages.at(-2)!;
  assert.ok(telegramVisibleLength(fallback)<=4096&&telegramVisibleLength(header)<=4096);
  assert.ok(fallback.includes('Файлы недоступны.'));
  assert.ok(header.includes(copyableForTest(multi.customer.phone)));
  assert.ok(header.includes(copyableForTest(multi.customer.comment)));
});

function copyableForTest(value:string){return '<code>'+html(value)+'</code>';}
test('Включённая сублимация: одно и смешанное уведомления различают пакетную и отдельную цену печати',async t=>{
  const bundledPrice:PriceResponse={price:{qty:1,perItem:660,total:660,garmentTotal:660,printTotal:0,
    includesPrint:true,lines:[],notes:['Нанесение включено в стоимость изделия.']},problems:[],warnings:[]};
  const bundledItem={...items[1],price:bundledPrice};
  const single:Order={...legacy,productName:'Кружка',productMode:'volume',sizeMode:'fixed',quantity:1,price:bundledPrice.price,technique:'Сублимация'};
  const one=plain(orderCaption(single));
  assert.match(one,/Изделия с нанесением · <b>660 ₽<\/b>/);
  assert.doesNotMatch(one,/Печать · 0 ₽|Печать и итоговая стоимость по запросу/);
  const cart:Order={...multi,items:[bundledItem,items[2]],multiTotals:{quantity:4,knownTotal:2160,knownPrintTotal:900,
    knownGarmentTotal:1260,total:2160,unpricedItems:0}};
  const combined=plain(orderCaption(cart,'text'));
  assert.match(combined,/Печать отдельно · 900 ₽/);
  assert.match(combined,/Изделия без нанесения · 600 ₽/);
  assert.match(combined,/Изделия с нанесением · 660 ₽/);
  assert.match(combined,/С нанесением 660 ₽/);
  const allBundled:Order={...cart,items:[bundledItem],multiTotals:{quantity:1,knownTotal:660,knownPrintTotal:0,knownGarmentTotal:660,total:660,unpricedItems:0}};
  const all=plain(orderCaption(allBundled,'text'));
  assert.match(all,/Изделия с нанесением · 660 ₽/);
  assert.doesNotMatch(all,/Печать отдельно|Изделия без нанесения/);
  const received:any[]=[];
  const server=createServer((req,res)=>{let body='';req.on('data',c=>body+=c);req.on('end',()=>{received.push(JSON.parse(body));res.writeHead(204);res.end();});}).listen(0,'127.0.0.1');
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const cfg={url:'http://127.0.0.1:'+(server.address() as AddressInfo).port};
  assert.equal(await sendOrderWebhook(cfg,single),null);
  assert.equal(received[0].includesPrint,true);
  assert.equal(received[0].total,660);
  assert.equal(await sendOrderWebhook(cfg,cart),null);
  assert.equal(received[1].items[0].price.price.includesPrint,true);
  assert.equal(received[1].total,2160);
});


test('Telegram: лимит 50 МБ по каждому файлу, обе ссылки, раздельный бюджет, частичные повторы',async()=>{
  const store=new Map<string,string>();
  let preview:{bot:string;chatId:number;messageId:number}|null=null,progress:TelegramDeliveryProgress|null=null;
  const db={
    getSetting:(key:string)=>store.get(key),
    setSetting:(key:string,value:string)=>store.set(key,value),
    getTelegramPreview:()=>preview,
    setTelegramPreview:(_id:number,bot:string,chatId:number,messageId:number)=>{preview={bot,chatId,messageId};},
    getTelegramProgress:()=>progress,
    setTelegramProgress:(_id:number,value:TelegramDeliveryProgress)=>{progress=value;},
  } as unknown as Db;
  const calls:Array<{method:string;type?:string;size?:number;text?:string}>=[];
  let transientZip=false;
  const request:typeof fetch=async(url,init)=>{
    const method=String(url).split('/').pop()!;
    if(method==='getMe')return Response.json({ok:true,result:{username:'Multi_smoke_bot'}});
    if(method==='getUpdates')return Response.json({ok:true,result:[{message:{text:'/start',chat:{id:123,type:'private'},from:{id:123,is_bot:false,username:'smoke_receiver'}}}]});
    if(method==='sendMessage'){
      const body=JSON.parse(String(init?.body));
      calls.push({method,text:body.text});
      return Response.json({ok:true,result:{message_id:90}});
    }
    if(method==='sendDocument'){
      const file=(init?.body as FormData).get('document') as File;
      calls.push({method,type:file.type,size:file.size});
      if(transientZip&&file.type==='application/zip')throw new Error('test network fail');
      return Response.json({ok:true,result:{message_id:77}});
    }
    if(method==='sendMediaGroup'){calls.push({method});return Response.json({ok:true,result:[{},{}]});}
    assert.fail('Unexpected outbound call');
  };
  const bot=new Telegram(db,'synthetic-only-passphrase',request);
  bot.save({bot:'Multi_smoke_bot',account:'smoke_receiver',token:'123456:'+('A'.repeat(40))});
  await bot.test();
  const tiny=Buffer.from([1,2,3]),big=Buffer.alloc(50_000_001);
  const links=(format:'pdf'|'zip')=>'https://example.test/download-order#'+(format==='pdf'?'p':'z').repeat(43);
  const reset=()=>{preview=null;progress=null;calls.length=0;};
  for(const [pdf,zip,expectedDoc,expectedLink] of [
    [tiny,big,'application/pdf','zip'],
    [big,tiny,'application/zip','pdf'],
    [big,big,undefined,'both'],
  ] as const){
    reset();
    assert.equal(await bot.deliver(multi,async()=>({pdf,zip,basename:'oversize'}),links),true);
    assert.deepEqual(calls.filter(c=>c.method==='sendDocument').map(c=>c.type),expectedDoc?[expectedDoc]:[]);
    assert.equal(calls.some(c=>c.method==='sendMediaGroup'),false);
    const sent=calls.at(-1)?.text??'';
    assert.equal(sent.includes(links('pdf')),expectedLink==='pdf'||expectedLink==='both');
    assert.equal(sent.includes(links('zip')),expectedLink==='zip'||expectedLink==='both');
  }
  reset();
  assert.equal(await bot.deliver(multi,async()=>({pdf:big.subarray(0,50_000_000),zip:tiny,basename:'boundary'}),links),false);
  assert.deepEqual(calls.filter(c=>c.method==='sendDocument').map(c=>c.size),[50_000_000,tiny.length]);
  reset();
  await assert.rejects(bot.deliver(multi,async()=>({pdf:tiny,zip:big,basename:'no-https'})),/HTTPS/);
  assert.equal(calls.filter(c=>c.type==='application/pdf').length,1);
  assert.equal(await bot.deliver(multi,async()=>({pdf:tiny,zip:big,basename:'configured'}),links),true);
  assert.equal(calls.filter(c=>c.type==='application/pdf').length,1);
  reset();
  // Generate failed full archive: stand-alone PDF gets through, but do not
  // create a ZIP link that would fail on the same protected export route.
  await assert.rejects(bot.deliver(multi,async()=>{throw new Error('archive generation');},links,
    async()=>({pdf:tiny,basename:'only-pdf'})),/полный комплект/);
  assert.equal(calls.filter(c=>c.type==='application/pdf').length,1);
  assert.ok(calls.every(c=>!c.text?.includes(links('zip'))));
  reset();
  transientZip=true;
  const atLimit=big.subarray(0,50_000_000);
  await assert.rejects(bot.deliver(multi,async()=>({pdf:tiny,zip:atLimit,basename:'retry'}),links),/Нет ответа/);
  transientZip=false;
  assert.equal(await bot.deliver(multi,async()=>({pdf:tiny,zip:atLimit,basename:'retry'}),links),false);
  assert.equal(calls.filter(c=>c.type==='application/pdf').length,1);
  assert.equal(calls.filter(c=>c.type==='application/zip').length,2);
  // A partial delivery may already contain a link. Do not duplicate it
  // while valid, but never declare a link older than seven days delivered.
  for(const expired of [false,true]){
    reset();
    await assert.rejects(bot.deliver(multi,async()=>{throw new Error('archive generation');},links,
      async()=>({pdf:big,basename:'only-large-pdf'})),/полный комплект/);
    const partialProgress=progress as TelegramDeliveryProgress|null;
    assert.ok(partialProgress?.pdfLink);
    if(expired)partialProgress.pdfLink=Date.now()-1;
    calls.length=0;
    assert.equal(await bot.deliver(multi,async()=>({pdf:big,zip:big,basename:'recovered'}),links),true);
    assert.ok(calls.at(-1)?.text?.includes(links('zip')));
    assert.equal(calls.at(-1)?.text?.includes(links('pdf')),expired);
  }
  reset();
  await bot.deliver(multi,async()=>({pdf:tiny,zip:tiny,basename:'album'}),links);
  const albumCount=calls.filter(c=>c.method==='sendMediaGroup').length;
  // Simulate process interruption after successful Telegram response, before finish.
  await bot.deliver(multi,async()=>{assert.fail('Previously acknowledged album should not regenerate');},links);
  assert.equal(calls.filter(c=>c.method==='sendMediaGroup').length,albumCount);
});
