import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {VolumeGlitterMaterial} from '../../web/src/volumeGlitter';
import {HeatRevealMaterial} from '../../web/src/volumePreview';

const fakeShader=()=>({uniforms:{},vertexShader:'#include <common>\n#include <project_vertex>',
  fragmentShader:'#include <common>\n#include <map_fragment>\n#include <opaque_fragment>'});
function compile(mat:THREE.Material){
  const shader=fakeShader();mat.onBeforeCompile(shader as never,{} as never);return shader;
}

test('volume glitter preserves the original map and uses stationary microfacet reflected light, not time/emission',()=>{
  const tex=new THREE.Texture(),mat=new THREE.MeshPhysicalMaterial({map:tex,color:'#ffffff'});
  const compileBefore=mat.onBeforeCompile,keyBefore=mat.customProgramCacheKey;
  const controller=new VolumeGlitterMaterial(mat),key=mat.customProgramCacheKey();
  const s=compile(mat),uniforms=s.uniforms as Record<string,{value:unknown}>;
  const color=uniforms.cmlGlitterColor.value;
  controller.setColor('#00b6b9');
  assert.equal((color as THREE.Color).getHexString(),'00b6b9');
  const s2=compile(mat);
  assert.equal((s2.uniforms as typeof uniforms).cmlGlitterColor,uniforms.cmlGlitterColor);
  assert.equal(mat.customProgramCacheKey(),key);
  assert.ok(s.vertexShader.includes('modelMatrix*cmlGlitterWorld'));
  assert.ok(s.fragmentShader.includes('#include <map_fragment>'));
  assert.ok(s.fragmentShader.includes('directionalLights[i].color'));
  assert.ok(s.fragmentShader.includes('normalize(vViewPosition)'));
  assert.ok(s.fragmentShader.includes('dFdx(cmlGlitterQ)'));
  assert.ok(s.fragmentShader.includes('outgoingLight+='));
  assert.ok(!s.fragmentShader.includes('totalEmissiveRadiance'));
  assert.ok(!s.fragmentShader.includes('diffuseColor.rgb='));
  assert.ok(!/uniform\s+float\s+cmlGlitterTime/.test(s.fragmentShader));
  assert.equal(mat.map,tex);assert.equal(mat.color.getHexString(),'ffffff');
  controller.dispose();controller.dispose();
  assert.equal(mat.onBeforeCompile,compileBefore);assert.equal(mat.customProgramCacheKey,keyBefore);
  assert.deepEqual(compile(mat),fakeShader());
});

test('ordinary → glitter → heat → glitter on a reused material restores exact hook and cache key',()=>{
  const mat=new THREE.MeshStandardMaterial();
  const original=mat.onBeforeCompile,originalKey=mat.customProgramCacheKey;
  const glitter=new VolumeGlitterMaterial(mat);const key=mat.customProgramCacheKey();
  glitter.dispose();
  const heat=new HeatRevealMaterial(mat);
  assert.ok(mat.customProgramCacheKey().includes('cml-volume-heat-v2'));
  assert.ok(!compile(mat).fragmentShader.includes('cmlGlitterPosition'));
  heat.dispose();
  const g2=new VolumeGlitterMaterial(mat);
  assert.equal(mat.customProgramCacheKey(),key);
  assert.ok(!compile(mat).fragmentShader.includes('cmlHeatProgress'));
  g2.dispose();
  assert.equal(mat.onBeforeCompile,original);assert.equal(mat.customProgramCacheKey,originalKey);
});
