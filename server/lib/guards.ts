import type { NextFunction, Request, Response } from 'express';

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
