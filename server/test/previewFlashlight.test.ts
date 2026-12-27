import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { flashlightFabricGain, FLASHLIGHT_REFERENCE_INTENSITY } from '../../web/src/previewFlashlight';
import { EffectMaps, EffectMaterial } from '../../web/src/screenEffectPreview';

test('bounded flashlight exposure gives dark textile more local light without overexposing pale fabrics',()=>{
  let prior=Infinity;
  for(let n=0;n<256;n++){
    const hex='#'+n.toString(16).padStart(2,'0').repeat(3),gain=flashlightFabricGain(hex);
    assert.ok(gain>=1.15&&gain<=5.001&&gain<=prior+1e-10);
    prior=gain;
  }
  assert.equal(flashlightFabricGain('#000000'),5);
  assert.equal(flashlightFabricGain('#191919'),5);
  assert.ok(flashlightFabricGain('#a99d88')>1.5&&flashlightFabricGain('#a99d88')<4);
  assert.equal(flashlightFabricGain('#ffffff'),1.15);
  assert.equal(flashlightFabricGain('bad'),1.15);
  assert.ok(FLASHLIGHT_REFERENCE_INTENSITY*flashlightFabricGain('#000000')<=8.25);
});

test('torch normalization uses stable uniforms, compensates only reflective spot return, and resets with ordinary light',()=>{
  const material=new THREE.MeshPhysicalMaterial(),effect=new EffectMaterial(material),piece={width:400,height:500},maps=new EffectMaps(piece,256,false);
  effect.apply(maps,piece);
  const shader={uniforms:{} as Record<string,{value:unknown}>,fragmentShader:'#include <map_pars_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>\n#include <lights_fragment_begin>'};
  material.onBeforeCompile(shader as never,{} as never);
  const inverse=shader.uniforms.cmlEffectTorchInverseGain;
  effect.setDark(true,5);assert.equal(inverse.value,.2);
  assert.ok(shader.fragmentShader.includes('beam.color*cmlEffectTorchInverseGain'));
  assert.ok(shader.fragmentShader.includes('getSpotLightInfo( spotLight, geometryPosition, directLight );\nif(cmlEffectActive && cmlEffectDark) directLight.color*=mix(1.,cmlEffectTorchInverseGain'));
  effect.setDark(false);assert.equal(inverse.value,1);
  effect.deactivate();effect.apply(maps,piece);effect.setDark(true,2);assert.equal(inverse.value,.5);
  effect.dispose();maps.dispose();
});
