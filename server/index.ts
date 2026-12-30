import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { listener } from './lib/listener';
import { installedUpdates } from './lib/updates';
import { resolveEskizIntakeConfig } from './lib/eskizIntake';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const port = Number(env.PORT ?? 8787);
const host = env.HOST || '0.0.0.0';
const dataDir = env.DATA_DIR ?? path.join(HERE, '..', 'data');

if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 12) {
  console.error('Задайте ADMIN_TOKEN (не короче 12 символов) в .env или окружении: без него админ-панель закрыта.');
  process.exit(1);
}

const trust = env.TRUST_PROXY?.trim();
const eskiz=resolveEskizIntakeConfig(env);
if(eskiz.setupError)console.warn('Передача в ЭСКИЗ отключена: проверьте отдельную конфигурацию HTTPS, кода установки и ключа.');
const network=listener(dataDir,host,port);
const { app, housekeeping } = createApp({
  network,
  updates:installedUpdates(env.CML_INSTANCE,dataDir),
  dataDir,
  adminToken: env.ADMIN_TOKEN,
  publicUrl: env.PUBLIC_URL || undefined,
  proxyIp: env.PROXY_IP || undefined,
  eskizIntake: eskiz.config,
  eskizIntakeSetupError: eskiz.setupError,
  orderWebhook: env.ORDER_WEBHOOK_URL ? { url: env.ORDER_WEBHOOK_URL, publicUrl: env.PUBLIC_URL } : undefined,
  projectTtlDays: env.PROJECT_TTL_DAYS ? Number(env.PROJECT_TTL_DAYS) : undefined,
  trustProxy: !trust ? undefined : /^\d+$/.test(trust) ? Number(trust) : trust === 'true' ? true : trust,
});
await network.bind(app,network.current());
console.log('Уборка при запуске:', housekeeping());
