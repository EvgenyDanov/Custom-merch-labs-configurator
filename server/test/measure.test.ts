import test from 'node:test';
import assert from 'node:assert/strict';
import { printMetrics } from '../../shared/measure';
import type { Piece } from '../../shared/types';

const piece: Piece = {
  id: 'p', name: 'Перед', side: 'front', glbKey: 'front-1', contour: [[0, 0], [500, 0], [500, 700], [0, 700]], width: 500, height: 700,
  centerlineX: 250, necklineY: 80,
};
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('measure: центрированный принт — линия проходит через него, отступы симметричны', () => {
  const m = printMetrics(piece, { cx: 250, cy: 200, width: 100, height: 60, rotation: 0 });
  close(m.width, 100); close(m.height, 60);
  assert.equal(m.center!.straddles, true);
  close(m.center!.toLeft, 50); close(m.center!.toRight, 50); close(m.center!.offset, 0);
  close(m.neckline!.distance, 170 - 80);
  close(m.gaps.left, 200); close(m.gaps.right, 200); close(m.gaps.top, 170); close(m.gaps.bottom, 700 - 230);
  assert.equal(m.overhang, 0);
  assert.equal(m.outsideRatio, 0);
});

test('measure: принт сбоку от центра — расстояние до ближайшего края', () => {
  const m = printMetrics(piece, { cx: 350, cy: 200, width: 80, height: 80, rotation: 0 });
  assert.equal(m.center!.straddles, false);
  assert.equal(m.center!.side, 'right');
  close(m.center!.nearest, 310 - 250);
  const l = printMetrics(piece, { cx: 150, cy: 200, width: 80, height: 80, rotation: 0 });
  assert.equal(l.center!.side, 'left');
  close(l.center!.nearest, 250 - 190);
});

test('measure: поворот на 90° меняет габарит местами', () => {
  const m = printMetrics(piece, { cx: 250, cy: 200, width: 100, height: 40, rotation: 90 });
  close(m.width, 40); close(m.height, 100);
  close(m.top, 150);
});

test('measure: верх принта выше линии горловины — расстояние отрицательное', () => {
  const m = printMetrics(piece, { cx: 250, cy: 100, width: 60, height: 60, rotation: 0 });
  close(m.neckline!.distance, 70 - 80);
});

test('measure: принт выступает за деталь — выход в мм и доля вне контура', () => {
  const out = printMetrics(piece, { cx: 470, cy: 200, width: 100, height: 50, rotation: 0 });
  close(out.overhang, 20);
  assert.ok(out.outsideRatio > 0.1 && out.outsideRatio < 0.25, String(out.outsideRatio));
});

import { aspectMismatch, guessPiece, mapUv, meshKey, resolveBinding } from '../../shared/glbBinding';

const pieces: Piece[] = [
  { ...piece, id: 'f', name: 'Перед', glbKey: 'front-1', side: 'front' },
  { ...piece, id: 'b', name: 'Спинка', glbKey: 'back-1', side: 'back' },
  { ...piece, id: 'l', name: 'Рукав левый', glbKey: 'left-1', side: 'left' },
];

test('glb: ключи мешей и автоопределение по именам из CLO/Blender', () => {
  assert.equal(meshKey('Front', 0), 'Front');
  assert.equal(meshKey('Front', 2), 'Front#2');
  const taken = new Set<string>();
  assert.equal(guessPiece('Front_Body', '', pieces, taken)?.id, 'f');
  assert.equal(guessPiece('Back', '', pieces, taken)?.id, 'b');
  assert.equal(guessPiece('Sleeve_L', '', pieces, taken)?.id, 'l');
  assert.equal(guessPiece('Cotton', 'print_back-1', pieces, taken)?.id, 'b');
  assert.equal(guessPiece('Pocket', '', pieces, taken), null);
});

test('glb: роли — манекен скрывается, неопознанное красится как ткань, сохранённое главнее авто', () => {
  const taken = new Set<string>();
  assert.equal(resolveBinding(undefined, 'Avatar', 'Avatar', '', pieces, taken).role, 'hidden');
  assert.equal(resolveBinding(undefined, 'Button', 'Button', '', pieces, taken).role, 'fabric');
  assert.equal(resolveBinding(undefined, 'X', 'X', 'fabric', pieces, taken).role, 'fabric');
  const saved = [{ mesh: 'Front', role: 'static' as const }];
  assert.equal(resolveBinding(saved, 'Front', 'Front', '', pieces, new Set()).role, 'static');
});

test('glb: ориентация UV — повороты и отражения обратимы', () => {
  assert.deepEqual(mapUv(0.2, 0.3, {}), [0.2, 0.3]);
  const [a, b] = mapUv(0.2, 0.3, { flipV: true });
  close(a, 0.2); close(b, 0.7);
  const r = mapUv(0.2, 0.3, { rotate: 90 });
  close(r[0], 0.3); close(r[1], 0.8);
  const r360 = [90, 90, 90, 90].reduce((uv) => mapUv(uv[0], uv[1], { rotate: 90 }), [0.2, 0.3] as [number, number]);
  close(r360[0], 0.2); close(r360[1], 0.3);
});

test('glb: сверка пропорций развёртки и выкройки', () => {
  close(aspectMismatch(0.4, 0.56, { width: 500, height: 700 }), 0.0, );
  assert.ok(aspectMismatch(0.7, 0.5, { width: 500, height: 700 }) > 0.5);
  close(aspectMismatch(0.7, 0.5, { width: 500, height: 700 }, 90), 0.0);
});

import { groupPrints } from '../../shared/prints';
import type { Layer } from '../../shared/types';

const layer = (o: Partial<Layer>): Layer => ({ id: Math.random().toString(), pieceId: 'p', type: 'text', text: 'x', cx: 250, cy: 200, width: 100, height: 40, rotation: 0, visible: true, ...o }) as Layer;

test('prints: соседние слои — одна форма, далёкие — разные, вне детали и на детали без печати не печатаются', () => {
  const near = groupPrints({ pieces: [piece] }, { layers: [layer({ cy: 200 }), layer({ cy: 250 })] });
  assert.equal(near.prints.length, 1);
  assert.equal(near.prints[0].label, 'Перед');
  close(near.prints[0].y0, 180); close(near.prints[0].y1, 270);

  const far = groupPrints({ pieces: [piece] }, { layers: [layer({ cy: 100 }), layer({ cy: 500 })] });
  assert.equal(far.prints.length, 2);
  assert.deepEqual(far.prints.map((p) => p.label), ['Перед, принт 1', 'Перед, принт 2']);

  const off = groupPrints({ pieces: [piece] }, { layers: [layer({ cx: 5000 })] });
  assert.equal(off.prints.length, 0);
  assert.equal(off.outside[0].reason, 'off-piece');

  const np = groupPrints({ pieces: [{ ...piece, printable: false }] }, { layers: [layer({})] });
  assert.equal(np.prints.length, 0);
  assert.equal(np.outside[0].reason, 'not-printable');
});
