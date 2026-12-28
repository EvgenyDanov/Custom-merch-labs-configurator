import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { HeatRevealMaterial, volumeTextureSize } from '../../web/src/volumePreview';

test('volume print resolution is no longer tied to physical dimensions and stays bounded',()=>{
  const full=volumeTextureSize(200,96,1,4096,true);
  assert.deepEqual(full,{width:2048,height:983});
  assert.deepEqual(volumeTextureSize(200,96,1,4096,false),{width:384,height:184});
  for(const count of [1,2,16,128,1024]){
    for(const [w,h] of [[95,95],[6,80],[200,96],[2000,1]]){
      const size=volumeTextureSize(w,h,count,4096,true);
      assert.ok(size.width*size.height*count<=4*1024*1024);
      assert.ok(Math.max(size.width,size.height)<=2048);
      const low=volumeTextureSize(w,h,count,256,false);
      assert.ok(Math.max(low.width,low.height)<=256);
      assert.ok(low.width*low.height*count<=320_000);
    }
  }
});

test('warming uniforms are stable and shader masks source colour without tampering with map',()=>{
  const mat=new THREE.MeshPhysicalMaterial();
  const prior=mat.onBeforeCompile,key=mat.customProgramCacheKey;
  const controller=new HeatRevealMaterial(mat);
  const shader={uniforms:{},vertexShader:'#include <common>\n#include <project_vertex>',fragmentShader:'#include <common>\n#include <color_fragment>'};
  mat.onBeforeCompile(shader as never,{} as never);
  const uniforms=shader.uniforms as Record<string,{value:unknown}>;
  const progress=uniforms.cmlHeatProgress;
  assert.ok(shader.vertexShader.includes('modelMatrix*cmlHeatWorld'));
  assert.ok(shader.fragmentShader.includes('mix(cmlHeatCold,diffuseColor.rgb,cmlHeatReveal)'));
  controller.setCold('#112233');controller.setBounds(-50,100);controller.setProgress(.42);
  assert.equal(progress.value,.42);
  controller.setProgress(1);assert.equal(progress.value,1);
  assert.equal(uniforms.cmlHeatProgress,progress);
  assert.equal((uniforms.cmlHeatCold.value as THREE.Color).getHexString(),'112233');
  controller.dispose();
  assert.equal(mat.onBeforeCompile,prior);
  assert.equal(mat.customProgramCacheKey,key);
});
