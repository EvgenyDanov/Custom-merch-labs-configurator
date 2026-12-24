import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Order } from '../../shared/types';
import { orderCaption } from '../lib/telegram';

const order: Order = {
  id: 125, projectId: 'demo', productName: 'Футболка Oversize', status: 'new',
  customer: { name: 'Анна Орлова', phone: '+7 (900) 123-45-67', email: '', vk: 'https://vk.com/anna_test', comment: '' },
  colorName: 'Чёрный', color: '#000000', size: 'XL', technique: 'DTF', quantity: 50,
  price: { qty: 50, perItem: 1500, total: 75000, lines: [], notes: [] },
  problems: [], warnings: [], webhook: 'none', webhookError: '', telegram: 'pending', telegramError: '', createdAt: '',
};

test('Telegram: длинный вариант и размерный ряд не вытесняют контакты и согласование пошива',()=>{
  const customer={...order.customer,name:'А'.repeat(100),vk:undefined,email:'a'.repeat(64)+'@'+'b'.repeat(51)+'.org',comment:'Б'.repeat(2000)};
  const full={...order,customer,productName:'А'.repeat(120),optionLabel:'A & B '.repeat(300),madeToOrder:true,
    needsApproval:true,sewingMinimum:100000,sizeQuantities:Object.fromEntries(Array.from({length:30},(_,i)=>['Размер изделия '+i,1]))};
  for (const target of ['media','text'] as const) {
    const caption=orderCaption(full,target);
    const visible=caption.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&');
    assert.ok(visible.length<=(target==='media'?1024:4096));
    assert.ok(visible.includes(customer.email));
    assert.ok(visible.includes('Нужно согласовать тираж'));
  }
});

test('Telegram: печать без цены изделия и общий итог с ценой изделия', () => {
  const price = {...order.price!, printTotal:11000, garmentTotal:null, total:11000, perItem:220};
  const partial = orderCaption({...order,price}).replace(/\u00a0/g,' ');
  assert.ok(partial.includes('Изделия · по запросу\nПечать · <b>11 000 ₽</b>'));
  const full = orderCaption({...order,price:{...price,garmentTotal:25000,total:36000,perItem:720}}).replace(/\u00a0/g,' ');
  assert.ok(full.includes('Изделия · 25 000 ₽\nПечать · 11 000 ₽\nИтого · <b>36 000 ₽</b>'));
});

test('Telegram: краткий расчёт за тираж и штуку, VK копируется отдельно, пустые поля скрыты', () => {
  const caption = orderCaption(order).replace(/\u00a0/g, ' ');
  assert.equal(caption, [
    '<b>Заявка №125 · Футболка Oversize</b>',
    'Тираж <b>50 шт.</b> · Размер XL',
    'Цвет · Чёрный <code>#000000</code>',
    'Печать · DTF',
    '',
    '<b>Предварительный расчёт</b>',
    '<b>75 000 ₽</b> за тираж · 1 500 ₽/шт.',
    '',
    '<b>Клиент</b>',
    'Имя · <code>Анна Орлова</code>',
    'Телефон · <code>+7 (900) 123-45-67</code>',
    'VK · <code>https://vk.com/anna_test</code>',
  ].join('\n'));
});

test('Telegram: безопасная разметка, почта и многострочный комментарий копируются по отдельности', () => {
  const customer = { ...order.customer, vk: undefined, email: 'a&b@example.org', comment: 'Первый\n</code><b>второй</b>' };
  const caption = orderCaption({ ...order, price: null, productName: 'A & B', customer });
  assert.ok(caption.includes('A &amp; B'));
  assert.ok(caption.includes('Стоимость по запросу'));
  assert.ok(caption.includes('Почта · <code>a&amp;b@example.org</code>'));
  assert.ok(caption.endsWith('<code>Первый\n&lt;/code&gt;&lt;b&gt;второй&lt;/b&gt;</code>'));
  assert.doesNotMatch(caption, /VK ·|Telegram ·|₽/);
});

test('Telegram: лимит подписи учитывает разметку и эмодзи, длинный комментарий не обрезает контакты', () => {
  const email = 'a'.repeat(64) + '@' + 'b'.repeat(51) + '.org';
  const customer = { ...order.customer, vk: undefined, email, comment: '🚀 & '.repeat(400) };
  const caption = orderCaption({ ...order, customer });
  assert.ok(caption.includes('<code>' + email + '</code>'));
  assert.ok(caption.endsWith('…</code>\nПолностью в ТЗ.'));
  const visible = caption.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
  assert.ok(visible.length <= 1024 && visible.length >= 1023);
  assert.doesNotMatch(visible, /[\ud800-\udfff]/u);
  const text = orderCaption({ ...order, customer }, 'text');
  assert.ok(text.endsWith('<code>' + '🚀 &amp; '.repeat(400) + '</code>'));
  assert.ok(!text.includes('Полностью в ТЗ.'));
});


test('Telegram: длинный код поставщика никогда не обрезается в лимите подписи',()=>{
  const code='TEST-'+ 'X'.repeat(75),supplier='П'.repeat(100),paletteName='Н'.repeat(100);
  const customer={...order.customer,name:'А'.repeat(100),vk:undefined,email:'a'.repeat(64)+'@'+'b'.repeat(51)+'.org',comment:'Б'.repeat(2000)};
  const full:Order={...order,customer,productName:'А'.repeat(120),optionLabel:'A & B '.repeat(300),madeToOrder:true,
    needsApproval:true,sewingMinimum:100000,sizeQuantities:Object.fromEntries(Array.from({length:30},(_,i)=>['Размер изделия '+i,1])),
    supplierColor:{paletteId:'fake-palette',colorId:'fake-color',supplier,paletteName,code,hex:'#000000'}};
  for (const target of ['media','text'] as const) {
    const caption=orderCaption(full,target);
    const visible=caption.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&');
    assert.ok(visible.length<=(target==='media'?1024:4096),String(visible.length));
    assert.ok(caption.includes('<code>'+code+'</code>'));
    assert.ok(visible.includes(customer.email));
    assert.ok(visible.includes('Нужно согласовать тираж'));
  }
});
