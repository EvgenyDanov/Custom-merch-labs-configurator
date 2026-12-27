import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Layer } from '../../shared/types';
import type { ScreenInk } from '../../shared/screenAnalysis';
import { defaultScreenSettings,screenEffectChoices } from '../../shared/screenSettings';
import { applyPreviewRaster, blendEffectMask, effectRecipeForLayer, hasPrintEffect } from '../../web/src/screenEffectPreview';
const catalog=screenEffectChoices(defaultScreenSettings());
const layer:Layer={id:'a',pieceId:'front',type:'text',text:'Hi',color:'#ffffff',cx:30,cy:40,width:20,height:10,rotation:0,visible:true};
const palette=['#ff0000','#00ff00','#0000ff','#ffff00','#ffffff','#808080','#000000'].map(sourceHex=>({role:'ink',sourceHex,hex:'#9fafb0',name:'Same Pantone',coverage:10,deltaE:null,matchPercent:null}) as ScreenInk);
const scoped:Layer={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[
  {effectId:'puff',mode:'modify',colors:['#ff0000']},
  {effectId:'foil',mode:'replace',colors:['#ffff00']},
  {effectId:'foil-silver',mode:'replace',colors:['#00ff00']},
  {effectId:'glow',mode:'overlay',colors:['#ffffff']},
  {effectId:'fluorescent',mode:'replace',colors:['#0000ff']},
  {effectId:'reflective',mode:'overlay',colors:['#808080']},
]}};
const legacy={technique:'ДТФ'};
const original=new Uint8ClampedArray([255,0,0,255,255,255,0,255,0,255,0,255,255,255,255,255,0,0,255,128,128,128,128,255,0,0,0,255,255,0,0,0]);

test('scoped material channels follow individual source hues, not shared Pantone swatch; unselected pixels erase earlier effects',()=>{
  const recipe=effectRecipeForLayer(scoped,legacy,catalog,palette);
  assert.ok(recipe.regions&&hasPrintEffect(recipe));
  const surface=new Uint8Array(original.length).fill(200),accent=new Uint8Array(original.length).fill(200),fluor=new Uint8Array(original.length/4).fill(200);
  blendEffectMask(surface,accent,8,original,8,1,0,0,recipe,fluor);
  assert.ok(surface[3]>100&&surface[1]===0,'red puff only');
  assert.ok(surface[5]>200&&surface[7]===0,'yellow gold only');
  assert.ok(surface[9]>200&&surface[11]===0,'green silver only');
  assert.ok(accent[13]>100&&surface[15]===0,'white glow only');
  assert.ok(fluor[4]>100&&surface[19]===100,'blue fluorescence retains partial alpha');
  assert.ok(accent[23]>20&&accent[23]<200,'gray retroreflection stays source-tone weighted');
  assert.deepEqual([...surface.slice(24,28)],[0,0,0,0]);
  assert.deepEqual([...accent.slice(24,28)],[0,0,0,0]);
  assert.equal(fluor[6],0);
  assert.deepEqual([...surface.slice(28,32)],[200,200,200,200],'transparent pixel preserves lower layer');
  assert.equal(fluor[7],200);
});
test('scoped RGB tint and neon do not change alpha, only the matching region; the highlight is isolated',()=>{
  const rgba=original.slice(),recipe=effectRecipeForLayer(scoped,legacy,catalog,palette);
  applyPreviewRaster(rgba,recipe);
  assert.deepEqual([...rgba.slice(0,4)],[255,0,0,255],'puff preserves red');
  assert.ok(rgba[4]>rgba[5]&&rgba[5]>rgba[6],'gold foil');
  assert.ok(Math.abs(rgba[8]-rgba[9])<45&&rgba[10]>170,'silver foil');
  assert.deepEqual([...rgba.slice(12,16)],[255,255,255,255],'clear glow over white');
  assert.notDeepEqual([...rgba.slice(16,19)],[0,0,255],'neon blue changes');
  assert.deepEqual([...rgba.slice(20)],[...original.slice(20)],'clear reflection, black and transparent source unchanged');
  for(let i=3;i<rgba.length;i+=4)assert.equal(rgba[i],original[i]);
  const highlighted=original.slice();applyPreviewRaster(highlighted,undefined,{color:'#ffff00',inks:palette});
  assert.deepEqual([...highlighted.slice(0,4)],[...original.slice(0,4)]);
  assert.notDeepEqual([...highlighted.slice(4,7)],[...original.slice(4,7)]);
  assert.deepEqual([...highlighted.slice(8)],[...original.slice(8)]);
  assert.equal(highlighted[7],255);
});
test('scoped choices fail closed before a palette arrives or on removed colors; whole-print scope needs no palette',()=>{
  assert.equal(hasPrintEffect(effectRecipeForLayer(scoped,legacy,catalog)),false);
  const incomplete=effectRecipeForLayer(scoped,legacy,catalog,palette.slice(-1));
  assert.equal(hasPrintEffect(incomplete),false);
  const all={...layer,application:{technique:'screen' as const,technology:'plastisol' as const,colorEffects:[{effectId:'puff',mode:'modify' as const}]}};
  assert.ok(hasPrintEffect(effectRecipeForLayer(all,legacy,catalog)));
  const dtf={...scoped,application:{technique:'dtf' as const}};
  assert.equal(hasPrintEffect(effectRecipeForLayer(dtf,legacy,catalog,palette)),false);
});

