import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultScreenSettings, effectCompatibility, parseScreenSettings, scopedEffectChoiceCompatibility,
  scopedEffectCompatibility, screenEffectChoice, screenEffectChoices, screenEffectModes,
  screenEffectMergeReplacement, FOIL_COLOR_CONFLICT, isFoilEffect, SCREEN_NAME, type ScreenEffectSetting, type ScreenEffectChoice
} from '../../shared/screenSettings';
import {layerApplication,printApplicationConflict} from '../../shared/printApplications';
import type {ScreenColorEffect, ScreenEffectMode} from '../../shared/screenColorEffects';
import type {Layer} from '../../shared/types';

const scoped=(effectId:string,mode:ScreenEffectMode,colors?:string[]):ScreenColorEffect=>({effectId,mode,...(colors!==undefined?{colors}:{})});

test('Scoped effect defaults reflect production operation without changing old saved tariffs',()=>{
  const cfg=defaultScreenSettings();
  const expected:Record<string,ScreenEffectMode[]>={puff:['modify'],foil:['replace'],'foil-silver':['replace'],fluorescent:['replace'],metallic:['replace'],glitter:['overlay','replace'],glow:['overlay'],reflective:['replace','overlay'],gel:['overlay'],'high-density':['modify','overlay']};
  for(const [id,modes] of Object.entries(expected)){
    const effect=screenEffectChoice(cfg,id)!;
    assert.deepEqual(screenEffectModes(effect),modes,id);
    assert.equal(screenEffectMergeReplacement(effect),['foil','foil-silver','reflective'].includes(id),id);
    assert.equal(effect.applicationModes,undefined,'legacy storage is preserved');
  }
  assert.deepEqual(screenEffectModes({id:'custom-123'}),['overlay']);
  assert.deepEqual(parseScreenSettings(cfg),{ok:true,settings:cfg});
});

test('Scoped modes and fixed replacement grouping are admin-configurable and inherited by variants',()=>{
  const cfg=defaultScreenSettings(),foil=cfg.effects.find(e=>e.id==='foil')!;
  foil.applicationModes=['overlay','replace'];foil.mergeReplacementColors=false;
  foil.variants!.push({id:'foil-copper',name:'Медь',visual:{color:'#bb6622'}});
  foil.variants!.find(v=>v.id==='foil-silver')!.applicationModes=['replace'];
  foil.variants!.find(v=>v.id==='foil-silver')!.mergeReplacementColors=true;
  const parsed=parseScreenSettings(cfg);
  assert.ok(parsed.ok,JSON.stringify(parsed));
  for(const id of ['foil','foil-copper']){
    const e:ScreenEffectChoice=screenEffectChoice(parsed.settings,id)!;
    assert.deepEqual(screenEffectModes(e),['overlay','replace']);
    assert.equal(screenEffectMergeReplacement(e),false);
  }
  const silver=screenEffectChoice(parsed.settings,'foil-silver')!;
  assert.deepEqual(screenEffectModes(silver),['replace']);
  assert.equal(screenEffectMergeReplacement(silver),true);
  assert.deepEqual(parseScreenSettings(parsed.settings),parsed);
});

test('Variant default applies parent recipe even when variant ID is completely custom',()=>{
  const cfg=defaultScreenSettings(),f=cfg.effects.find(e=>e.id==='foil')!;
  f.variants!.push({id:'copper',name:'Медь'});
  const c=screenEffectChoice(cfg,'copper')!;
  assert.deepEqual(screenEffectModes(c),['replace']);
  assert.equal(screenEffectMergeReplacement(c),true);
});

