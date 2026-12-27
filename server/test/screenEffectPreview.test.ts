import test from 'node:test';
import assert from 'node:assert/strict';
import type { Layer } from '../../shared/types';
import { defaultScreenEffectVisual } from '../../shared/screenSettings';
import { blendEffectMask, combinePrintEffects, effectRecipeForLayer, hasPrintEffect, roundReliefHeight } from '../../web/src/screenEffectPreview';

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
