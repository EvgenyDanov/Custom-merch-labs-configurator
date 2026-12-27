import test from 'node:test';
import * as THREE from 'three';
import assert from 'node:assert/strict';
import type { Layer } from '../../shared/types';
import { defaultScreenEffectVisual } from '../../shared/screenSettings';
import { blendEffectMask, combinePrintEffects, effectRecipeForLayer, hasPrintEffect, roundReliefHeight, phosphorEmissionWeight, EffectMaps, EffectMaterial } from '../../web/src/screenEffectPreview';

const layer:Layer={id:'a',pieceId:'front',type:'text',text:'Hi',color:'#ffffff',cx:30,cy:40,width:20,height:10,rotation:0,visible:true};
test('visual recipes distinguish actual finishes; DTF and zero strength produce no effect',()=>{
  const foil=combinePrintEffects([defaultScreenEffectVisual('foil')]);
  const silver=combinePrintEffects([defaultScreenEffectVisual('foil-silver')]);
  const puff=combinePrintEffects([defaultScreenEffectVisual('puff')]);
  const gel=combinePrintEffects([defaultScreenEffectVisual('gel')]);
  assert.ok(foil.surface[1]>200);assert.notEqual(silver.tint?.color,foil.tint?.color);
  assert.ok(puff.accent[0]>100&&puff.surface[3]>100);assert.equal(puff.surface[1],0);
  assert.ok(gel.surface[0]<puff.surface[0]);
  assert.ok(combinePrintEffects([defaultScreenEffectVisual('glitter')]).accent[2]>100);
  assert.ok(combinePrintEffects([defaultScreenEffectVisual('reflective')]).accent[3]>100);
  assert.ok(combinePrintEffects([defaultScreenEffectVisual('glow')]).accent[1]>combinePrintEffects([defaultScreenEffectVisual('fluorescent')]).accent[1]);
  assert.equal(hasPrintEffect(combinePrintEffects([{...defaultScreenEffectVisual('foil'),intensity:0}])),false);
  const legacy={technique:'Шелкография',screenPrinting:{pieces:{front:{technology:'plastisol' as const,effects:['puff']}}}};
  assert.ok(hasPrintEffect(effectRecipeForLayer(layer,legacy,[])));
  assert.equal(hasPrintEffect(effectRecipeForLayer({...layer,application:{technique:'dtf'}},legacy,[])),false);
  assert.ok(effectRecipeForLayer({...layer,application:{technique:'screen',technology:'plastisol',effects:['foil-silver']}},{technique:'ДТФ'},[]).surface[1]>200);
});
test('packed mask follows opacity and z order; artwork holes and neighboring pixels stay untouched',()=>{
  const surface=new Uint8Array(4*6),accent=new Uint8Array(4*6);
  const mask=new Uint8ClampedArray([0,0,0,255,1,1,1,128,255,255,255,0]);
  const foil=combinePrintEffects([defaultScreenEffectVisual('foil')]);
  blendEffectMask(surface,accent,3,mask,3,1,0,1,foil);
  assert.deepEqual([...surface.slice(0,12)],Array(12).fill(0));
  assert.deepEqual([...surface.slice(12,16)],foil.surface);
  assert.deepEqual([...surface.slice(16,20)],foil.surface.map(v=>Math.round(v*128/255)));
  assert.deepEqual([...surface.slice(20,24)],[0,0,0,0]);
  blendEffectMask(surface,accent,3,new Uint8ClampedArray([0,0,0,255,0,0,0,128,0,0,0,0]),3,1,0,1,combinePrintEffects([]));
  assert.deepEqual([...surface.slice(12,16)],[0,0,0,0]);
  assert.deepEqual([...surface.slice(16,20)],foil.surface.map(v=>Math.round(Math.round(v*128/255)*127/255)));
});

test('rounded relief remains inside the source alpha and thick areas have a gentle bevel',()=>{
  const width=21,height=21,surface=new Uint8Array(width*height*4),accent=new Uint8Array(width*height*4);
  for(let y=1;y<20;y++)for(let x=1;x<20;x++){surface[(y*width+x)*4+3]=200;accent[(y*width+x)*4]=200;}
  roundReliefHeight(surface,accent,width,height,1);
  const at=(x:number,y:number)=>accent[(y*width+x)*4];
  assert.equal(at(0,10),0);assert.ok(at(1,10)<at(3,10)&&at(3,10)<at(5,10));assert.equal(at(10,10),200);
  assert.equal(at(1,10),at(19,10));assert.equal(at(10,1),at(10,19));
});

test('phosphorescence uses source lightness and chroma, not the daylight hue',()=>{
  const white=phosphorEmissionWeight([1,1,1]), gray=phosphorEmissionWeight([.216,.216,.216]);
  assert.ok(Math.abs(white-1)<1e-10);assert.ok(gray>.35&&gray<.6);assert.equal(phosphorEmissionWeight([0,0,0]),0);
  assert.ok(phosphorEmissionWeight([1,0,0])<gray);assert.ok(phosphorEmissionWeight([0,0,1])<phosphorEmissionWeight([1,0,0]));
  assert.ok(phosphorEmissionWeight([0,1,0])<white);
  const glow=combinePrintEffects([{...defaultScreenEffectVisual('glow'),color:'#ff0000'}]);
  assert.equal(glow.tint,undefined);assert.ok(glow.accent[1]>0);
});

test('one material retains live effect uniform identity across disable/re-enable and shader variants',()=>{
  const mat=new THREE.MeshPhysicalMaterial();const controller=new EffectMaterial(mat),piece={width:400,height:500};
  const first=new EffectMaps(piece,256,false),next=new EffectMaps(piece,256,false);next.hasRetro=true;
  const compile=()=>{const shader={uniforms:{} as Record<string,{value:unknown}>,fragmentShader:'#include <map_pars_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>'};mat.onBeforeCompile(shader as never,{} as never);return shader;};
  controller.apply(first,piece);const cacheKey=mat.customProgramCacheKey(),version=mat.version;
  const cached=compile();assert.equal(cached.uniforms.cmlEffectSurface.value,first.surface);assert.equal(cached.uniforms.cmlEffectActive.value,true);
  controller.deactivate();assert.equal(cached.uniforms.cmlEffectSurface.value,null);assert.equal(cached.uniforms.cmlEffectActive.value,false);
  assert.equal(mat.customProgramCacheKey(),cacheKey);assert.equal(mat.version,version);
  controller.apply(next,piece);assert.equal(cached.uniforms.cmlEffectSurface.value,next.surface);assert.equal(cached.uniforms.cmlEffectActive.value,true);
  assert.equal(mat.retroreflectivity,0);assert.equal(mat.version,version,'retroreflection must not change the shader define');
  const variant=compile();assert.equal(variant.uniforms.cmlEffectSurface,cached.uniforms.cmlEffectSurface);assert.equal(variant.uniforms.cmlEffectActive,cached.uniforms.cmlEffectActive);
  controller.dispose();first.dispose();next.dispose();assert.equal(cached.uniforms.cmlEffectActive.value,false);
});