test('Malformed scoped mode settings and variant grouping flags fail validation',()=>{
  for(const invalid of [[],['replace','replace'],['unknown'],null,42,'replace']){
    const cfg=defaultScreenSettings();
    (cfg.effects[0] as unknown as Record<string,unknown>).applicationModes=invalid;
    assert.equal(parseScreenSettings(cfg).ok,false);
  }
  for(const invalid of [null,1,'true',{}]){
    const cfg=defaultScreenSettings();
    (cfg.effects.find(e=>e.id==='foil')!.variants![1] as unknown as Record<string,unknown>).mergeReplacementColors=invalid;
    assert.equal(parseScreenSettings(cfg).ok,false);
  }
  const cfg=defaultScreenSettings();
  (cfg.effects.find(e=>e.id==='foil')!.variants![1] as unknown as Record<string,unknown>).applicationModes=[];
  assert.equal(parseScreenSettings(cfg).ok,false);
});

test('Former independent foil entries keep their scoped override after consolidation',()=>{
  const cfg=defaultScreenSettings();
  cfg.effects=screenEffectChoices(cfg).map(({familyId:_,familyName:__,variantName:___,...effect})=>effect as ScreenEffectSetting);
  const gold=cfg.effects.find(e=>e.id==='foil')!;
  gold.applicationModes=['overlay'];gold.mergeReplacementColors=false;
  const originalSilver=cfg.effects.find(e=>e.id==='foil-silver')!;
  assert.deepEqual(screenEffectModes(originalSilver),['replace']);
  const parsed=parseScreenSettings(cfg);assert.ok(parsed.ok,JSON.stringify(parsed));
  const silver=screenEffectChoice(parsed.settings,'foil-silver')!;
  assert.deepEqual(screenEffectModes(silver),['replace']);
  assert.equal(screenEffectMergeReplacement(silver),true);
  assert.deepEqual(parseScreenSettings(parsed.settings),parsed);
});

test('Scope compatibility rejects distinct foil variants even on disjoint colors; ordinary conflicts may be area-level',()=>{
  const cfg=defaultScreenSettings(),red='#ff0000',blue='#0000ff';
  assert.ok(effectCompatibility(cfg,'plastisol',['foil','foil-silver']),'legacy remains whole-print');
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('foil','replace',[red]),scoped('foil-silver','replace',[blue])]),FOIL_COLOR_CONFLICT);
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('foil','replace',[red]),scoped('foil','replace',[blue])]),undefined);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('foil','replace',[red]),scoped('foil-silver','replace',['#FF0000'])])!,/несовместимы/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',['foil'],[scoped('foil-silver','replace',[blue])])!,/несовместимы/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('foil','replace'),scoped('foil-silver','replace',[blue])])!,/несовместимы/);
  const puff=cfg.effects.find(e=>e.id==='puff')!;
  puff.incompatibleWith=['gel'];
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('puff','modify',[red]),scoped('gel','overlay',[blue])]),undefined);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('gel','overlay',[red]),scoped('puff','modify',[red])])!,/несовместимы/);
  const choices=screenEffectChoices(cfg);
  assert.deepEqual(scopedEffectChoiceCompatibility(choices,'plastisol',[],[scoped('gel','overlay',[red]),scoped('puff','modify',[red])]),
    scopedEffectCompatibility(cfg,'plastisol',[],[scoped('gel','overlay',[red]),scoped('puff','modify',[red])]));
});

test('Scope compatibility rejects wrong modes, unavailable materials, empty areas and ambiguous replacement recipes',()=>{
  const cfg=defaultScreenSettings(),red=['#ff0000'];
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('puff','overlay',red)])!,/Способ нанесения/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('puff','modify',[])])!,/исходный цвет/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('puff','modify',['fake'])])!,/исходный цвет/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('not-found','modify',red)])!,/недоступен/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('fluorescent','replace',red),scoped('metallic','replace',red)])!,/одну краску/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('metallic','replace',red),scoped('puff','modify',red)])!,/одну краску/);
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('metallic','replace',red),scoped('gel','overlay',red)]),undefined);
  cfg.effects.find(e=>e.id==='puff')!.technologies=['water'];
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('puff','modify',red)])!,/типом краски/);
  cfg.effects.find(e=>e.id==='glow')!.enabled=false;
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('glow','overlay',red)])!,/недоступен/);
});

