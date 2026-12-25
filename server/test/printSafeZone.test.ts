import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bbox, pointInPolygon } from '../../shared/geometry';
import { printSafeZone, printTouchesMargin } from '../../shared/printSafeZone';
import { DEFAULT_SAFE_MARGIN_MM, validSafeMargin } from '../../shared/printSafeZoneSettings';
import type { Pt } from '../../shared/types';
import { parsePatternSvg } from '../lib/svgPattern';

const rect = (w:number,h:number):Pt[] => [[0,0],[w,0],[w,h],[0,h]];
const print = (cx:number,cy:number,width=20,height=20,rotation=0)=>({cx,cy,width,height,rotation});

test('Отступ в реальных мм не зависит от масштаба экрана и направления обхода',()=>{
  for (const [w,h] of [[100,80],[500,700],[350,230]]) {
    for (const contour of [rect(w,h),rect(w,h).reverse()]) {
      const area=printSafeZone(contour,DEFAULT_SAFE_MARGIN_MM);
      assert.equal(area.inner.length,1);
      assert.deepEqual(bbox(area.inner[0]),{minX:10,minY:10,maxX:w-10,maxY:h-10});
      assert.equal(printTouchesMargin(area,print(w/2,h/2)),false);
      assert.equal(printTouchesMargin(area,print(15,h/2)),true);
      assert.equal(printTouchesMargin(area,print(40,h/2)),false);
      assert.equal(printTouchesMargin(area,print(-20,h/2)),false);
    }
  }
});

test('Маркер реагирует на поворот, всю площадь принта и пересечение вогнутой горловины',()=>{
  const area=printSafeZone(rect(100,100),10);
  assert.equal(printTouchesMargin(area,print(23,50,24,24,0)),false);
  assert.equal(printTouchesMargin(area,print(23,50,24,24,45)),true);
  assert.equal(printTouchesMargin(area,print(50,50,150,150)),true);
  // Глубокий вырез между плечами: углы широкого принта могут быть внутри,
  // но его середина пересекает границу выреза.
  const neck:Pt[]=[[0,0],[35,0],[35,35],[65,35],[65,0],[100,0],[100,150],[0,150]];
  const z=printSafeZone(neck,10);
  assert.equal(printTouchesMargin(z,print(50,25,70,20)),true);
  assert.equal(printTouchesMargin(z,print(50,75,60,30)),false);
  assert.equal(printTouchesMargin(z,print(50,-30,20,20)),false);
});

test('Узкие детали и разделение внутренней области не создают ложную зону печати',()=>{
  const narrow=printSafeZone(rect(15,100),10);
  assert.equal(narrow.inner.length,0);
  assert.equal(printTouchesMargin(narrow,print(7,50,2,2)),true);
  const lobes:Pt[]=[[0,0],[50,0],[50,20],[100,20],[100,0],[150,0],[150,50],[100,50],[100,30],[50,30],[50,50],[0,50]];
  const z=printSafeZone(lobes,10);
  assert.equal(z.inner.length,2);
  assert.equal(printTouchesMargin(z,print(25,25,10,10)),false);
  assert.equal(printTouchesMargin(z,print(75,25,5,5)),true);
  assert.equal(printTouchesMargin(z,print(125,25,10,10)),false);
  assert.equal(printTouchesMargin(printSafeZone(rect(100,100),0),print(5,5)),false);
});

test('Офсет реальных лекал CLO остаётся внутри исходного контура',()=>{
  const {pieces}=parsePatternSvg(fs.readFileSync(new URL('../../examples/test-tshirt-clo-300dpi.svg',import.meta.url),'utf8'),{mmPerUnit:25.4/300});
  for(const p of pieces) {
    const z=printSafeZone(p.contour,10);
    for(const inner of z.inner) {
      for(const [x,y] of inner) assert.ok(pointInPolygon(x,y,p.contour),p.name);
    }
  }
  assert.equal(validSafeMargin(0),true);
  assert.equal(validSafeMargin(50),true);
  for(const bad of [-1,51,2.1,NaN,'10',null])assert.equal(validSafeMargin(bad),false);
});
