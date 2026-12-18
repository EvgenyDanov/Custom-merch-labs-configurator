export interface Notice {
  enabled: boolean;
  title: string;
  body: string;
  linkText: string;
  linkUrl: string;
  closeText: string;
}

export const limits = { title: 100, body: 5000, linkText: 60, linkUrl: 2048, closeText: 40 };

/** Одинаковые ограничения для предпросмотра в админке и публикации. */
export function parseNotice(input: unknown): Notice {
  if (!input || typeof input !== 'object') throw new Error('Заполните текст окна.');
  const raw = input as Record<string, unknown>;
  function read(key: keyof typeof limits) {
    const text = raw[key] ?? '';
    if (typeof text !== 'string' || text.length > limits[key]) throw new Error('Проверьте длину полей информационного окна.');
    return text.trim();
  }
  const title = read('title'), body = read('body'), linkUrl = read('linkUrl'), linkText = read('linkText');
  if (!body) throw new Error('Введите текст окна.');
  if (typeof raw.enabled !== 'boolean') throw new Error('Укажите, нужно ли показывать окно.');
  if (!linkUrl && linkText) throw new Error('Добавьте адрес ссылки или уберите её подпись.');
  if (linkUrl) {
    const error = new Error('Укажите полную ссылку, начинающуюся с https:// или http://.');
    if (!/^https?:\/\/[^/\s\\]/i.test(linkUrl) || /[\s\\]/.test(linkUrl)) throw error;
    let url: URL;
    try { url = new URL(linkUrl); } catch { throw error; }
    if (!url.hostname || url.username || url.password) throw error;
  }
  return { title, body, enabled: raw.enabled, linkUrl, linkText: linkUrl ? linkText || 'Подробнее' : '', closeText: read('closeText') || 'Понятно' };
}