test('scoped tonal densities attenuate only effect contribution, not source occlusion or uncounted white',()=>{
  const red=palette.filter(ink=>ink.sourceHex==='#ff0000');
  const l:Layer={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[{effectId:'puff',mode:'modify',colors:['#ff0000']} ]}};
  const source=new Uint8ClampedArray([255,0,0,255,255,128,128,255,255,255,255,255,255,128,128,128]);
  const r=effectRecipeForLayer(l,legacy,catalog,red),s=new Uint8Array(16).fill(200),a=s.slice();
  blendEffectMask(s,a,4,source,4,1,0,0,r);
  assert.ok(s[3]>160&&s[7]>70&&s[7]<s[3]);assert.equal(s[11],0,'opaque white still clears previous effect');
  assert.ok(s[15]>s[7]&&s[15]<200,'halftone coverage does not change original translucent occlusion');
  const h=source.slice();applyPreviewRaster(h,undefined,{color:'#ff0000',inks:red});
  assert.deepEqual([...h.slice(8,12)],[255,255,255,255]);assert.equal(h[15],128);
  assert.ok(h[0]<h[4],'selection fades as ink density decreases');
});

test('distinct stale selectors cannot collapse onto one detected color even across different effects',()=>{
  const red=palette.filter(ink=>ink.sourceHex==='#ff0000');
  const stale:Layer={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[
    {effectId:'puff',mode:'modify',colors:['#fe0000']},{effectId:'foil',mode:'replace',colors:['#ff0100']},
  ]}};
  assert.equal(hasPrintEffect(effectRecipeForLayer(stale,legacy,catalog,red)),false);
  assert.ok(stale.application?.technique==='screen');
  stale.application.colorEffects!.push({effectId:'gel',mode:'overlay'});
  const fallback=effectRecipeForLayer(stale,legacy,catalog,red);
  assert.ok(fallback.regions?.recipes['#ff0000']);assert.equal(fallback.surface[3],0);assert.ok(fallback.accent[0]>0);assert.equal(fallback.surface[1],0);
});

test('new scoped fluorescent assignment follows only eligible chromatic ink classes',()=>{
  const all:Layer={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[{effectId:'fluorescent',mode:'replace'}]}};
  const r=effectRecipeForLayer(all,legacy,catalog,palette);
  assert.ok(r.regions?.recipes['#ff0000']);assert.equal(r.regions?.recipes['#ffffff'],undefined);assert.equal(r.regions?.recipes['#808080'],undefined);
  assert.equal(r.regions?.recipes['#000000'],undefined);
  const explicit:Layer={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[{effectId:'fluorescent',mode:'replace',colors:['#ff0000','#ffffff']}]}};
  assert.equal(hasPrintEffect(effectRecipeForLayer(explicit,legacy,catalog,palette)),false);
});

test('whole scoped effect with an available palette follows recognized ink density; legacy whole remains raw alpha',()=>{
  const red=palette.filter(ink=>ink.sourceHex==='#ff0000');
  const all:Layer={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[{effectId:'puff',mode:'modify'}]}};
  const source=new Uint8ClampedArray([255,0,0,255,255,128,128,255,255,255,255,255]);
  const s=new Uint8Array(12),a=s.slice();
  blendEffectMask(s,a,3,source,3,1,0,0,effectRecipeForLayer(all,legacy,catalog,red));assert.ok(s[3]>160&&s[7]>50&&s[7]<s[3]);assert.equal(s[11],0);
  blendEffectMask(s,a,3,source,3,1,0,0,effectRecipeForLayer({...all,application:{technique:'screen',technology:'plastisol',effects:['puff']}},legacy,catalog,red));
  assert.equal(s[3],s[7]);assert.equal(s[11],s[3]);
  const foil:Layer={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[{effectId:'foil',mode:'replace'}]}};
  const pixels=source.slice();applyPreviewRaster(pixels,effectRecipeForLayer(foil,legacy,catalog,red));
  assert.deepEqual([...pixels.slice(0,4)],[212,175,55,255]);assert.deepEqual([...pixels.slice(8,12)],[255,255,255,255]);
});
