import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import type { Order, TelegramSettings } from '../../shared/types';
import { telegramProfile } from '../../shared/contact';
import { HttpError } from './guards';
import type { Db } from './db';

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
  zip: Buffer;
  basename: string;
}

const key = 'telegram';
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

  private async call<T>(token: string, method: string, body: FormData | Record<string, unknown>): Promise<T> {
    const upload = body instanceof FormData;
    try {
      const r = await this.request(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', redirect: 'error',
        ...(upload ? { body } : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
        signal: AbortSignal.timeout(upload ? 120000 : 12000),
      });
      const json = await r.json() as { ok: boolean; result: T; error_code?: number };
      if (!r.ok || !json.ok) throw new HttpError(502, failure(json.error_code ?? r.status));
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
    await this.call(token,'sendMessage',{ chat_id: chatId, text: 'Тестовое сообщение · Custom Merch Labs\nБот подключён. Сюда будут поступать заявки с ТЗ в PDF и архивом ZIP.' });
    current();
    this.db.setSetting(key, JSON.stringify({ ...cfg, chatId }));
    return this.settings();
  }

  async deliver(order: Order, generate: () => Promise<Files>) {
    const cfg = this.config();
    if (!cfg?.chatId) throw new HttpError(409,'Подключите бота и отправьте тестовое сообщение.');
    const token = this.open(cfg.secret);
    const c = order.customer;
    const caption = [
      `Заявка №${order.id} · ${order.productName}`,
      `Размер ${order.size} · ${order.quantity} шт. · ${order.color}`,
      order.technique, order.price ? `Ориентировочно ${order.price.total} ₽` : 'Цена уточняется',
      `Имя: ${c.name}`, `Телефон: ${c.phone}`, c.telegram && 'Telegram: '+c.telegram,
      c.vk && 'ВКонтакте: '+c.vk, c.email && 'Почта: '+c.email,
    ].filter(Boolean).join('\n');
    const check = () => {
      const active = this.config();
      if (active?.chatId !== cfg.chatId || active?.secret !== cfg.secret) throw new HttpError(409,'Подключение изменилось. Повторите отправку.');
    };
    let files: Files;
    try {
      files = await generate();
      if (Math.max(files.pdf.length, files.zip.length) > 50_000_000) throw new HttpError(413,failure(413));
    } catch (e) {
      check();
      await this.call(token, 'sendMessage', { chat_id: cfg.chatId, text: caption+'\nФайлы недоступны. Проверьте заявку в админке.' });
      throw new HttpError(502, e instanceof HttpError ? e.message : 'Не удалось сформировать файлы. Контакты отправлены.');
    }
    check();
    const note = c.comment ? '\nКомментарий: '+c.comment : '';
    const summary = caption.length + note.length > 1024 ? caption+'\nКомментарий в ТЗ.' : caption+note;
    const form = new FormData();
    form.set('chat_id',String(cfg.chatId));
    form.set('media',JSON.stringify([
      { type: 'document', media: 'attach://pdf', caption: summary },
      { type: 'document', media: 'attach://zip' },
    ]));
    form.set('pdf',new Blob([new Uint8Array(files.pdf)],{type:'application/pdf'}),files.basename+'.pdf');
    form.set('zip',new Blob([new Uint8Array(files.zip)],{type:'application/zip'}),files.basename+'.zip');
    await this.call(token,'sendMediaGroup',form);
  }
}
