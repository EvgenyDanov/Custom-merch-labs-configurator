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

// A broad, generated color lattice is independent of customer artwork.
// Hue, brightness and saturation vary separately across all hue families.
const hsv=(h:number,s:number,v:number):RGB=>{
  const c=s*v,x=c*(1-Math.abs(h/60%2-1)),m=v-c;
  const rgb=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];
  return rgb.map(n=>Math.round(n+m)) as RGB;
};

test('Dark and subdued chromatic artwork receives noticeable fluorescence at existing .70 intensity, across hue families',()=>{
  let strong=0;
  for(let h=0;h<360;h+=30)for(const saturation of [.18,.28,.45,.75,.95])for(const value of [42,56,78,105,143]){
    const source=hsv(h,saturation,value),output=fluorescentRgb(source,.70);
    const chroma=Math.max(...source)-Math.min(...source),gain=Math.max(...output)-Math.max(...source);
    if(chroma>=18){
      assert.ok(gain>=27,`Dark/muted hue ${h} sat=${saturation} V=${value}: ${source} → ${output}`);
      assert.ok(fluorescentWeight(...source,.70)>.45);
      strong++;
    }
    if(chroma>=11&&Math.max(...output)-Math.min(...output)>=12)
      assert.ok(distance(hue(source),hue(output))<3.6,`Hue drift ${source} → ${output}`);
  }
  assert.ok(strong>170,'broad dark source coverage');
  for(const sample of [[18,55,42],[23,75,55],[25,46,83],[40,14,24],[38,14,7],[77,95,80],[105,121,102]] as RGB[]){
    const output=fluorescentRgb(sample,.70);assert.ok(Math.max(...output)>=Math.max(...sample)+55);
  }
  // Subtle but intentional chromatic pastels are not ignored. The response is
  // gradual, not an all-or-nothing promotion of gray compression artifacts.
  for(const sample of [[117,127,116],[179,194,181],[183,174,191],[190,179,174]] as RGB[]){
    const output=fluorescentRgb(sample,.70);
    assert.ok(Math.max(...output)-Math.min(...output)>Math.max(...sample)-Math.min(...sample)+5);
  }
});

test('All gray levels with slight JPEG-like channel noise and near-black detail stay unchanged',()=>{
  for(let gray=0;gray<=255;gray++)for(const r of [-3,0,3])for(const g of [-3,0,3])for(const b of [-3,0,3]){
    const sample=[r,g,b].map(offset=>Math.max(0,Math.min(255,gray+offset))) as RGB;
    assert.equal(fluorescentWeight(...sample,1),0);
    assert.deepEqual(fluorescentRgb(sample,1),sample);
  }
  for(const hue of [0,45,90,135,180,225,270,315])for(const value of [0,8,15,21]){
    const dark=hsv(hue,.95,value);assert.deepEqual(fluorescentRgb(dark,1),dark);
  }
});

test('Comprehensive shade ramps stay monotonic and keep many tones; transparent gradient raster keeps alpha intact',()=>{
  const width=224,height=12,source=new Uint8ClampedArray(width*height*4);
  for(let h=0;h<360;h+=30)for(const s of [.12,.2,.35,.65,.95])for(const strength of [.70,1]){
    let previous=-1;const unique=new Set<number>();
    for(let value=22;value<=245;value++){
      const output=fluorescentRgb(hsv(h,s,value),strength),peak=Math.max(...output);
      assert.ok(peak>=previous,`Non-monotonic tint ramp h=${h} s=${s} strength=${strength} at ${value}`);
      previous=peak;unique.add(peak);
      if(s===.35&&strength===.70){const i=((h/30)*width+value-22)*4;source.set([...hsv(h,s,value),(value*17+h)%256],i);}
    }
    assert.ok(unique.size>75,`Shade detail lost: h=${h} s=${s} strength=${strength} tones=${unique.size}`);
  }
  const transformed=source.slice();enhanceFluorescentRaster(transformed,.70);
  for(let i=0;i<source.length;i+=4){
    assert.equal(transformed[i+3],source[i+3]);
    if(source[i+3]===0)assert.deepEqual(transformed.slice(i,i+4),source.slice(i,i+4));
  }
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
