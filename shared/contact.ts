import type { Customer } from './types';

export const channels = {
  telegram: { label: 'Telegram', hint: 'Ник Telegram', example: '@username' },
  vk: { label: 'VK', hint: 'Ссылка на профиль ВКонтакте', example: 'https://vk.com/username' },
  email: { label: 'Почта', hint: 'Электронная почта', example: 'name@example.ru' },
};
export type Channel = keyof typeof channels;
export const channelKeys = Object.keys(channels) as Channel[];
const telegramName = /^@?[a-z][a-z0-9_]{3,30}[a-z0-9]$/i;

/** В настройках бота можно вставить ссылку. В форме заказа по-прежнему нужен ник. */
export function telegramProfile(raw: unknown, kind: 'bot' | 'account'): { username: string } | { error: string } {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const link = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-z0-9_]+)\/?(?:[?#]\S*)?$/i.exec(value);
  const name = link?.[1] ?? value;
  const who = kind === 'bot' ? 'бота' : 'получателя';
  if (/^@?[a-z][a-z0-9_]*_$/i.test(name)) {
    return { error: `Похоже, ник ${who} обрезан на «_». Вставьте полную ссылку или проверьте окончание ника.` };
  }
  if (!telegramName.test(name)) {
    return { error: `Укажите ник ${who} из 5–32 символов или прямую ссылку вида https://t.me/username.` };
  }
  const username = name.replace(/^@/, '').toLowerCase();
  if (kind === 'bot' && !username.endsWith('bot')) return { error: 'Ник бота должен заканчиваться на bot.' };
  return { username };
}

function isVk(value: string) {
  const match = /^(?:https?:\/\/)?(?:(?:www|m)\.)?vk\.(?:com|ru)\/([a-z0-9_][a-z0-9_.-]{0,62}[a-z0-9_])\/?$/i.exec(value);
  if (!match) return false;
  const id = match[1];
  return !/^(?:club\d+|public\d+|event\d+|wall-?\d+_\d+|video-?\d+_\d+|photo-?\d+_\d+|feed|friends|login|join|im|groups|settings|music|video|id0+)$/i.test(id)
    && !id.includes('..') && (/^id[1-9]\d*$/i.test(id) || /^[a-z]/i.test(id));
}

function isEmail(value: string) {
  const [user, domain, extra] = value.split('@');
  if (extra !== undefined || !domain || user.length > 64 || value.length > 120 || user.includes('..')) return false;
  return /^[a-z0-9!#$%&'*+/=?^_{}|~-]+(?:\.[a-z0-9!#$%&'*+/=?^_{}|~-]+)*$/i.test(user)
    && domain.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
    && /\.(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i.test(domain);
}

/** Одни правила для формы и API. Старые заявки могут содержать только email. */
export function contactProblem(field: 'name' | 'phone' | Channel, raw: string): string {
  const value = raw.trim();
  switch (field) {
    case 'name':
      return value.length <= 100 && /^\p{L}[\p{L}\p{M} .’'\-]*$/u.test(value) ? '' : 'Укажите имя буквами.';
    case 'phone': {
      const digits = value.replace(/\D/g, '');
      const ok = value.length <= 30 && /^\+?(?:\d[ -]?)*(?:\(\d{2,5}\)[ -]?)?(?:\d[ -]?)*\d$/.test(value)
        && /^\d{10,15}$/.test(digits) && !/^(\d)\1+$/.test(digits)
        && (!value.startsWith('+7') || digits.length === 11);
      return ok ? '' : 'Укажите телефон с кодом, например +7 900 123-45-67.';
    }
    case 'telegram': return telegramName.test(value) ? '' : 'Укажите ник Telegram из 5–32 символов, например @username.';
    case 'vk': return isVk(value) ? '' : 'Вставьте прямую ссылку на профиль, например https://vk.com/username.';
    case 'email': return isEmail(value) ? '' : 'Укажите почту в формате name@example.ru.';
  }
}

export function parseContacts(raw: Record<string, unknown>): Customer {
  const read = (key: string) => {
    const v = raw[key];
    if (v !== undefined && typeof v !== 'string') throw new Error('Проверьте контактные данные.');
    return v?.trim() ?? '';
  };
  const customer: Customer = { name: read('name'), phone: read('phone'), email: '', comment: read('comment').slice(0,2000) };
  for (const field of ['name','phone'] as const) {
    const error = contactProblem(field, customer[field]);
    if (error) throw new Error(error);
  }
  const supplied = channelKeys.filter(key => read(key));
  if (supplied.length > 1) throw new Error('Выберите только один способ связи.');
  const [key] = supplied;
  if (key) {
    const value = read(key);
    const error = contactProblem(key, value);
    if (error) throw new Error(error);
    customer[key] = key === 'telegram' ? '@' + value.replace(/^@/,'') :
      key === 'vk' ? 'https://' + value.replace(/^https?:\/\//i,'') : value;
  }
  return customer;
}
