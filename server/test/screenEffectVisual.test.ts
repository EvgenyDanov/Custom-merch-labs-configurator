import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultScreenSettings,defaultScreenEffectVisual,getScreenEffectVisual,parseScreenSettings,
  effectCompatibility,SCREEN_EFFECT_VISUAL_KINDS
} from '../../shared/screenSettings';
import {screenTariff} from '../../shared/screenPricing';

test('Screen effects: defaults and pre-visual catalogs provide independent gold and silver previews',()=>{
  const defaults=defaultScreenSettings();
  const gold=defaults.effects.find(e=>e.id==='foil')!,silver=defaults.effects.find(e=>e.id==='foil-silver')!;
  assert.equal(gold.visual?.kind,'foil');assert.equal(gold.visual?.color,'#d4af37');
  assert.equal(silver.visual?.kind,'foil');assert.equal(silver.visual?.color,'#d0d5df');
  assert.match(effectCompatibility(defaults,'plastisol',['foil','foil-silver'])??'',/несовместим/);
  assert.equal(getScreenEffectVisual({id:'puff'}).relief>.5,true);
  assert.equal(getScreenEffectVisual({id:'custom-8'}).kind,'matte');
  for(const kind of SCREEN_EFFECT_VISUAL_KINDS)assert.equal(defaultScreenEffectVisual(kind).kind,kind);
  defaults.effects=defaults.effects.filter(e=>e.id!=='foil-silver').map(({visual,...e})=>e);
  const oldFoil=defaults.effects.find(e=>e.id==='foil')!;
  oldFoil.autoQuote=true;oldFoil.perPrintRub=19.5;
  const migrated=parseScreenSettings(defaults);assert.ok(migrated.ok);
  const restored=migrated.settings.effects.find(e=>e.id==='foil-silver')!;
  assert.equal(restored.autoQuote,false);assert.equal(restored.perPrintRub,19.5);
  assert.equal(restored.visual?.color,'#d0d5df');
  assert.equal(migrated.settings.effects.find(e=>e.id==='foil')?.autoQuote,true);
  assert.deepEqual(parseScreenSettings(migrated.settings),migrated);
  migrated.settings.effects=migrated.settings.effects.filter(e=>e.id!=='foil-silver');
  const removed=parseScreenSettings(migrated.settings);assert.ok(removed.ok);
  assert.equal(removed.settings.effects.some(e=>e.id==='foil-silver'),false);
});

test('Screen effects: reject illegal or unbounded visual descriptors',()=>{
  const defaults=defaultScreenSettings(),visual=defaults.effects[0].visual!;
  for(const patch of [{kind:'flock'},{color:'red'},{intensity:-1},{roughness:1.01},{relief:NaN},{relief:Infinity},{script:'abc'},{kind:null},{relief:undefined}]){
    const settings={...defaults,effects:[{...defaults.effects[0],visual:{...visual,...patch}},...defaults.effects.slice(1)]};
    assert.equal(parseScreenSettings(settings).ok,false,JSON.stringify(patch));
  }
  for(const invalid of [null,[],'puff',{}])
    assert.equal(parseScreenSettings({...defaults,effects:[{...defaults.effects[0],visual:invalid},...defaults.effects.slice(1)]}).ok,false);
});

test('Screen effects: adjusting visualization leaves physical setup, tariff, and book untouched',()=>{
  const settings=defaultScreenSettings();
  settings.effects[0].autoQuote=true;
  const input={widthMm:100,heightMm:150,quantity:100,forms:2,technology:'plastisol' as const,effects:['puff']};
  const baseline=screenTariff(settings,input);assert.equal(baseline.ok,true);
  settings.effects[0].visual={kind:'foil',color:'#AB12C3',intensity:0,roughness:.2,relief:1};
  const parsed=parseScreenSettings(settings);assert.ok(parsed.ok);
  assert.equal(parsed.settings.effects[0].visual?.color,'#ab12c3');
  assert.deepEqual(screenTariff(parsed.settings,input),baseline);
});
