import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateProductGlb } from '../lib/glb';
import type { Product } from '../../shared/types';

/** Минимальный GLB: нужен только JSON-блок, как делают CLO/Blender структурно. */
function glb(json: object): string {
  let body = Buffer.from(JSON.stringify(json), 'utf8');
  body = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'ascii');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + body.length, 8);
  const ch = Buffer.alloc(8);
  ch.writeUInt32LE(body.length, 0);
  ch.writeUInt32LE(0x4e4f534a, 4);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'glb-')), 'm.glb');
  fs.writeFileSync(file, Buffer.concat([head, ch, body]));
  return file;
}

const product = (bindings: Product['glbBindings']): Product => ({
  id: 'p', name: 'Футболка', status: 'draft', version: 0, patternId: 'x', colors: [], sizes: [], techniques: [], fabric: 'x',
  createdAt: '', updatedAt: '', glbBindings: bindings,
  pieces: [{ id: 'f', name: 'Перед', side: 'front', glbKey: 'front-1', contour: [], width: 400, height: 500, zones: [{ id: 'z', label: 'з', x: 0, y: 0, w: 100, h: 100 }] }],
});

// Как после экспорта из CLO: имена мешей — названия деталей, материалы — ткани, в имени есть пробел.
const clo = {
  asset: { version: '2.0' },
  materials: [{ name: 'Cotton' }],
  nodes: [{ name: 'Front Body', mesh: 0 }, { name: 'Avatar', mesh: 1 }],
  meshes: [
    { name: 'Front Body', primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] },
    { name: 'Avatar', primitives: [{ attributes: { POSITION: 2 }, material: 0 }] },
  ],
};

test('glb: модель из CLO без печатных материалов принимается, если меш привязан к детали', () => {
  const file = glb(clo);
  assert.deepEqual(validateProductGlb(file, product([{ mesh: 'Front Body', role: 'print', pieceId: 'f' }, { mesh: 'Avatar', role: 'hidden' }])), []);
});

test('glb: ошибки привязки — нет привязки, нет меша, нет UV', () => {
  const file = glb(clo);
  assert.match(validateProductGlb(file, product([{ mesh: 'Avatar', role: 'hidden' }])).join(' '), /не привязана к мешу/);
  assert.match(validateProductGlb(file, product([{ mesh: 'Nope', role: 'print', pieceId: 'f' }])).join(' '), /не найден в GLB/);
  assert.match(validateProductGlb(file, product([{ mesh: 'Avatar', role: 'print', pieceId: 'f' }])).join(' '), /нет UV/);
});

test('glb: без привязок остаётся старая проверка материалов', () => {
  const file = glb(clo);
  assert.match(validateProductGlb(file, product(undefined)).join(' '), /обязательные материалы/);
});
