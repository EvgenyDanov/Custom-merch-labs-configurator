import type { NextFunction, Request, Response } from 'express';
import { isIPv4 } from 'node:net';

// Разрешения Метрики применяются только к HTML конструктора с настроенным счётчиком.
// Вебвизор расширяет политику только публичной страницы и только после явного включения.
const metrikaHosts=['ru','az','by','co.il','com','com.am','com.ge','com.tr','ee','fr','kg','kz','lt','lv','md','tj','tm','uz'];
const metrikaOrigins=metrikaHosts.map(tld=>'https://mc.yandex.'+tld).join(' ');
const metrikaSockets=metrikaHosts.map(tld=>'wss://mc.yandex.'+tld).join(' ');
// https://yandex.ru/support/metrica/ru/code/install-counter-csp
const replayOrigins='https://mc.webvisor.com https://mc.webvisor.org';
const replaySockets='wss://mc.webvisor.com wss://mc.webvisor.org';
const replayAncestors=['metrika.yandex.ru','analytics.yandex.by','analytics.yandex.com','analytics.yandex.com.tr',
  'analytics.yandex.kz','analytics.yandex.ru','metr.yandex.by','metr.yandex.com','metr.yandex.com.tr','metr.yandex.kz','metr.yandex.ru',
  'metrica.ya.ru','metrica.yandex','metrica.yandex.by','metrica.yandex.com','metrica.yandex.com.tr','metrica.yandex.kz','metrica.yandex.ru',
  'metrika.ya.ru','metrika.yandex','metrika.yandex.by','metrika.yandex.com','metrika.yandex.com.tr','metrika.yandex.kz','metrika.yandex.uz',
  'webvisor.com','*.webvisor.com'].map(host=>'https://'+host).join(' ');
// frame-src and worker-src explicitly define their respective policies.
// A duplicate child-src list provides no additional permission in modern browsers
// and pushed the complete upstream response beyond Nginx's default 4 KiB buffer.
export function webCsp(metrika=false,webvisor=false) {
  const replay=metrika&&webvisor;
  const origins=metrika?' '+metrikaOrigins+' https://yastatic.net'+(replay?' '+replayOrigins:''):'';
  return "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors "+(replay?replayAncestors:"'none'")+
    "; form-action 'self'; script-src 'self'"+origins+
    "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:"+origins+
    "; font-src 'self'; connect-src 'self' blob: data:"+origins+(metrika?' '+metrikaSockets:'')+
    (replay?' '+replaySockets:'')+"; worker-src 'self' blob:"+
    (replay?"; frame-src 'self' blob: "+metrikaOrigins+' '+replayOrigins:'');
}

export function webGuard(proxyIp?:string, publicUrl?:string) {
  if (proxyIp && !isIPv4(proxyIp)) throw new Error('PROXY_IP должен содержать один IPv4-адрес Nginx.');
  const origin=publicUrl ? new URL(publicUrl).origin : undefined;
  return (req:Request,res:Response,next:NextFunction)=>{
    res.set({
      'X-Content-Type-Options':'nosniff',
      'X-Frame-Options':'DENY',
      'Referrer-Policy':'no-referrer',
      'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()',
      'Cross-Origin-Resource-Policy':'same-origin',
      'Content-Security-Policy':webCsp(),
    });
    if (req.path!=='/') res.set('X-Robots-Tag','noindex, nofollow');
    if (/^\/(api\/|admin\.html)/i.test(req.path)) res.set('Cache-Control','private, no-store');
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      const source=req.get('origin');
      const localOrigin=req.protocol+'://'+req.get('host');
      if (req.get('sec-fetch-site')==='cross-site' || (origin && source && source!==origin && source!==localOrigin))
        return next(new HttpError(403,'Недопустимый источник запроса.'));
    }
    next();
  };
}

// До multer, чтобы очередь параллельных загрузок не удерживала файлы в памяти.
export function uploadSlots(max:number) {
  let active=0;
  return (_req:Request,res:Response,next:NextFunction)=>{
    if (active>=max) return next(new HttpError(429,'Сервер обрабатывает файлы. Повторите загрузку позже.'));
    active++;
    res.once('close',()=>{active--;});
    next();
  };
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: string[]) {
    super(message);
  }
}

/** Скользящее окно в памяти процесса: достаточно для одного экземпляра сервера. */
export function rateLimit(opts: { windowMs: number; max: number; message: string; countOnlyFailures?: boolean }) {
  const hits = new Map<string, number[]>();
  const timer = setInterval(() => {
    const cutoff = Date.now() - opts.windowMs;
    for (const [k, v] of hits) {
      const fresh = v.filter((t) => t > cutoff);
      if (fresh.length) hits.set(k, fresh);
      else hits.delete(k);
    }
  }, Math.min(opts.windowMs, 60_000));
  timer.unref();
  const recent = (key: string) => {
    const cutoff = Date.now() - opts.windowMs;
    const fresh = (hits.get(key) ?? []).filter((t) => t > cutoff);
    hits.set(key, fresh);
    return fresh;
  };
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? 'unknown';
    if (recent(key).length >= opts.max) {
      res.setHeader('Retry-After', String(Math.ceil(opts.windowMs / 1000)));
      return next(new HttpError(429, opts.message));
    }
    if (opts.countOnlyFailures) {
      res.on('finish', () => {
        if (res.statusCode === 401) hits.get(key)?.push(Date.now()) ?? hits.set(key, [Date.now()]);
      });
    } else {
      hits.get(key)?.push(Date.now());
    }
    next();
  };
}

/** Ограничение числа одновременных тяжёлых задач (экспорт). */
export function limiter(max: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((r) => waiting.push(r));
    running++;
    try {
      return await fn();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}