test('Per-layer resolved application round-trips canonical color effects without rewriting old application shape',()=>{
  const layer:Layer={id:'a',pieceId:'front',type:'text',text:'red',cx:20,cy:20,width:15,height:10,rotation:0,visible:true};
  const legacy={technique:SCREEN_NAME,screenPrinting:{pieces:{front:{technology:'plastisol' as const,effects:['puff']}}}};
  assert.deepEqual(layerApplication(legacy,layer),{technique:'screen',technology:'plastisol',effects:['puff']});
  layer.application={technique:'screen',technology:'plastisol',effects:['glow','glow']};
  assert.deepEqual(layerApplication(legacy,layer),{technique:'screen',technology:'plastisol',effects:['glow']});
  layer.application={technique:'screen',technology:'plastisol',colorEffects:[scoped('foil-silver','replace',['#0000FF']),scoped('puff','modify',['#FF0000','#ff0000'])]};
  assert.deepEqual(layerApplication(legacy,layer),{technique:'screen',technology:'plastisol',effects:[],colorEffects:[
    scoped('foil-silver','replace',['#0000ff']),scoped('puff','modify',['#ff0000'])]});
});

test('Explicit production incompatibilities can be print-wide and are symmetric across disjoint masks',()=>{
  const cfg=defaultScreenSettings(),puff=cfg.effects.find(e=>e.id==='puff')!,gel=cfg.effects.find(e=>e.id==='gel')!;
  const red=scoped('puff','modify',['#ff0000']),blue=scoped('gel','overlay',['#0000ff']);
  puff.incompatibleWith=['gel'];
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[red,blue]),undefined);
  gel.incompatibilityScope='print';
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[red,blue])!,/одном принте/);
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[blue,red])!,/одном принте/);
  puff.incompatibilityScope='print';gel.incompatibilityScope='area';
  assert.match(scopedEffectCompatibility(cfg,'plastisol',[],[red,blue])!,/одном принте/);
  const foil=cfg.effects.find(e=>e.id==='foil')!;
  foil.incompatibilityScope='print';
  // Foil has its own garment-wide policy. Other variant families remain local.
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('foil','replace',['#ff0000']),scoped('foil-silver','replace',['#0000ff'])]),FOIL_COLOR_CONFLICT);
  const metallic=cfg.effects.find(e=>e.id==='metallic')!;metallic.incompatibilityScope='print';
  metallic.variants=[{id:'metallic',name:'Основной'},{id:'metallic-copper',name:'Медь'}];
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('metallic','replace',['#ff0000']),scoped('metallic-copper','replace',['#0000ff'])]),undefined);
  assert.ok(effectCompatibility(cfg,'plastisol',['puff','gel']));
});

test('Print-wide incompatibility settings validate strictly, inherit and override on variants',()=>{
  const cfg=defaultScreenSettings(),foil=cfg.effects.find(e=>e.id==='foil')!;
  foil.incompatibilityScope='print';foil.incompatibleWith=['puff'];
  foil.variants![1].incompatibilityScope='area';
  const parsed=parseScreenSettings(cfg);assert.ok(parsed.ok,JSON.stringify(parsed));
  const gold=screenEffectChoice(parsed.settings,'foil')!,silver=screenEffectChoice(parsed.settings,'foil-silver')!;
  assert.equal(gold.incompatibilityScope,'print');assert.equal(silver.incompatibilityScope,'area');
  const puff=scoped('puff','modify',['#0000ff']);
  assert.ok(scopedEffectCompatibility(parsed.settings,'plastisol',[],[scoped('foil','replace',['#ff0000']),puff]));
  assert.equal(scopedEffectCompatibility(parsed.settings,'plastisol',[],[scoped('foil-silver','replace',['#ff0000']),puff]),undefined);
  assert.deepEqual(parseScreenSettings(parsed.settings),parsed);
  for(const scope of ['global',null,1,false]){
    const malformed=structuredClone(cfg);(malformed.effects[0] as unknown as Record<string,unknown>).incompatibilityScope=scope;
    assert.equal(parseScreenSettings(malformed).ok,false);
    const variantMalformed=structuredClone(cfg);(variantMalformed.effects.find(e=>e.id==='foil')!.variants![1] as unknown as Record<string,unknown>).incompatibilityScope=scope;
    assert.equal(parseScreenSettings(variantMalformed).ok,false);
  }
  // Old independent silver choice keeps the narrower default if the gold
  // parent had already been configured with a print-wide production conflict.
  const legacy=defaultScreenSettings();legacy.effects=screenEffectChoices(legacy).map(({familyId:_,familyName:__,variantName:___,...effect})=>effect as ScreenEffectSetting);
  legacy.effects.find(e=>e.id==='foil')!.incompatibilityScope='print';
  const migrated=parseScreenSettings(legacy);assert.ok(migrated.ok);
  assert.equal(screenEffectChoice(migrated.settings,'foil-silver')!.incompatibilityScope,'area');
});

