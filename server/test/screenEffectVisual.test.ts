import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultScreenSettings,defaultScreenEffectVisual,getScreenEffectVisual,parseScreenSettings,
  effectCompatibility,SCREEN_EFFECT_VISUAL_KINDS,screenEffectChoice,screenEffectChoices
} from '../../shared/screenSettings';
import {screenTariff} from '../../shared/screenPricing';

test('Screen effects: gold and silver are choices of one foil family, including older catalogs',()=>{
  const defaults=defaultScreenSettings(),foil=defaults.effects.find(e=>e.id==='foil')!;
  assert.equal(defaults.effects.filter(e=>e.id.startsWith('foil')).length,1);
  assert.equal(foil.variants?.length,2);
  const gold=screenEffectChoice(defaults,'foil')!,silver=screenEffectChoice(defaults,'foil-silver')!;
  assert.equal(gold.visual?.kind,'foil');assert.equal(gold.visual?.color,'#d4af37');
  assert.equal(silver.visual?.kind,'foil');assert.equal(silver.visual?.color,'#d0d5df');
  assert.deepEqual([gold.familyId,silver.familyId],['foil','foil']);
  assert.deepEqual([gold.variantName,silver.variantName],['Золото','Серебро']);
  assert.match(effectCompatibility(defaults,'plastisol',['foil','foil-silver'])??'',/несовместим/);
  assert.equal(getScreenEffectVisual({id:'puff'}).relief>.5,true);
  assert.equal(getScreenEffectVisual({id:'custom-8'}).kind,'matte');
  for(const kind of SCREEN_EFFECT_VISUAL_KINDS)assert.equal(defaultScreenEffectVisual(kind).kind,kind);
  defaults.effects=defaults.effects.map(({visual,variants,...e})=>e);
  const oldFoil=defaults.effects.find(e=>e.id==='foil')!;
  oldFoil.autoQuote=true;oldFoil.perPrintRub=19.5;
  const migrated=parseScreenSettings(defaults);assert.ok(migrated.ok);
  const restored=screenEffectChoice(migrated.settings,'foil-silver')!;
  assert.equal(restored.autoQuote,false);assert.equal(restored.perPrintRub,19.5);
  assert.equal(restored.visual?.color,'#d0d5df');
  assert.equal(screenEffectChoice(migrated.settings,'foil')?.autoQuote,true);
  assert.deepEqual(parseScreenSettings(migrated.settings),migrated);
  const migratedFoil=migrated.settings.effects.find(e=>e.id==='foil')!;
  migratedFoil.variants=migratedFoil.variants?.filter(v=>v.id!=='foil-silver');
  const removed=parseScreenSettings(migrated.settings);assert.ok(removed.ok);
  assert.equal(screenEffectChoice(removed.settings,'foil-silver'),undefined);
});

test('Former foil-silver ID migrates without changing enabled status, independent tariff, exact recipe or compatibility',()=>{
  const settings=defaultScreenSettings(),foil=settings.effects.find(e=>e.id==='foil')!;
  delete foil.variants;foil.name='Фольга · золото';foil.enabled=false;foil.autoQuote=false;foil.perPrintRub=12;
  const silver={...foil,id:'foil-silver',name:'Фольга · серебро',enabled:true,autoQuote:true,perPrintRub:41.5,extraForms:1,percent:4,
    technologies:['plastisol' as const],incompatibleWith:['foil','puff'],visual:{kind:'foil' as const,intensity:.67,roughness:.43,relief:.2}};
  settings.effects.push(silver);
  const input={widthMm:100,heightMm:150,quantity:100,forms:2,technology:'plastisol' as const,effects:['foil-silver']};
  const baseline=screenTariff(settings,input);assert.equal(baseline.ok,true);
  const migrated=parseScreenSettings(settings);assert.ok(migrated.ok);
  const after=screenEffectChoice(migrated.settings,'foil-silver')!;
  assert.deepEqual(after.visual,silver.visual);
  assert.equal(after.enabled,true);assert.equal(screenEffectChoice(migrated.settings,'foil')?.enabled,false);
  assert.equal(after.autoQuote,true);assert.equal(after.perPrintRub,silver.perPrintRub);assert.equal(after.extraForms,silver.extraForms);
  assert.equal(after.percent,silver.percent);assert.deepEqual(after.technologies,silver.technologies);
  assert.match(effectCompatibility(migrated.settings,'plastisol',['foil-silver','puff'])??'',/несовместим/);
  assert.deepEqual(screenTariff(migrated.settings,input),baseline);
  assert.deepEqual(parseScreenSettings(migrated.settings),migrated);
  const group=migrated.settings.effects.find(e=>e.id==='foil')!;group.enabled=false;
  assert.equal(screenEffectChoice(migrated.settings,'foil-silver')?.enabled,false);
});

test('Additional foil colors inherit common price and cannot coexist on one print; nested schema stays strict',()=>{
  const settings=defaultScreenSettings(),foil=settings.effects.find(e=>e.id==='foil')!;
  foil.variants!.push({id:'foil-blue',name:'Синяя',visual:{color:'#0000FF'}});
  foil.autoQuote=true;foil.perPrintRub=24;
  const migrated=parseScreenSettings(settings);assert.ok(migrated.ok);
  const blue=screenEffectChoice(migrated.settings,'foil-blue')!;
  assert.equal(blue.visual?.color,'#0000ff');assert.equal(blue.autoQuote,true);assert.equal(blue.perPrintRub,24);
  assert.equal(screenEffectChoices(migrated.settings).filter(e=>e.familyId==='foil').length,3);
  assert.match(effectCompatibility(migrated.settings,'plastisol',['foil-blue','foil-silver'])??'',/несовместим/);
  const invalids=[
    {variants:[]},{variants:[{id:'foo',name:'Не основной'}]},
    {variants:[{id:'foil',name:'Золото'},{id:'puff',name:'Пересечение'}]},
    {variants:[{id:'foil',name:'Золото'},{id:'foil-blue',name:'ЗОЛОТО'}]},
    {variants:[{id:'foil',name:'Золото',visual:{color:'red'}}]},
    {variants:[{id:'foil',name:'Золото',visual:{roughness:-1}}]},
    {variants:[{id:'foil',name:'Золото',technologies:null}]},
    {variants:[{id:'foil',name:'Золото',incompatibleWith:['ghost']}]},
    {technologies:null},{incompatibleWith:null}
  ];
  for(const invalid of invalids)assert.equal(parseScreenSettings({...settings,effects:settings.effects.map(e=>e===foil?{...e,...invalid}:e)}).ok,false,JSON.stringify(invalid));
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
