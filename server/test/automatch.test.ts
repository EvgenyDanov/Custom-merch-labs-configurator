import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePatternSvg } from '../lib/svgPattern';
import { readGlbGeometry, type GlbMeshGeometry } from '../lib/glbGeometry';
import { matchMeshesToPieces } from '../lib/shapeMatch';
import { duplicatePiece, mirrorPiece, scalePiece } from '../lib/pieceOps';
import { mapUv } from '../../shared/glbBinding';
import type { Piece } from '../../shared/types';

const svg = fs.readFileSync(new URL('../../fixtures/clo-tshirt-300dpi.svg', import.meta.url), 'utf8');
const toPieces = (mm?: number): Piece[] => parsePatternSvg(svg, { mmPerUnit: mm }).pieces.map((p, i) => ({ ...p, id: `p${i + 1}`, side: 'other', glbKey: `k${i}`, zones: [] }) as Piece);

/** Синтетический меш: контур детали, повёрнутый/отражённый как у CLO, веером из центра. UV в метрах. */
function fakeMesh(piece: Piece, key: string, flipU: boolean, rotate: 0 | 90 | 180 | 270): GlbMeshGeometry {
  // Обратное преобразование: ищем (nu,nv), которые mapUv переводит в (x/W, y/H) детали.
  const inv = (x: number, y: number): [number, number] => {
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) void a, b;
    // перебираем кандидатов на сетке: достаточно для проверки, т.к. преобразование — диэдральное
    for (const cand of [[x, y], [1 - x, y], [x, 1 - y], [1 - x, 1 - y], [y, x], [1 - y, x], [y, 1 - x], [1 - y, 1 - x]] as Array<[number, number]>) {
      const [u, v] = mapUv(cand[0], cand[1], { flipU, rotate });
      if (Math.abs(u - x) < 1e-9 && Math.abs(v - y) < 1e-9) return cand;
    }
    throw new Error('no inverse');
  };
  const swap = rotate === 90 || rotate === 270;
  const wm = (swap ? piece.height : piece.width) / 1000, hm = (swap ? piece.width : piece.height) / 1000;
  const pts = piece.contour.map(([x, y]) => inv(x / piece.width, y / piece.height));
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const t: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    for (const [u, v] of [[cx, cy], a, b]) t.push(u * wm, v * hm - hm); // как в CLO: v отрицательный, верх детали — минимальный v
  }
  const tris = Float32Array.from(t);
  return { index: 0, key, name: key, materialName: '', tris, uvMin: [0, -hm], uvMax: [wm, 0], size: [1, 1, 1], center: [0, 0, 0] };
}

test('automatch: несимметричная деталь — все 8 ориентаций восстанавливаются', () => {
  const L: Piece = { id: 'L', name: 'L', side: 'other', glbKey: 'L', contour: [[0, 0], [60, 0], [60, 40], [30, 40], [30, 100], [0, 100]], width: 60, height: 100, zones: [] };
  const decoy: Piece = { ...L, id: 'D', contour: [[0, 0], [60, 0], [60, 100], [0, 100]] };
  for (const rotate of [0, 90, 180, 270] as const) for (const flipU of [false, true]) {
    const res = matchMeshesToPieces([fakeMesh(L, 'm', flipU, rotate)], [L, decoy]);
    const b = res.bindings[0];
    assert.equal(b.pieceId, 'L');
    assert.equal(!!b.flipU, flipU, `flipU при rotate=${rotate}`);
    assert.equal(b.rotate ?? 0, rotate);
  }
});

test('automatch: реальные детали из CLO распознаются, рукава и кант — с поворотом 90°', () => {
  const pieces = toPieces(25.4 / 300);
  const res = matchMeshesToPieces(pieces.map((p, i) => fakeMesh(p, `m${i}`, false, i === 0 || i === 2 ? 0 : 90)), pieces);
  assert.equal(res.matches.length, 5);
  for (const b of res.bindings) assert.equal(b.rotate ?? 0, b.mesh === 'm0' || b.mesh === 'm2' ? 0 : 90, b.mesh);
});

test('automatch: масштаб 96 dpi вместо 300 dpi определяется по метровым UV', () => {
  const good = toPieces(25.4 / 300);
  const bad = toPieces();
  const meshes = good.map((p, i) => fakeMesh(p, `m${i}`, false, 0));
  const res = matchMeshesToPieces(meshes, bad);
  assert.ok(res.scale, 'масштаб должен быть предложен');
  assert.ok(Math.abs(res.scale!.factor - 0.32) < 0.002, String(res.scale!.factor));
  assert.equal(matchMeshesToPieces(meshes, good).scale, undefined);
});

test('automatch: перед определяется по более глубокой горловине', () => {
  const pieces = toPieces(25.4 / 300);
  const meshes = pieces.map((p, i) => fakeMesh(p, `m${i}`, false, 0));
  const s = matchMeshesToPieces(meshes, pieces).suggestions;
  assert.equal(s.find((x) => x.name === 'Перед')?.pieceId, 'p3');
  assert.equal(s.find((x) => x.name === 'Спинка')?.pieceId, 'p1');
});

test('automatch: реальный GLB из CLO (если файл лежит рядом)', { skip: !fs.existsSync('/tmp/model.glb') }, () => {
  const meshes = readGlbGeometry(fs.readFileSync('/tmp/model.glb'));
  assert.equal(meshes.length, 5);
  const res = matchMeshesToPieces(meshes, toPieces(25.4 / 300));
  assert.equal(res.matches.length, 5);
  assert.ok(res.matches.every((m) => m.score > 0.95));
});

test('pieces: зеркало рукава отражает контур, зоны и стороны; масштаб и копия', () => {
  const p: Piece = { id: 'a', name: 'Рукав', side: 'left', glbKey: 'left-1', contour: [[0, 0], [100, 0], [100, 50], [20, 50]], width: 100, height: 50, zones: [{ id: 'z', label: 'з', x: 10, y: 5, w: 30, h: 20 }], centerlineX: 30 };
  const m = mirrorPiece(p);
  assert.equal(m.side, 'right');
  assert.deepEqual(m.zones[0].x, 60);
  assert.equal(m.centerlineX, 70);
  assert.deepEqual(m.contour.map((q) => q[0]).sort((a, b) => a - b), [0, 0, 80, 100]);
  const s = scalePiece(p, 2);
  assert.equal(s.width, 200);
  assert.equal(s.zones[0].w, 60);
  const d = duplicatePiece(p, [p], true);
  assert.notEqual(d.id, p.id);
  assert.match(d.name, /зеркально/);
  assert.equal(duplicatePiece(p, [p, d], true).name, 'Рукав (зеркально 2)');
});
