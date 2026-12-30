import { sewingLabel } from '../../shared/productOptions';
import { multiOrderCaption } from './telegramMultiOrder';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import type { Order, TelegramSettings } from '../../shared/types';
import { telegramProfile } from '../../shared/contact';
import { HttpError } from './guards';
import { ORDER_DOWNLOAD_LINK_TTL_MS, type Db, type OrderDownloadFormat, type TelegramDeliveryProgress } from './db';
import { proxyDefaults, type ProxySettings } from '../../shared/telegramProxy';
import { parseProxy, viaProxy } from './telegramProxy';

interface Config {
  bot: string;
  account: string;
  secret: string;
  chatId?: number;
}
interface Update {
  message?: {
    text?: string;
    chat: { id: number; type: string };
    from?: { id: number; username?: string; is_bot: boolean };
  };
}
interface Files {
  pdf: Uint8Array;
  zip?: Buffer;
  preview?: Buffer;
  basename: string;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const short = (s: string, n: number) => s.length <= n ? s : s.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
const rub = (amount: number) => amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
// Отдельный фрагмент на каждое значение, чтобы при нажатии не копировалась подпись поля.
const copyable = (s: string) => '<code>' + escapeHtml(s) + '</code>';

export function orderCaption(order: Order, target: 'media' | 'text' = 'media') {
  if(order.items?.length)return multiOrderCaption(order,target);
  const { customer: c, price } = order;
  const value = (s: string, max: number) => escapeHtml(short(s, max));
  const hex = order.color.toUpperCase();
  const ordinaryColor = order.colorName && order.colorName.toUpperCase() !== hex ? value(order.colorName, 55) + ' ' : '';
  const colorFor = (compact=false) => {
    const supplier=order.supplierColor;
    if (!supplier) return ordinaryColor;
    // Артикул нельзя обрезать, его копируют для заказа ткани. Полное название
    // поставщика и палитры остаётся в техкарте и текстовом уведомлении.
    return copyable(supplier.code) + ' · ' + (compact ? '' : target==='media' ? value(supplier.supplier,35)+' · ' : value(supplier.supplier,100)+' · '+value(supplier.paletteName,100)+' · ');
  };
  const calculation = price
    ? '<b>Предварительный расчёт</b>\n' +
      (price.includesPrint ? 'Изделия с нанесением · ' : price.garmentTotal === null ? 'Изделия · по запросу\nПечать · ' :
        price.garmentTotal !== undefined && price.printTotal !== undefined
          ? 'Изделия · ' + rub(price.garmentTotal) + '\nПечать · ' + rub(price.printTotal) + '\nИтого · ' : '') +
      '<b>' + rub(price.total) + '</b> за тираж' +
      (order.quantity > 1 ? ' · ' + rub(price.perItem) + '/шт.' : '')
    : order.knownGarmentTotal!==undefined
      ? 'Изделия · <b>'+rub(order.knownGarmentTotal)+'</b>\nПечать и итоговая стоимость по запросу'
      : '<b>Стоимость по запросу</b>';
  const sizes = Object.entries(order.sizeQuantities ?? {}).filter(([,n])=>n).map(([name,n])=>name+' × '+n).join(' · ');
  const length=(s:string)=>s.replace(/<\/?(?:b|code)>/g,'').replace(/&(?:amp|lt|gt);/g,'x').length;
  const detailsFor = (optionLimit:number, sizeLimit:number, compactSupplier=false) => [
    `<b>Заявка №${order.id} · ${value(order.productName, 100)}</b>`,
    ...(order.optionLabel ? ['Вариант · '+value(order.optionLabel,optionLimit)] : []),
    order.sizeMode==='fixed' ? `Тираж <b>${order.quantity} шт.</b>` :
    order.sizeQuantities ? 'Тираж <b>' + order.quantity + ' шт.</b>\n' +
      value(sizes,sizeLimit)+(sizes.length>sizeLimit && target==='media'?' (все размеры в ТЗ)':'') :
    `Тираж <b>${order.quantity} шт.</b> · Размер ${value(order.size, 30)}`,
    (order.colorwayId?'Цвет корпуса · ':'Цвет · ') + colorFor(compactSupplier) + copyable(hex) + (order.menuColor&&order.menuColor.hex.toUpperCase()!==hex?' · сочетание '+copyable(order.menuColor.hex.toUpperCase()):''),
    ...(order.madeToOrder ? ['<b>'+sewingLabel(order)+'</b>'] : []),
    'Печать · ' + value(order.technique, 90),
    '',
    calculation,
    '',
    '<b>Клиент</b>',
    'Имя · ' + copyable(c.name),
    'Телефон · ' + copyable(c.phone),
    ...(c.telegram ? ['Telegram · ' + copyable(c.telegram)] : []),
    ...(c.vk ? ['VK · ' + copyable(c.vk)] : []),
    ...(c.email ? ['Почта · ' + copyable(c.email)] : []),
  ].join('\n');
  // При длинном перечне свойств оставляем место для контактов и пометки о согласовании.
  const media=target==='media';
  let details=media ? detailsFor(125,160) : detailsFor(600,650);
  if (media && length(details)>970) details=detailsFor(72,55);
  if (media && order.supplierColor && length(details)>1000) details=detailsFor(35,25,true);
  if (!media && order.supplierColor && length(details)+c.comment.length+24>4096) details=detailsFor(300,300);
  if (!c.comment) return details;
  const text = details + '\n\n<b>Комментарий</b>\n';
  // В текстовое сообщение без файлов помещается весь комментарий формы (до 2000 символов).
  if (target === 'text') return text + copyable(c.comment);
  // Лимит подписи Telegram считается после разбора HTML, в UTF-16.
  const room = 1024 - length(text);
  if (room<22) return details;
  if (c.comment.length <= room) return text + copyable(c.comment);
  const suffix = '\nПолностью в ТЗ.';
  return text + copyable(short(c.comment, room - suffix.length)) + suffix;
}

const key = 'telegram';
const maxTelegramDocumentBytes=50_000_000;
class TelegramSizeError extends HttpError {
  constructor(){super(502,'Файл превышает лимит Telegram.');}
}
const normalize = (v: unknown) => typeof v === 'string' ? v.trim().replace(/^@/,'').toLowerCase() : '';
const failure = (status: number) => {
  switch (status) {
    case 401: case 404: return 'Telegram отклонил токен. Проверьте его в настройках.';
    case 403: return 'Бот заблокирован или ему запрещена отправка сообщений.';
    case 409: return 'Получение /start недоступно. Проверьте, не подключён ли бот к другому сервису или webhook.';
    case 413: return 'Файл превышает лимит Telegram.';
    case 429: return 'Telegram ограничил частоту отправки. Повторите позже.';
    default: return 'Telegram не принял запрос. Проверьте подключение бота.';
  }
};

export class Telegram {
  constructor(private db: Db, private password: string, private request: typeof fetch = fetch) {}

