export const DEFAULT_SAFE_MARGIN_MM = 10;
export const MAX_SAFE_MARGIN_MM = 50;
export function validSafeMargin(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_SAFE_MARGIN_MM;
}

export const MAX_SAFE_ZONE_MESSAGE = 200;
export const MAX_SAFE_ZONE_SECONDS = 30;

export interface PrintSafeZoneSettings {
  safeMarginMm: number;
  safeZoneColor: string;
  safeZoneMessage: string;
  safeZoneSeconds: number;
}

export const DEFAULT_PRINT_SAFE_ZONE_SETTINGS: PrintSafeZoneSettings = {
  safeMarginMm: DEFAULT_SAFE_MARGIN_MM,
  safeZoneColor: '#ff3030',
  safeZoneMessage: 'Принт слишком близко к швам изделия. Часть принта за безопасной границей будет обрезана.',
  safeZoneSeconds: 5,
};

const validColor = (value:unknown):value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const validMessage = (value:unknown):value is string => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_SAFE_ZONE_MESSAGE;
const validSeconds = (value:unknown):value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_SAFE_ZONE_SECONDS;
const record = (input:unknown):Record<string,unknown> => input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string,unknown> : {};

/** Нормализует старую или неполную конфигурацию, не требуя обновления схемы базы. */
export function normalizePrintSafeZoneSettings(input:unknown):PrintSafeZoneSettings {
  const x = record(input), d = DEFAULT_PRINT_SAFE_ZONE_SETTINGS;
  return {
    safeMarginMm: validSafeMargin(x.safeMarginMm) ? x.safeMarginMm : d.safeMarginMm,
    safeZoneColor: validColor(x.safeZoneColor) ? x.safeZoneColor.toLowerCase() : d.safeZoneColor,
    safeZoneMessage: validMessage(x.safeZoneMessage) ? x.safeZoneMessage.trim() : d.safeZoneMessage,
    safeZoneSeconds: validSeconds(x.safeZoneSeconds) ? x.safeZoneSeconds : d.safeZoneSeconds,
  };
}

/** Строгая проверка записи; неизвестные поля не сохраняются. Допустимы строки чисел из HTML-форм. */
export function parsePrintSafeZoneSettings(input:unknown, current?:PrintSafeZoneSettings):PrintSafeZoneSettings {
  const x=record(input);
  const value=(field:keyof PrintSafeZoneSettings)=>Object.hasOwn(x,field)?x[field]:current?.[field];
  const integer=(n:unknown)=>typeof n==='string' && /^\d+$/.test(n.trim())?Number(n):n;
  const margin=integer(value('safeMarginMm')), seconds=integer(value('safeZoneSeconds'));
  const color=value('safeZoneColor'), message=value('safeZoneMessage');
  if (!validSafeMargin(margin)) throw new Error('Укажите безопасный отступ целым числом от 0 до 50 мм.');
  if (!validColor(color)) throw new Error('Выберите цвет в формате #RRGGBB.');
  if (!validMessage(message)) throw new Error('Введите текст предупреждения длиной от 1 до 200 символов.');
  if (!validSeconds(seconds)) throw new Error('Укажите длительность целым числом от 1 до 30 секунд.');
  return {safeMarginMm:margin,safeZoneColor:color.toLowerCase(),safeZoneMessage:message.trim(),safeZoneSeconds:seconds};
}
