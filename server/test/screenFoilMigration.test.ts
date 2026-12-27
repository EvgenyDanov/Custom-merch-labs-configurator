import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaultScreenSettings, effectCompatibility, parseScreenSettings, screenEffectChoice, screenEffectChoices} from '../../shared/screenSettings';
import {screenTariff} from '../../shared/screenPricing';

// Exercise combinations independently of the default catalog. Past installations
// could have different tariffs, activation, inks, and colors for both foils.
test('Foil consolidation preserves each old variant across independent settings combinations',()=>{
  const base=defaultScreenSettings();
  base.technologies=base.technologies.map(tech=>({...tech,autoQuote:true}));
  const flat=screenEffectChoices(base).map(({familyId:_,familyName:__,variantName:___,...effect})=>effect);
  for(let mask=0;mask<128;mask++){
    const cfg=structuredClone({...base,effects:flat});
    const gold=cfg.effects.find(e=>e.id==='foil')!,silver=cfg.effects.find(e=>e.id==='foil-silver')!;
    gold.enabled=!!(mask&1);silver.enabled=!!(mask&2);
    gold.autoQuote=!!(mask&4);silver.autoQuote=!!(mask&8);
    gold.perPrintRub=(mask&16)?12.34:0;silver.perPrintRub=(mask&32)?56.78:0;
    gold.technologies=(mask&64)?['plastisol']:['plastisol','water','discharge'];silver.technologies=['water'];
    gold.incompatibleWith=['puff'];silver.incompatibleWith=['foil','glitter'];silver.visual!.color='#aabbcc';
    const parsed=parseScreenSettings(cfg);assert.ok(parsed.ok,JSON.stringify(parsed));
    assert.deepEqual(parseScreenSettings(parsed.settings),parsed);
    assert.equal(parsed.settings.effects.filter(e=>e.id==='foil'||e.id==='foil-silver').length,1);
    for(const source of [gold,silver]){
      const actual:NonNullable<ReturnType<typeof screenEffectChoice>>=screenEffectChoice(parsed.settings,source.id)!;
      for(const field of ['enabled','autoQuote','perPrintRub','technologies','visual'] as const)
        assert.deepEqual(actual[field],source[field],`${source.id} ${mask} ${field}`);
      // A color-specific tariff/form count must not inadvertently become the
      // tariff of both colors. Compare real prices for all allowed chemistries.
      for(const technology of ['plastisol','water','discharge'] as const){
        const input={widthMm:100,heightMm:150,quantity:52,forms:2,technology,effects:[source.id]};
        const old=screenTariff(cfg,input),current=screenTariff(parsed.settings,input);
        assert.equal(current.ok,old.ok);
        if(current.ok&&old.ok)assert.deepEqual(current,old);
      }
    }
    if(gold.enabled&&silver.enabled)assert.ok(effectCompatibility(parsed.settings,'water',['foil','foil-silver']));
  }
});
