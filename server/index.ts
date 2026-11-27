import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const port = Number(env.PORT ?? 8787);
const dataDir = env.DATA_DIR ?? path.join(HERE, '..', 'data');

if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 12) {
  console.error('Задайте ADMIN_TOKEN (не короче 12 символов) в .env или окружении: без него админ-панель закрыта.');
  process.exit(1);
}

const trust = env.TRUST_PROXY;
const { app, housekeeping } = createApp({
  dataDir,
  adminToken: env.ADMIN_TOKEN,
  orderWebhook: env.ORDER_WEBHOOK_URL ? { url: env.ORDER_WEBHOOK_URL, publicUrl: env.PUBLIC_URL } : undefined,
  projectTtlDays: env.PROJECT_TTL_DAYS ? Number(env.PROJECT_TTL_DAYS) : undefined,
  trustProxy: trust === undefined ? undefined : /^\d+$/.test(trust) ? Number(trust) : trust === 'true' ? true : trust,
});
console.log('Уборка при запуске:', housekeeping());
app.listen(port, () => console.log(`labs-configurator: http://localhost:${port}`));
