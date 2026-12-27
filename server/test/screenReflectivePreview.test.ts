import test from 'node:test';
import assert from 'node:assert/strict';
import { blendEffectMask, combinePrintEffects, reflectiveReturnWeight } from '../../web/src/screenEffectPreview';
import { defaultScreenEffectVisual } from '../../shared/screenSettings';

test('retroreflective return is white-light coverage: white strongest, gray moderate, chromatic/near-black weaker',()=>{
  const white=reflectiveReturnWeight([1,1,1]),gray=reflectiveReturnWeight([.216,.216,.216]);
  assert.ok(Math.abs(white-1)<1e-10);assert.ok(gray>.22&&gray<.4);assert.equal(reflectiveReturnWeight([0,0,0]),0);
  assert.ok(reflectiveReturnWeight([1,0,0])<gray);assert.ok(reflectiveReturnWeight([0,0,1])<reflectiveReturnWeight([1,0,0]));
  assert.ok(reflectiveReturnWeight([.005,.005,.005])<.01);
});
test('reflective mask uses original source RGB and alpha, not any selected preview tint or fluorescent transform',()=>{
  const reflective=defaultScreenEffectVisual('reflective');
  const pure=combinePrintEffects([reflective]);
  const src=new Uint8ClampedArray([255,255,255,255,128,128,128,255,0,0,0,255,255,0,0,255,255,255,255,128,255,255,255,0]);
  const surface=new Uint8Array(src.length),accent=new Uint8Array(src.length);
  blendEffectMask(surface,accent,6,src,6,1,0,0,pure);
  const ret=(i:number)=>accent[i*4+3];
  assert.equal(ret(0),pure.accent[3]);assert.ok(ret(1)>ret(3)&&ret(3)>ret(2));assert.equal(ret(2),0);
  assert.ok(Math.abs(ret(4)-ret(0)/2)<=1);assert.equal(ret(5),0);
  assert.equal(surface[2*4+2],0,'black reflective-only art remains uncoated in the preview');
  const combined=combinePrintEffects([{...reflective,color:'#fffFFF'},defaultScreenEffectVisual('fluorescent')]);
  const comboSurface=new Uint8Array(src.length),comboAccent=new Uint8Array(src.length),fluorescent=new Uint8Array(6);
  blendEffectMask(comboSurface,comboAccent,6,src,6,1,0,0,combined,fluorescent);
  for(let i=0;i<6;i++)assert.equal(comboAccent[i*4+3],ret(i),'reflective return ignores display tint/neon');
  assert.ok(fluorescent[3]>0,'separate fluorescent coating is preserved');assert.ok(comboSurface[3*4+2]>surface[3*4+2],'other effect strength still present');
  blendEffectMask(comboSurface,comboAccent,6,new Uint8ClampedArray([255,255,255,255]),1,1,0,0,combinePrintEffects([]),fluorescent);
  assert.equal(comboAccent[3],0,'ordinary opaque print covers underlying reflective print');
});
