import type { Customer } from './types';

export const channels = {
  telegram: { label: 'Telegram', hint: 'Ник или ссылка на профиль Telegram', example: '@username или https://t.me/username' },
  vk: { label: 'VK', hint: 'Ссылка на профиль ВКонтакте', example: 'https://vk.com/username' },
  email: { label: 'Почта', hint: 'Электронная почта', example: 'name@example.ru' },
};
export type Channel = keyof typeof channels;
export const channelKeys = Object.keys(channels) as Channel[];
const telegramName = /^@?[a-z][a-z0-9_]{3,30}[a-z0-9]$/i;

/** Одинаково разбираем ссылки и ники в админке и в форме заказа. */
export function telegramProfile(raw: unknown, kind: 'bot' | 'account' | 'customer'): { username: string } | { error: string } {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const link = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-z0-9_]+)\/?(?:[?#]\S*)?$/i.exec(value);
  const name = link?.[1] ?? value;
  const who = kind === 'bot' ? 'бота' : kind === 'customer' ? 'Telegram' : 'получателя';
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

/** Форматирует в том числе неполный номер при вводе, не отбрасывая лишние цифры. */
export function formatPhone(raw: string): string {
  const value = raw.trim();
  if (!/^\+?[\d\s()–—-]*$/.test(value)) return raw;
  const digits = value.replace(/\D/g, '');
  if (!digits) return value.startsWith('+') ? '+' : '';
  if (value.startsWith('+') && !digits.startsWith('7')) return '+' + digits;
  if (!/^[789]/.test(digits)) return value;
  const local = digits.replace(/^[78]/, '');
  return '+7' + (local ? ' (' + local.slice(0,3) : '') +
    (local.length > 3 ? ') ' + local.slice(3,6) : '') +
    (local.length > 6 ? '-' + local.slice(6,8) : '') +
    (local.length > 8 ? '-' + local.slice(8) : '');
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
    case 'telegram': {
      const profile = telegramProfile(value, 'customer');
      return 'error' in profile ? profile.error : '';
    }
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
  const customer: Customer = { name: read('name'), phone: formatPhone(read('phone')), email: '', comment: read('comment').slice(0,2000) };
  for (const field of ['name','phone'] as const) {
    const error = contactProblem(field, customer[field]);
    if (error) throw new Error(error);
  }
  const supplied = channelKeys.filter(key => read(key));
  if (supplied.length > 1) throw new Error('Выберите только один способ связи.');
  const [key] = supplied;
  if (key) {
    const value = read(key);
    if (key === 'telegram') {
      const profile = telegramProfile(value, 'customer');
      if ('error' in profile) throw new Error(profile.error);
      customer.telegram = '@' + profile.username;
    } else {
      const error = contactProblem(key, value);
      if (error) throw new Error(error);
      customer[key] = key === 'vk' ? 'https://' + value.replace(/^https?:\/\//i,'') : value;
    }
  }
  return customer;
}
