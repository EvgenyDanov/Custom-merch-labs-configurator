import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {shouldReverseClothWinding,reverseClothIndex} from '../../web/src/clothWinding';

function panel(reversed=false,size=1,segments=12){
  const geom=new THREE.PlaneGeometry(size,size,segments,segments);
  if(reversed)reverseClothIndex(geom);
  const mesh=new THREE.Mesh(geom);mesh.updateMatrixWorld(true);return mesh;
}

test('consistent inverted winding is corrected once; correct and mixed garments are left intact',()=>{
  const front=panel(true,2),back=panel(true,2),sleeve=panel(true,1);
  assert.equal(shouldReverseClothWinding([[front],[back],[sleeve]]),true);
  assert.equal(shouldReverseClothWinding([[panel(false,2)],[panel(false,2)],[panel(false,1)]]),false);
  assert.equal(shouldReverseClothWinding([[front],[back],[panel(false,1)]]),false,'a substantial correct panel must veto a garment-wide reversal');
  assert.equal(shouldReverseClothWinding([[front],[panel(false,2)]]),false);
  assert.equal(shouldReverseClothWinding([]),false);
  const inconsistent=panel(true);
  inconsistent.geometry.deleteAttribute('normal');
  assert.equal(shouldReverseClothWinding([[front],[inconsistent]]),false);
});

test('surface area, not triangle count, decides orientation; mirrored and scaled nodes retain their local orientation',()=>{
  const major=panel(false,2,2),tinyDense=panel(true,0.05,120);
  assert.equal(shouldReverseClothWinding([[major],[tinyDense]]),false);
  const inverted=panel(true,2,2),tiny=panel(false,0.05,120);
  assert.equal(shouldReverseClothWinding([[inverted],[tiny]]),false,'even a small independent correctly wound panel is preserved');
  assert.equal(shouldReverseClothWinding([[panel(true,3),panel(false,1)]]),false,'a contradictory substantial primitive inside a logical panel is preserved');
  const normal=panel(false);normal.scale.set(-1,2,.5);normal.updateMatrixWorld(true);
  assert.equal(shouldReverseClothWinding([[normal]]),false);
  const reversed=panel(true);reversed.scale.set(-1,2,.5);reversed.updateMatrixWorld(true);
  assert.equal(shouldReverseClothWinding([[reversed]]),true);
});

test('reverse copied index only: all positions, smooth normals, UVs and index source survive',()=>{
  const source=new THREE.SphereGeometry(3,14,9);
  const before=source.index!.array.slice(),copy=source.clone();
  const attrs=Object.fromEntries(Object.entries(source.attributes).map(([k,a])=>[k,a.array.slice()]));
  reverseClothIndex(copy);
  for(let i=0;i<before.length;i+=3)assert.deepEqual([copy.index!.getX(i),copy.index!.getX(i+1),copy.index!.getX(i+2)],[before[i],before[i+2],before[i+1]]);
  assert.deepEqual(source.index!.array,before);
  for(const [k,v] of Object.entries(attrs))assert.deepEqual(copy.getAttribute(k).array,v);
  assert.equal(shouldReverseClothWinding([[new THREE.Mesh(copy)]]),true);
  reverseClothIndex(copy);assert.deepEqual(copy.index!.array,before);
  assert.equal(shouldReverseClothWinding([[new THREE.Mesh(copy)]]),false);
  const nonIndexed=source.toNonIndexed();reverseClothIndex(nonIndexed);
  assert.deepEqual(Array.from(nonIndexed.index!.array.slice(0,6)),[0,2,1,3,5,4]);
  assert.equal(shouldReverseClothWinding([[new THREE.Mesh(nonIndexed)]]),true);
});

test('uniformly corrupt or nearly orthogonal normals cannot establish inversion evidence',()=>{
  for(const values of [[0,0,0],[1,0,0],[NaN,0,1]]){
    const m=panel(true),n=m.geometry.getAttribute('normal');
    for(let i=0;i<n.count;i++)n.setXYZ(i,values[0],values[1],values[2]);
    assert.equal(shouldReverseClothWinding([[m]]),false);
  }
});
