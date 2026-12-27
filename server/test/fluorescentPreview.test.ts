import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { enhanceFluorescentRaster, fluorescentRgb, fluorescentWeight } from '../../shared/fluorescentPreview';
import { defaultScreenEffectVisual } from '../../shared/screenSettings';
import { blendEffectMask, combinePrintEffects, EffectMaps,EffectMaterial,EffectPainter } from '../../web/src/screenEffectPreview';
import type {Layer} from '../../shared/types';

type RGB=[number,number,number];
const hue=(rgb:RGB)=>{
  const [r,g,b]=rgb,max=Math.max(...rgb),min=Math.min(...rgb),d=max-min;
  if(!d)return 0;
  return ((max===r?(g-b)/d:max===g?(b-r)/d+2:(r-g)/d+4)*60+360)%360;
};
const distance=(a:number,b:number)=>Math.min(Math.abs(a-b),360-Math.abs(a-b));

test('Daylight fluorescent display: vivid distinct source hue families stay distinct; achromatic marks and deep shadows remain exact',()=>{
  const families:RGB[]=[[180,45,47],[208,94,34],[211,194,41],[122,190,44],[44,140,75],[45,156,184],[49,85,180],[140,52,174],[186,41,134]];
  for(const sample of families){
    const neon=fluorescentRgb(sample,.85);
    assert.ok(distance(hue(sample),hue(neon))<1.6,`${sample} → ${neon}`);
    assert.ok(Math.max(...neon)>Math.max(...sample),`${sample} did not get brighter`);
    assert.ok(Math.max(...neon)>=190,`${sample} did not become vivid`);
    assert.ok(fluorescentWeight(...sample,.85)>.4);
  }
  for(const neutral of [[255,255,255],[240,240,240],[128,128,128],[128,130,129],[0,0,0],[12,3,1],[21,1,1]] as RGB[]){
    assert.equal(fluorescentWeight(...neutral),0);assert.deepEqual(fluorescentRgb(neutral,1),neutral);
  }
  // Strong artistic control never quantizes a tonal ramp into a single neon RGB.
  const ramp=[70,95,130,175,205,245].map(v=>fluorescentRgb([v,Math.round(v*.25),Math.round(v*.1)],1)[0]);
  for(let i=1;i<ramp.length;i++)assert.ok(ramp[i]>ramp[i-1],String(ramp));
});

test('Fluorescent raster preserves alpha and fully transparent stored RGB; intensity zero is identity',()=>{
  const original=new Uint8ClampedArray([40,175,60,255,170,41,121,127,255,255,255,255,128,128,128,23,200,40,90,0]);
  const pixels=original.slice();enhanceFluorescentRaster(pixels,.85);
  for(let i=0;i<original.length;i+=4)assert.equal(pixels[i+3],original[i+3]);
  assert.notDeepEqual([...pixels.slice(0,7)],[...original.slice(0,7)]);
  assert.deepEqual([...pixels.slice(8)],[...original.slice(8)]);
  const untouched=original.slice();enhanceFluorescentRaster(untouched,0);assert.deepEqual(untouched,original);
  const explicitColor=combinePrintEffects([{...defaultScreenEffectVisual('fluorescent'),color:'#ff0000'}]);
  assert.equal(explicitColor.tint,undefined);assert.equal(explicitColor.accent[1],0);
  assert.ok(explicitColor.fluorescent!>0);
});

test('Optional fluorescence mask follows chromatic source alpha and z-order; ordinary opaque print removes it',()=>{
  const surface=new Uint8Array(24),accent=new Uint8Array(24),neon=new Uint8Array(6);
  const recipe=combinePrintEffects([defaultScreenEffectVisual('fluorescent')]);
  const mask=new Uint8ClampedArray([255,0,50,255,0,255,50,128,128,128,128,255,230,30,125,0,255,255,255,255,0,0,0,255]);
  blendEffectMask(surface,accent,6,mask,6,1,0,0,recipe,neon);
  const expected=Math.round(fluorescentWeight(255,0,50,recipe.fluorescent)*255);
  assert.equal(neon[0],expected);assert.equal(neon[1],Math.round(expected*128/255));assert.deepEqual([...neon.slice(2)],[0,0,0,0]);
  assert.deepEqual([...surface.slice(8,24)],Array(16).fill(0),'neutral and transparent source never gets glossy coating');
  const combined=combinePrintEffects([defaultScreenEffectVisual('fluorescent'),defaultScreenEffectVisual('gel')]);
  blendEffectMask(surface,accent,6,new Uint8ClampedArray([0,0,0,255]),1,1,5,0,combined,neon);
  assert.ok(surface[5*4+2]>0,'other selected effect retains coating on neutral pixel');
  assert.equal(neon[5],0);
  blendEffectMask(surface,accent,6,new Uint8ClampedArray([0,0,0,255,0,0,0,128,0,0,0,0]),3,1,0,0,combinePrintEffects([]),neon);
  assert.equal(neon[0],0);assert.equal(neon[1],Math.round(Math.round(expected*128/255)*127/255));
  assert.equal(accent[1],0); // no phosphorescent glow channel.
});

test('Fluorescence texture is one byte/pixel, allocated only while active and disposed on disable',()=>{
  const piece={width:400,height:500},maps=new EffectMaps(piece,256,false);
  const layer:Layer={id:'a',pieceId:'front',type:'text',text:'Hi',color:'#ff0000',cx:30,cy:40,width:20,height:10,rotation:0,visible:true};
  const painter={mask:()=>{}} as unknown as EffectPainter;
  maps.draw(painter,piece,[{layer,recipe:combinePrintEffects([])}],()=>{});
  assert.equal(maps.fluorescent,undefined);
  maps.draw(painter,piece,[{layer,recipe:combinePrintEffects([defaultScreenEffectVisual('fluorescent')])}],()=>{});
  const texture=maps.fluorescent!;assert.equal(texture.format,THREE.RedFormat);assert.equal(texture.image.data!.length,maps.width*maps.height);
  const material=new THREE.MeshPhysicalMaterial(),controller=new EffectMaterial(material);
  controller.apply(maps,piece);
  const uniforms:Record<string,{value:unknown}>={};
  const shader={uniforms,fragmentShader:'#include <map_pars_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>'};
  material.onBeforeCompile(shader as never,{} as never);
  assert.equal(uniforms.cmlEffectFluorescent.value,texture);assert.equal(uniforms.cmlEffectFluorescentActive.value,true);
  assert.match(shader.fragmentShader,/cmlEffectFluorescentActive && !cmlEffectDark/);
  assert.match(shader.fragmentShader,/fluorIncident/);
  let disposed=0;texture.addEventListener('dispose',()=>disposed++);
  maps.draw(painter,piece,[{layer,recipe:combinePrintEffects([defaultScreenEffectVisual('foil')])}],()=>{});
  controller.apply(maps,piece);
  assert.equal(disposed,1);assert.equal(maps.fluorescent,undefined);assert.equal(uniforms.cmlEffectFluorescent.value,null);
  assert.equal(uniforms.cmlEffectFluorescentActive.value,false);
  controller.deactivate();controller.dispose();maps.dispose();
});