  private config(): Config | undefined {
    const raw = this.db.getSetting(key);
    return raw ? JSON.parse(raw) : undefined;
  }

  settings(): TelegramSettings {
    const cfg = this.config();
    return { bot: cfg?.bot ?? '', account: cfg?.account ?? '', hasToken: !!cfg?.secret, connected: !!cfg?.chatId };
  }

  // Ключ не хранится в SQLite. При смене ADMIN_TOKEN токен бота нужно ввести заново.
  private seal(token: string) {
    const salt = randomBytes(16), iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', scryptSync(this.password, salt, 32), iv);
    const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return Buffer.concat([salt, iv, cipher.getAuthTag(), body]).toString('base64');
  }

  private open(secret: string) {
    try {
      const buf = Buffer.from(secret,'base64');
      const decipher = createDecipheriv('aes-256-gcm', scryptSync(this.password, buf.subarray(0,16), 32), buf.subarray(16,28));
      decipher.setAuthTag(buf.subarray(28,44));
      return Buffer.concat([decipher.update(buf.subarray(44)), decipher.final()]).toString('utf8');
    } catch {
      throw new HttpError(409,'Введите токен бота заново и проверьте подключение.');
    }
  }

  save(input: Record<string, unknown>) {
    const old = this.config();
    const sender = telegramProfile(input.bot, 'bot');
    const recipient = telegramProfile(input.account, 'account');
    if ('error' in sender) throw new HttpError(400, sender.error);
    if ('error' in recipient) throw new HttpError(400, recipient.error);
    const bot = sender.username, account = recipient.username;
    if (account === bot) throw new HttpError(400,'Укажите личный аккаунт получателя. Сейчас в обоих полях указан бот.');
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    if (token && !/^\d{5,16}:[a-zA-Z0-9_-]{30,100}$/.test(token)) throw new HttpError(400,'Неверный формат токена Telegram.');
    const secret = token ? this.seal(token) : old?.secret;
    if (!secret) throw new HttpError(400,'Введите токен бота.');
    const chatId = old?.account === account && old.bot === bot && !token ? old.chatId : undefined;
    this.db.setSetting(key, JSON.stringify({ bot, account, secret, chatId }));
    return this.settings();
  }

