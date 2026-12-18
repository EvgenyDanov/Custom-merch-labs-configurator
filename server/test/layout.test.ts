import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, box } from '../../shared/layout';
import type { Piece } from '../../shared/types';
import { duplicatePiece } from '../lib/pieceOps';

function piece(side: Piece['side'], width: number, height: number): Piece {
  return { id: side, name: side, glbKey: side, side, width, height, contour: [[0,0],[width,0],[width,height],[0,height]] };
}

test('Раскладка: воротник и рукава над передом и спинкой, без изменения исходных деталей', () => {
  const pieces = [piece('back', 550, 750),piece('left',200,410),piece('front',550,740),piece('right',200,410),piece('other',300,24)];
  const before = structuredClone(pieces);
  const {items: [back,left,front,right,collar]} = arrange(pieces);
  assert.equal(back.y,front.y);
  assert.ok(front.x+front.w < back.x);
  assert.ok(collar.y+collar.h < left.y);
  assert.ok(left.y+left.h < back.y);
  assert.equal(left.y,right.y);
  assert.equal(left.w,410);
  assert.equal(left.x+left.w/2,back.x+back.w/2);
  assert.deepEqual(pieces,before);
});

test('Ручные координаты, повороты и новая копия не влияют на исходную деталь', () => {
  const a = piece('left',220,420);
  a.layout = {x:-200,y:-500,rotation:270};
  const b = duplicatePiece(a,[a],true);
  const {items, left, top} = arrange([a,b]);
  assert.deepEqual([left,top],[-200,-500]);
  assert.deepEqual(box(a,270),{w:420,h:220,dx:0,dy:220});
  assert.equal(b.layout,undefined);
  assert.ok(items[1].y > items[0].y+items[0].h);
});
