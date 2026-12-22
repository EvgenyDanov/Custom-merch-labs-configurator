import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Piece} from '../../shared/types';
import {placement} from '../lib/placement';

const sleeve:Piece={id:'a',name:'Рукав',side:'left',glbKey:'arm',width:200,height:400,
  contour:[[0,200],[60,0],[200,40],[200,360],[60,400]]};

test('Боковое лекало рукава: от прямого низа до края печати, поперёк от середины',()=>{
  const file={x:100,y:160,w:30,h:60};
  const m=placement(sleeve,file,1);
  assert.equal(m.rotation,90);
  assert.deepEqual([m.gap,m.offset,m.pw,m.ph],[70,10,60,30]);
  const mirrored:Piece={...sleeve,side:'right',contour:sleeve.contour.map(([x,y])=>[200-x,y])};
  const right=placement(mirrored,{...file,x:70},1);
  assert.deepEqual([right.rotation,right.gap,right.offset],[270,70,-10]);
});

test('Вертикальный рукав: низ на любой стороне, для неоднозначной формы нужна проверка',()=>{
  const rotated:Piece={...sleeve,width:400,height:200,contour:sleeve.contour.map(([x,y])=>[400-y,x])};
  const file={x:170,y:100,w:60,h:30};
  const m=placement(rotated,file,1);
  assert.deepEqual([m.rotation,m.gap,m.offset],[0,70,0]);
  const reverse=placement({...rotated,contour:rotated.contour.map(([x,y])=>[x,200-y])},{...file,y:70},1);
  assert.deepEqual([reverse.rotation,reverse.gap,reverse.offset],[180,70,0]);
  assert.ok(placement({...rotated,contour:[[0,0],[400,0],[400,200],[0,200]]},file,1).uncertain);
});

test('Перед и спинка: от шва горловины до верхнего края и от оси до центра',()=>{
  for (const side of ['front','back'] as const) {
    const m=placement({...sleeve,side,centerlineX:90,necklineY:30},{x:40,y:120,w:80,h:40},1);
    assert.deepEqual([m.gap,m.offset],[90,-10]);
  }
});