  disconnect() {
    this.db.setSetting(key, '');
    return this.settings();
  }

  private proxyConfig():ProxySettings {
    const encrypted=this.db.getSetting('telegram-proxy');
    if (!encrypted) return proxyDefaults;
    try { return JSON.parse(this.open(encrypted)); }
    catch { throw new HttpError(409,'Не удалось прочитать прокси. Восстановите исходный ключ администратора.'); }
  }

  proxySettings(input?:ProxySettings) {
    const previous=this.proxyConfig();
    const cfg=input===undefined?previous:parseProxy(input,previous);
    if (input!==undefined) this.db.setSetting('telegram-proxy',this.seal(JSON.stringify(cfg)));
    return {...cfg,items:cfg.items.map(({password,...item})=>({...item,hasPassword:!!password}))};
  }

  async checkProxy(input:ProxySettings) {
    const cfg=parseProxy(input,this.proxyConfig());
    cfg.auto=false;
    const start=Date.now();
    const response=await viaProxy(cfg,'',{method:'GET'});
    if (response.status<200 || response.status>=400) throw new HttpError(502,'Telegram не подтвердил соединение.');
    return {ms:Date.now()-start};
  }

  private async call<T>(token: string, method: string, body: FormData | Record<string, unknown>): Promise<T> {
    const upload = body instanceof FormData;
    try {
      const proxy=this.proxyConfig();
      const path=`bot${token}/${method}`;
      const init:RequestInit={
        method: 'POST', redirect: 'error',
        ...(upload ? { body } : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
        signal: AbortSignal.timeout((upload ? 120000 : 12000) + (proxy.mode==='off'?0:proxy.timeout*1000*(proxy.auto?Math.max(1,proxy.items.length):1))),
      };
      const r=proxy.mode==='off' && !proxy.ipv6
        ? await this.request('https://api.telegram.org/'+path,init)
        : await viaProxy(proxy,path,init);
      if(r.status===413)throw new TelegramSizeError();
      const json = await r.json() as { ok: boolean; result: T; error_code?: number };
      if (!r.ok || !json.ok) {
        if(json.error_code===413)throw new TelegramSizeError();
        throw new HttpError(502, failure(json.error_code ?? r.status));
      }
      return json.result;
    } catch (e) {
      // Не отдаём клиенту URL с токеном и сырые ошибки Telegram.
      if (e instanceof HttpError) throw e;
      throw new HttpError(502,'Нет ответа от Telegram. Проверьте соединение и чат перед повтором.');
    }
  }

  async test() {
    const cfg = this.config();
    if (!cfg) throw new HttpError(409,'Сначала сохраните настройки.');
    const token = this.open(cfg.secret);
    const me = await this.call<{ username: string }>(token, 'getMe', {});
    if (normalize(me.username) !== cfg.bot) throw new HttpError(400,'Ник бота не совпадает с токеном.');
    let chatId = cfg.chatId;
    if (!chatId) {
      // Не сдвигаем offset и не удаляем чужой webhook. Только личный /start от указанного пользователя.
      const updates = await this.call<Update[]>(token,'getUpdates',{ timeout: 0, limit: 100 });
      const hit = updates.reverse().find(({message: m}) => m && m.chat.type === 'private'
        && m.from && !m.from.is_bot && m.from.id === m.chat.id && normalize(m.from.username) === cfg.account
        && /^\/start(?:\s|$)/i.test(m.text ?? ''));
      chatId = hit?.message?.chat.id;
      if (!chatId) throw new HttpError(409,`Отправьте /start боту @${cfg.bot} с аккаунта @${cfg.account} и повторите тест.`);
    }
    const current = () => {
      const active = this.config();
      if (active?.secret !== cfg.secret || active.account !== cfg.account || active.bot !== cfg.bot)
        throw new HttpError(409,'Настройки изменились. Повторите тест.');
    };
    current();
    await this.call(token,'sendMessage',{ chat_id: chatId, parse_mode:'HTML',
      text: '<b>Custom Merch Labs · Бот подключён</b>\n\nЗдесь будут появляться превью заказов, контакты клиентов, ТЗ в PDF и архивы ZIP.' });
    current();
    this.db.setSetting(key, JSON.stringify({ ...cfg, chatId }));
    return this.settings();
  }

  async deliver(order:Order,generate:()=>Promise<Files>,linkFor?:(format:OrderDownloadFormat)=>string|undefined,
    generatePdf?:()=>Promise<Files>):Promise<boolean> {
    const cfg = this.config();
    if (!cfg?.chatId) throw new HttpError(409,'Подключите бота и отправьте тестовое сообщение.');
    const chatId=cfg.chatId,token=this.open(cfg.secret);
    const check = () => {
      const active = this.config();
      if (active?.chatId !== cfg.chatId || active?.secret !== cfg.secret) throw new HttpError(409,'Подключение изменилось. Повторите отправку.');
    };
    const previous=this.db.getTelegramProgress(order.id);
    const progress:TelegramDeliveryProgress=previous?.bot===cfg.bot&&previous.chatId===chatId
      ?previous:{bot:cfg.bot,chatId};
    if((progress.pdfLink??0)<=Date.now())delete progress.pdfLink;
    if((progress.zipLink??0)<=Date.now())delete progress.zipLink;
    const save=()=>this.db.setTelegramProgress(order.id,progress);
    // A restart between the final successful API response and finishTelegram
    // must not resend a fully acknowledged delivery.
    if((progress.pdf||progress.pdfLink)&&(progress.zip||progress.zipLink)){
      check();return !!(progress.pdfLink||progress.zipLink);
    }
    const preview=this.db.getTelegramPreview(order.id);
    let messageId=preview?.bot===cfg.bot&&preview.chatId===chatId?preview.messageId:undefined;
    const caption=orderCaption(order);
    const reply=()=>messageId?{message_id:messageId,allow_sending_without_reply:true}:undefined;
    const sendText=async(text:string)=>{
      check();
      return this.call<{message_id:number}>(token,'sendMessage',{
        chat_id:chatId,parse_mode:'HTML',text,
        ...(reply()?{reply_parameters:reply()}:{}),
        link_preview_options:{is_disabled:true},
      });
    };
    const ensureHeader=async()=>{
      if(messageId||progress.header||progress.pdf||progress.zip)return;
      const result=await sendText(orderCaption(order,'text'));
      if(result?.message_id){
        messageId=result.message_id;
        this.db.setTelegramPreview(order.id,cfg.bot,chatId,messageId);
      }
      progress.header=true;save();
    };
    let files:Files;
    let generationError:unknown;
    try{files=await generate();}
    catch(e){
      generationError=e;
      try{
        if(!generatePdf)throw e;
        files=await generatePdf();
      }catch{
        // A failed export is not a successful link delivery: the same
        // protected export route would be unable to serve that document.
        await ensureHeader();
        await sendText('Заявка №'+order.id+' · <b>Файлы недоступны.</b> Проверьте заявку в админке.');
        throw new HttpError(502,e instanceof HttpError?e.message:'Не удалось сформировать файлы. Контакты отправлены.');
      }
    }
    check();
    if(!messageId&&!progress.header&&!progress.pdf&&!progress.zip&&files.preview){
      const photo=new FormData();
      photo.set('chat_id',String(chatId));
      photo.set('photo',new Blob([new Uint8Array(files.preview)],{type:'image/jpeg'}),files.basename+'.jpg');
      photo.set('caption',caption);
      photo.set('parse_mode','HTML');
      photo.set('show_caption_above_media','true');
      try{
        const result=await this.call<{message_id:number}>(token,'sendPhoto',photo);
        messageId=result.message_id;
      }catch{
        console.warn('Фото заявки не отправлено, отправляем данные с документами. Заявка №',order.id);
      }
      check();
      if(messageId){
        this.db.setTelegramPreview(order.id,cfg.bot,chatId,messageId);
        progress.header=true;save();
      }
    }
    const addReply=(form:FormData)=>{
      form.set('chat_id',String(chatId));
      if(reply())form.set('reply_parameters',JSON.stringify(reply()));
    };
    // Preserve the familiar album for a small complete pair. Larger pairs
    // are sent separately, avoiding a large combined multipart request.
    if(files.zip&&!generationError&&!progress.pdf&&!progress.zip&&!progress.pdfLink&&!progress.zipLink&&
      files.pdf.length+files.zip.length<=maxTelegramDocumentBytes){
      const form=new FormData();addReply(form);
      form.set('media',JSON.stringify([
        {type:'document',media:'attach://pdf',parse_mode:'HTML',caption:messageId||progress.header?`<b>Заявка №${order.id}</b> · ТЗ и файлы для печати`:caption},
        {type:'document',media:'attach://zip'},
      ]));
      form.set('pdf',new Blob([new Uint8Array(files.pdf)],{type:'application/pdf'}),files.basename+'.pdf');
      form.set('zip',new Blob([new Uint8Array(files.zip)],{type:'application/zip'}),files.basename+'.zip');
      try{
        check();await this.call(token,'sendMediaGroup',form);
        progress.pdf=true;progress.zip=true;save();
        return false;
      }catch(e){
        // Only a definitive size rejection warrants retrying the same
        // content as individual documents. An ambiguous timeout does not.
        if(!(e instanceof TelegramSizeError))throw e;
      }
    }
    await ensureHeader();
    const missing:OrderDownloadFormat[]=[];
    const links:Array<{format:OrderDownloadFormat;url:string;expiresAt:number}>=[];
    const formats=[['pdf',files.pdf],['zip',files.zip]] as const;
    for(const [format,bytes] of formats){
      if(progress[format]||progress[format==='pdf'?'pdfLink':'zipLink'])continue;
      if(!bytes){missing.push(format);continue;}
      if(bytes.length<=maxTelegramDocumentBytes){
        const form=new FormData();addReply(form);
        form.set('document',new Blob([new Uint8Array(bytes)],{type:format==='pdf'?'application/pdf':'application/zip'}),files.basename+'.'+format);
        form.set('caption',`Заявка №${order.id} · ${format==='pdf'?'ТЗ':'Файлы для печати'}`);
        try{
          check();await this.call(token,'sendDocument',form);
          progress[format]=true;save();continue;
        }catch(e){
          if(!(e instanceof TelegramSizeError))throw e;
        }
      }
      check();
      const expiresAt=Date.now()+ORDER_DOWNLOAD_LINK_TTL_MS;
      const url=linkFor?.(format);
      if(url)links.push({format,url,expiresAt});
      else missing.push(format);
    }
    if(links.length){
      await sendText('<b>Заявка №'+order.id+' · Скачать файлы</b>\nФайл превышает лимит Telegram. Ссылки действуют 7 дней, вход в админку не нужен. Не пересылайте ссылки посторонним.\n'+
        links.map(({format,url})=>'<a href="'+escapeHtml(url).replace(/"/g,'&quot;')+'">'+(format==='pdf'?'Скачать ТЗ (PDF)':'Скачать файлы (ZIP)')+'</a>').join('\n'));
      for(const {format,expiresAt} of links)progress[format==='pdf'?'pdfLink':'zipLink']=expiresAt;
      save();
    }
    if(missing.length||generationError){
      await sendText('Заявка №'+order.id+' · <b>Не все файлы доступны.</b> Проверьте заявку в админке.');
      throw new HttpError(502,generationError instanceof HttpError?generationError.message:
        generationError?'Не удалось сформировать полный комплект файлов.':
        'Файл превышает лимит Telegram. Укажите публичный HTTPS-адрес сайта для отправки ссылки.');
    }
    return !!(progress.pdfLink||progress.zipLink);
  }
}
