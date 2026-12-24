import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { spectrumToHex } from '../server/lib/colorExpert.ts';
import { BUILTIN_FONT_CATALOG, TYPOGRAPHY_FONTS } from '../shared/textTypography.ts';

// Проверяем сборку после удаления dev-зависимостей, без рабочих данных и получателей.
const dataDir = mkdtempSync(join(tmpdir(), 'custom-merch-check-'));
try {
  const adminToken = randomUUID();
  const instance = createApp({ dataDir, adminToken });
  const server = instance.app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    async function read(path, headers = {}) {
      const response = await fetch(base + path, { headers, signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200, path);
      return response;
    }
    assert.equal((await (await read('/api/health')).json()).ok, true);
    assert.equal((await (await read('/api/admin/check', { 'x-admin-token': adminToken })).json()).ok, true);
    for (const path of ['/', '/admin.html']) {
      const response = await read(path);
      assert.match(response.headers.get('x-robots-tag') || '', /noindex/);
      const html = await response.text();
      const assets = new Set(Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), m => m[1]));
      assert.ok(assets.size, 'Нет ресурсов страницы ' + path);
      for (const asset of assets) await (await read(asset)).arrayBuffer();
    }
    assert.equal(spectrumToHex(Array(31).fill(25)), '#898989');
    assert.deepEqual(await (await read('/api/admin/supplier-palettes', { 'x-admin-token': adminToken })).json(), []);
    const catalog = await (await read('/api/fonts')).json();
    assert.deepEqual(catalog, BUILTIN_FONT_CATALOG);
    assert.deepEqual(await (await read('/api/admin/fonts', { 'x-admin-token': adminToken })).json(), catalog);
    for (const { file } of TYPOGRAPHY_FONTS) {
      const bytes = await (await read('/fonts/' + file)).arrayBuffer();
      assert.ok(bytes.byteLength > 1000, file);
    }
    console.log('Проверены SQLite, API, вход администратора, страницы, сборка, шрифты и палитры.');
  } finally {
    server.close();
    instance.close();
  }
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