test('One foil color per garment includes known, legacy, scoped and custom family variants; hidden prints are excluded',()=>{
  const cfg=defaultScreenSettings(),foil=cfg.effects.find(e=>e.id==='foil')!;
  foil.variants!.push({id:'copper-new',name:'Медь'});
  const catalog=screenEffectChoices(cfg),red='#ff0000',blue='#0000ff';
  assert.equal(isFoilEffect('foil'),true);
  assert.equal(isFoilEffect('foil-silver'),true);
  assert.equal(isFoilEffect('copper-new'),false);
  assert.equal(isFoilEffect('copper-new',catalog),true);
  assert.equal(isFoilEffect('puff',catalog),false);
  const a:Layer={id:'a',pieceId:'front',type:'text',text:'red',cx:20,cy:20,width:15,height:10,rotation:0,visible:true};
  const b:Layer={...a,id:'b',pieceId:'back',application:{technique:'screen',technology:'plastisol',colorEffects:[scoped('foil-silver','replace',[blue])]}};
  const project={color:'#ffffff',technique:SCREEN_NAME,screenPrinting:{pieces:{front:{technology:'plastisol' as const,effects:['foil']}}},layers:[a,b]};
  assert.equal(printApplicationConflict(project,catalog),FOIL_COLOR_CONFLICT);
  b.visible=false;assert.equal(printApplicationConflict(project,catalog),undefined);
  b.visible=true;b.application={technique:'screen',technology:'plastisol',colorEffects:[scoped('foil','replace',[blue])]};
  assert.equal(printApplicationConflict(project,catalog),undefined);
  b.application={technique:'screen',technology:'plastisol',colorEffects:[scoped('copper-new','replace',[blue])]};
  assert.equal(printApplicationConflict(project,catalog),FOIL_COLOR_CONFLICT);
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[scoped('foil','replace',[red]),scoped('copper-new','replace',[blue])]),FOIL_COLOR_CONFLICT);
  b.application={technique:'dtf'};
  assert.equal(printApplicationConflict(project,catalog),undefined);
});

test('A single foil color can coexist with ordinary inks, other configured compatible effects and DTF on the same garment',()=>{
  const cfg=defaultScreenSettings(),catalog=screenEffectChoices(cfg),red='#ff0000',blue='#0000ff';
  const gold=scoped('foil','replace',[red]),puff=scoped('puff','modify',[blue]);
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[gold,puff]),undefined);
  assert.equal(scopedEffectCompatibility(cfg,'plastisol',[],[gold,scoped('foil-silver','replace',[blue])]),FOIL_COLOR_CONFLICT);
  const a:Layer={id:'a',pieceId:'front',type:'text',text:'red',cx:20,cy:20,width:15,height:10,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol',colorEffects:[gold,puff]}};
  const b:Layer={...a,id:'b',pieceId:'back',application:{technique:'dtf'}};
  const project={color:'#ffffff',technique:SCREEN_NAME,layers:[a,b]};
  assert.equal(printApplicationConflict(project,catalog),undefined);
  b.application={technique:'screen',technology:'plastisol'};
  assert.equal(printApplicationConflict(project,catalog),undefined);
});
