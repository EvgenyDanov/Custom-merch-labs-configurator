import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {installClothFacingNormals} from '../../web/src/clothFacingNormals';

test('cloth correction composes the material hook, uses a distinct program key and restores both',()=>{
  const mat=new THREE.MeshPhysicalMaterial({side:THREE.DoubleSide});
  const base=(shader:Parameters<THREE.Material['onBeforeCompile']>[0])=>{shader.fragmentShader+='\n// existing hook';};
  const key=()=> 'existing-program';
  mat.onBeforeCompile=base;mat.customProgramCacheKey=key;
  const restore=installClothFacingNormals(mat);
  const shader={fragmentShader:'#include <normal_fragment_begin>\n#include <normal_fragment_maps>'} as Parameters<THREE.Material['onBeforeCompile']>[0];
  mat.onBeforeCompile(shader,{} as THREE.WebGLRenderer);
  assert.match(shader.fragmentShader,/existing hook/);
  assert.equal(shader.fragmentShader.match(/vec3 cmlClothFacingNormal/g)?.length,1);
  assert.ok(shader.fragmentShader.indexOf('if (dot(normal, cmlClothFacingNormal) < 0.0)')<shader.fragmentShader.indexOf('mat3 tbn'));
  assert.match(shader.fragmentShader,/#include <normal_fragment_maps>/);
  assert.notEqual(mat.customProgramCacheKey(),key());
  restore();
  assert.equal(mat.onBeforeCompile,base);assert.equal(mat.customProgramCacheKey,key);
});

test('cloth correction does not change the texture, material settings or mesh geometry',()=>{
  const tex=new THREE.Texture(),mat=new THREE.MeshPhysicalMaterial({map:tex,color:0xabcdef,roughness:.98,side:THREE.DoubleSide});
  const geom=new THREE.PlaneGeometry(1,1),mesh=new THREE.Mesh(geom,mat);
  const attrs=Object.fromEntries(Object.entries(geom.attributes).map(([k,a])=>[k,a.array.slice()]));
  const restore=installClothFacingNormals(mat);
  assert.equal(mesh.geometry,geom);assert.equal(mesh.material,mat);assert.equal(mat.map,tex);
  assert.equal(mat.color.getHex(),0xabcdef);assert.equal(mat.roughness,.98);assert.equal(mat.side,THREE.DoubleSide);
  for(const [k,v] of Object.entries(attrs))assert.deepEqual(geom.getAttribute(k).array,v);
  restore();tex.dispose();geom.dispose();
});
