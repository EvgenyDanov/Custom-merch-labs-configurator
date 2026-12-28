import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultScreenSettings, SCREEN_NAME, type ScreenPrintingSettings } from '../../shared/screenSettings';
import { calcScreenOrder, planScreenGroups, planScopedScreenEffects, type ScreenOrderInput } from '../../shared/screenPricing';
import type { ScreenAnalysis, ScreenInk } from '../../shared/screenAnalysis';
import type { ScreenColorEffect } from '../../shared/screenColorEffects';
import type { Layer, Piece, Product, Project } from '../../shared/types';
import { DEFAULT_PRICING } from '../lib/defaultPricing';

const piece:Piece={id:'front',name:'Перед',side:'front',glbKey:'front',contour:[[0,0],[1000,0],[1000,900],[0,900]],width:1000,height:900};
const product:Product={id:'product',name:'Футболка',status:'published',version:1,patternId:'pattern',pieces:[piece],colors:[{name:'Белый',hex:'#ffffff',dark:false}],sizes:[{name:'M',scale:1}],techniques:[SCREEN_NAME],fabric:'Футболка, хлопок',createdAt:'',updatedAt:'',screenPrinting:{enabled:true,hoodie:false}};
const red='#e50000',yellow='#ffee00',blue='#0043d0',green='#16bd37',black='#000000',purple='#b300be',cyan='#00d7db';
const ink=(sourceHex:string,role:ScreenInk['role']='ink'):ScreenInk=>({role,sourceHex,hex:sourceHex,name:sourceHex,deltaE:0,matchPercent:100,coverage:25});
const base=ink('#ffffff','underbase');
const analysis=(...colors:string[]):ScreenAnalysis=>({status:'ok',inks:[base,...colors.map(c=>ink(c))]});
const settings=():ScreenPrintingSettings=>{const s=defaultScreenSettings();return {...s,enabled:true,book:[{name:'Белая',hex:'#ffffff'}],effects:s.effects.map(e=>({...e,autoQuote:true,tariffExtraColors:0,extraForms:0}))};};
const effect=(effectId:string,mode:ScreenColorEffect['mode'],...colors:string[]):ScreenColorEffect=>({effectId,mode,...(colors.length?{colors}:{})});
const layer=(id='a',cx=150,cy=250,choices:ScreenColorEffect[]=[],legacy:string[]=[]):Layer=>({id,pieceId:'front',type:'text',text:'Test',color:'#ffffff',cx,cy,width:200,height:300,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol',effects:legacy,...(choices.length?{colorEffects:choices}:{})}});
const project=(layers:Layer[],quantity=50):Project=>({id:'project',productId:'product',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity,layers,createdAt:'',updatedAt:''});
function input(choices:ScreenColorEffect[],colors=analysis(red,yellow,blue),quantity=50,s=settings(),id='line',key='same',legacy:string[]=[]):ScreenOrderInput {
 const p=project([layer('a',150,250,choices,legacy)],quantity),planning=planScreenGroups(product,p,s);
 planning.groups.forEach(g=>{g.analysis=colors;g.designKey=key;g.hasVisibleArtwork=true;});
 return {id,product,project:p,planning};
}
const quote=(input:ScreenOrderInput,s=settings())=>calcScreenOrder([input],DEFAULT_PRICING,s).get(input.id)!;

test('Поцветные назначения: пафф сохраняет форму, фольга заменяет, гель добавляет одну форму',()=>{
 const s=settings(),choices=[effect('puff','modify',red),effect('foil','replace',yellow),effect('gel','overlay',blue)];
 const r=quote(input(choices,analysis(red,yellow,blue),50,s),s),g=r.screenGroups![0];
 assert.ok(r.price);assert.equal(g.forms,5);assert.equal(g.setupRub,3750);
 assert.equal(r.price?.printTotal,183*50+750*5);
 assert.deepEqual(g.formBreakdown,{original:4,underbase:1,ordinary:2,replaced:1,replacement:1,overlay:1,extra:0,total:5});
 const operations=Object.fromEntries(g.effectOperations!.map(e=>[e.effectId,e]));
 assert.deepEqual(operations.puff.colors,[red]);assert.equal(operations.puff.formsAdded,0);
 assert.equal(operations.foil.formsRemoved,1);assert.equal(operations.foil.formsAdded,1);
 assert.equal(operations.gel.formsAdded,1);assert.equal(operations.gel.formsRemoved,0);
 assert.equal(g.effects.length,0);assert.equal(g.colorEffects?.length,3);assert.equal(g.effectNames?.length,3);
});
test('Одна фиксированная фольга объединяет несколько исходных цветов; флюр сохраняет разные формы',()=>{
 const merged=planScopedScreenEffects(settings(),'plastisol',[],[effect('foil','replace',red,yellow,blue)],analysis(red,yellow,blue));
 assert.ok(merged.ok);assert.equal(merged.plan.formBreakdown.total,2);assert.equal(merged.plan.effectOperations[0].merged,true);
 const individual=planScopedScreenEffects(settings(),'plastisol',[],[effect('fluorescent','replace',red,yellow,blue)],analysis(red,yellow,blue));
 assert.ok(individual.ok);assert.equal(individual.plan.formBreakdown.total,4);assert.equal(individual.plan.effectOperations[0].merged,false);
 const all=planScopedScreenEffects(settings(),'plastisol',[],[effect('gel','overlay')],analysis(red,yellow,blue));
 assert.ok(all.ok);assert.equal(all.plan.formBreakdown.total,5);assert.deepEqual(new Set(all.plan.effectOperations[0].colors),new Set([red,yellow,blue]));
});
test('Один вариант фольги на изделии, независимо от количества областей и принтов',()=>{
 const s=settings(),gold=effect('foil','replace'),silver=effect('foil-silver','replace');
 // The heat-press process cannot use two foil variants on the same garment,
 // even where the source-color masks never intersect.
 const bad=quote(input([gold,silver]));
 assert.equal(bad.price,null);assert.match(bad.problems.join(' '),/фольг/i);
 const overlap=quote(input([gold,effect('foil-silver','replace',red)]));
 assert.equal(overlap.price,null);assert.match(overlap.problems.join(' '),/фольг/i);
 const legacy=quote(input([silver],analysis(red,yellow,blue),50,s,'line','same',['foil']));
 assert.equal(legacy.price,null);assert.match(legacy.problems.join(' '),/фольг/i);
 const same=quote(input([effect('foil','replace',red),effect('foil','replace',yellow)],analysis(red,yellow)));
 assert.ok(same.price);assert.equal(same.screenGroups?.[0].effectOperations?.length,1);assert.equal(same.screenGroups?.[0].forms,2);
 const p=project([layer('a',150,250,[gold]),layer('b',150,600,[silver])]);
 const planning=planScreenGroups(product,p,s);assert.equal(planning.groups.length,2);
 assert.match(planning.problems.join(' '),/фольг/i);
 planning.groups.forEach(g=>{g.analysis=analysis(red,yellow,blue);g.hasVisibleArtwork=true;});
 const item={id:'both',product,project:p,planning};assert.equal(quote(item,s).price,null);
 const sameP=project([layer('a',150,250,[gold]),layer('b',150,600,[gold])]);
 const samePlan=planScreenGroups(product,sameP,s);assert.deepEqual(samePlan.problems,[]);
 samePlan.groups.forEach(g=>{g.analysis=analysis(red,yellow,blue);g.hasVisibleArtwork=true;});
 assert.ok(quote({id:'same',product,project:sameP,planning:samePlan},s).price);
 const hidden={...p,layers:[p.layers[0],{...p.layers[1],visible:false}]};assert.deepEqual(planScreenGroups(product,hidden,s).problems,[]);
 const first=input([gold],analysis(red,yellow,blue),50,s,'gold');const second=input([silver],analysis(red,yellow,blue),50,s,'silver');
 const differentItems=calcScreenOrder([first,second],DEFAULT_PRICING,s);
 assert.ok(differentItems.get('gold')?.price);assert.ok(differentItems.get('silver')?.price);
});
test('Фольга выборочно заменяет обычную краску и сочетается с совместимыми эффектами',()=>{
 const s=settings(),partial=[effect('foil','replace',red)],whole=[effect('foil','replace')];
 const selected=quote(input(partial,analysis(red,yellow,blue),50,s),s);
 assert.ok(selected.price);assert.equal(selected.screenGroups![0].forms,4);
 assert.equal(selected.screenGroups![0].formBreakdown?.ordinary,2);
 const pure=quote(input(whole,analysis(red,yellow,blue),50,s),s);
 assert.ok(pure.price);assert.equal(pure.screenGroups![0].forms,2);
 const separated=project([layer('a',150,250,whole),layer('b',150,600)]);
 const planning=planScreenGroups(product,separated,s);assert.deepEqual(planning.problems,[]);
 planning.groups.forEach(g=>{g.analysis=analysis(red,yellow,blue);g.hasVisibleArtwork=true;});
 const item={id:'separate',product,project:separated,planning};assert.ok(quote(item,s).price);
 const legacy=quote(input([],analysis(red,yellow,blue),50,s,'line','same',['foil']),s);assert.ok(legacy.price);
 const legacyMixed=quote(input([],analysis(red,yellow,blue),50,s,'line','same',['foil','gel']),s);assert.ok(legacyMixed.price);
});
test('Исчезнувшая область явно требует ремонта, подложка не доступна как самостоятельная область',()=>{
 const missing=quote(input([effect('gel','overlay','#dd00ee')]));
 assert.equal(missing.price,null);assert.ok(missing.screenGroups![0].effectPlanProblem);
 assert.match(missing.problems.join(' '),/не найдены/);
 const underbase=quote(input([effect('gel','overlay','#ffffff')]));
 assert.equal(underbase.price,null);assert.ok(underbase.screenGroups![0].effectPlanProblem);
 const explicitWhite=quote(input([effect('gel','overlay','#ffffff')],analysis('#ffffff',blue)));
 assert.ok(explicitWhite.price);assert.equal(explicitWhite.screenGroups![0].formBreakdown?.underbase,1);
 assert.deepEqual(explicitWhite.screenGroups![0].effectOperations?.[0].colors,['#ffffff']);
 const unverified=input([effect('gel','overlay',blue)]);unverified.planning.groups[0].hasVisibleArtwork=undefined;
 assert.equal(quote(unverified).price,null);assert.ok(quote(unverified).screenGroups![0].effectPlanProblem);
});
test('Настройка дополнительных форм не начисляется повторно, тарифные цвета не физические',()=>{
 const s=settings();const e=s.effects.find(x=>x.id==='gel')!;e.extraForms=1;e.tariffExtraColors=1;
 const r=quote(input([effect('gel','overlay',red,blue)],analysis(red,yellow,blue),50,s),s);
 assert.ok(r.price);assert.equal(r.screenGroups![0].forms,6);assert.equal(r.screenGroups![0].formBreakdown?.extra,1);
 assert.equal(r.screenGroups![0].setupRub,4500);assert.equal(r.price?.printTotal,204*50+4500);
});
test('Надбавка за спецэффект применяется один раз на режим, одинаковые области объединяются',()=>{
 const s=settings(),e=s.effects.find(x=>x.id==='glitter')!;
 e.perPrintRub=10;e.percent=5;e.extraForms=0;e.tariffExtraColors=1;
 // Same material ID, distinct mode+mask: two separate execution passes.
 const mixed=quote(input([effect('glitter','replace',red),effect('glitter','overlay',blue)],analysis(red,yellow,blue),50,s),s);
 assert.ok(mixed.price);const mixedGroup=mixed.screenGroups![0];
 assert.equal(mixedGroup.effectOperations?.length,2);assert.equal(mixedGroup.forms,5);
 // Base tariff: 5 physical forms + max extra tariff color = row 6 (204₽).
 // Per-print operation charges: twice 10₽ and twice 5%, not one charge.
 assert.equal(mixed.price?.printTotal,(204*1.1+20)*50+3750);
 const union=quote(input([effect('glitter','overlay',red),effect('glitter','overlay',blue)],analysis(red,yellow,blue),50,s),s);
 assert.ok(union.price);assert.equal(union.screenGroups![0].effectOperations?.length,1);assert.equal(union.screenGroups![0].forms,5);
 assert.equal(union.price?.printTotal,(204*1.05+10)*50+3750);
 // Historical whole-print choice gets its old surcharge and no implied overlay form.
 const legacy=quote(input([],analysis(red,yellow,blue),50,s,'line','same',['glitter']),s);
 assert.ok(legacy.price);assert.equal(legacy.screenGroups![0].forms,4);
 assert.equal(legacy.price?.printTotal,(183*1.05+10)*50+3000);
});
test('Лимит физической формы следует после замены, не заставляет переходить на ДТФ при точной пригодной замене',()=>{
 const s=settings(),colors=analysis(red,yellow,blue,green,black,purple,cyan);
 const raw:ScreenAnalysis={...colors,status:'manual',reviewCodes:['form-limit'],reason:'Исходные цвета: превышен лимит форм.'};
 const replaced=quote(input([effect('foil','replace',red,yellow,blue,green)],raw,100,s),s),g=replaced.screenGroups![0];
 assert.ok(replaced.price);assert.equal(g.forms,5);assert.equal(g.formLimit,undefined);assert.equal(g.analysis?.status,'manual');
 const seven:ScreenAnalysis={...analysis(red,yellow,blue,green,black,purple),status:'manual',reviewCodes:['form-limit']};
 const sevenToSix=quote(input([effect('foil','replace',red,yellow)],seven,100,s),s);
 assert.ok(sevenToSix.price);assert.equal(sevenToSix.screenGroups![0].forms,6);assert.equal(sevenToSix.screenGroups![0].formLimit,undefined);
 const fullFoil=quote(input([effect('foil','replace')],raw,100,s),s);
 assert.ok(fullFoil.price);assert.equal(fullFoil.screenGroups![0].forms,2);assert.equal(fullFoil.screenGroups![0].formLimit,undefined);
 const extra=quote(input([effect('gel','overlay',red)],analysis(red,yellow,blue,green,black),100,s),s);
 assert.equal(extra.price,null);assert.deepEqual(extra.screenGroups![0].formLimit,{estimatedForms:7,maxForms:6,atLeast:false});
 const overAfter=quote(input([effect('foil','replace',red,yellow)],raw,100,s),s);
 assert.equal(overAfter.price,null);assert.deepEqual(overAfter.screenGroups![0].formLimit,{estimatedForms:7,maxForms:6,atLeast:false});
 assert.match(overAfter.problems.join(' '),/с учётом спецэффектов нужно 7 форм/);
 const missingBook=quote(input([effect('gel','overlay',red)],{...analysis(red,yellow,blue,green,black),status:'manual',reviewCodes:['book'],reason:'Книга не настроена'},100,s),s);
 assert.equal(missingBook.price,null);assert.equal(missingBook.screenGroups![0].formLimit?.estimatedForms,7);
 const complex=quote(input([effect('foil','replace',red,yellow,blue,green)],{...raw,reviewCodes:['form-limit','complex']},100,s),s);
 assert.equal(complex.price,null);assert.equal(complex.screenGroups![0].forms,undefined);
 const contradicted=quote(input([effect('foil','replace',red,yellow,blue,green)],{...raw,evidence:{modeledCoverage:1,independentSpots:['#993322']}},100,s),s);
 assert.equal(contradicted.price,null);assert.equal(contradicted.screenGroups![0].forms,undefined);
 const noBook=quote(input([effect('foil','replace',red,yellow,blue,green)],{...raw,reviewCodes:['form-limit','book']},100,s),s);
 assert.equal(noBook.price,null);assert.equal(noBook.screenGroups![0].forms,undefined);
 const complete=quote(input([effect('foil','replace',red,yellow,blue,green)],{...raw,evidence:{modeledCoverage:1,independentSpots:[red,yellow,blue,green,black,purple,cyan]}},100,s),s);
 assert.ok(complete.price);assert.equal(complete.screenGroups![0].forms,5);
 const incomplete=quote(input([effect('foil','replace',red,yellow)],{...analysis(red,yellow),status:'manual',reviewCodes:['form-limit'],reason:'Incomplete'},100,s),s);
 assert.equal(incomplete.price,null);assert.equal(incomplete.screenGroups![0].formLimit,undefined);
});
test('Малый тираж считает прежний минимум, точно одинаковые поцветные проходы объединяют тираж и подготовку',()=>{
 const s=settings(),choices=[effect('gel','overlay',red)];
 const small=quote(input(choices,analysis(red,yellow,blue),49,s),s);
 assert.equal(small.price?.printTotal,183*150);
 const first=input(choices,analysis(red,yellow,blue),30,s,'a','same');
 const second=input(choices,analysis(red,yellow,blue),25,s,'b','same');
 const together=calcScreenOrder([first,second],DEFAULT_PRICING,s),a=together.get('a')!,b=together.get('b')!;
 assert.equal(a.screenGroups![0].sharedRunQty,55);assert.equal(b.screenGroups![0].sharedRunQty,55);
 assert.equal(a.price!.printTotal!+b.price!.printTotal!,183*55+750*5);
 const different=input([effect('gel','overlay',yellow)],analysis(red,yellow,blue),25,s,'b','same');
 const notTogether=calcScreenOrder([first,different],DEFAULT_PRICING,s);
 assert.equal(notTogether.get('a')?.screenGroups![0].sharedRunQty,30);assert.equal(notTogether.get('b')?.screenGroups![0].sharedRunQty,25);
});
test('Поцветные принты планируются отдельно, потенциальные физические перекрытия разных рецептур блокируются',()=>{
 const s=settings(),choices=[effect('gel','overlay',red)],separate=project([layer('a',150,250,choices),layer('b',150,600,choices)]);
 const p=planScreenGroups(product,separate,s);assert.equal(p.groups.length,2);assert.deepEqual(p.groups.map(g=>g.layerIndices),[[0],[1]]);assert.deepEqual(p.problems,[]);
 const overlap=planScreenGroups(product,project([layer('a',150,250,choices),layer('b',150,300,choices)]),s);
 assert.match(overlap.problems.join(' '),/перекрываются/);
 const ordinary=project([layer('a',150,150),layer('b',250,150)]);
 const shared=planScreenGroups(product,ordinary,s);assert.equal(shared.groups.length,1);
 const palettes=planScreenGroups(product,ordinary,s,{individualPalettes:true});assert.equal(palettes.groups.length,2);
});

test('Два разных сохранённых оттенка не схлопываются в одну область разных эффектов',()=>{
 const s=settings(),pal=analysis(red,yellow,blue);
 // Both nearby saved anchors individually match the new red representative,
 // but they were distinct selections, so a now-ambiguous remap is rejected.
 const a=planScopedScreenEffects(s,'plastisol',[],[effect('puff','modify','#e40000')],pal);
 const b=planScopedScreenEffects(s,'plastisol',[],[effect('gel','overlay','#e60000')],pal);
 assert.ok(a.ok&&b.ok);
 const together=planScopedScreenEffects(s,'plastisol',[],[effect('puff','modify','#e40000'),effect('gel','overlay','#e60000')],pal);
 assert.equal(together.ok,false);
 const same=planScopedScreenEffects(s,'plastisol',[],[effect('puff','modify',red),effect('gel','overlay',red)],pal);
 assert.ok(same.ok);
});

test('Флюр на всём принте заменяет только хроматические краски; нейтральная область без выбора неонового оттенка недоступна',()=>{
 const s=settings(),pal=analysis(red,'#ffffff','#808080','#000000');
 const full=planScopedScreenEffects(s,'plastisol',[],[effect('fluorescent','replace')],pal);
 assert.ok(full.ok);assert.deepEqual(full.plan.effectOperations[0].colors,[red]);
 assert.equal(full.plan.formBreakdown.ordinary,3);assert.equal(full.plan.formBreakdown.total,5);
 const invalid=planScopedScreenEffects(s,'plastisol',[],[effect('fluorescent','replace','#808080')],pal);
 assert.equal(invalid.ok,false);
});

test('shared white is selectable but replacement retains the necessary base; additive white uses its own plate when needed',()=>{
  const white='#ffffff',combined={...base,whiteArtwork:{sourceHex:white,coverage:35}};
  const a:ScreenAnalysis={status:'ok',inks:[combined,ink(red)]};
  for(const [choice,forms,added,removed] of [
    [effect('foil','replace',white),3,1,0],
    [effect('foil','replace',white,red),2,1,1],
    [effect('gel','overlay',white),3,1,0],
    [effect('puff','modify',white),3,1,0],
    [effect('puff','modify',red),2,0,0]
  ] as const){
    const p=planScopedScreenEffects(settings(),'plastisol',[],[choice],a);assert.ok(p.ok);
    assert.equal(p.plan.formBreakdown.total,forms);assert.equal(p.plan.effectOperations[0].formsAdded,added);assert.equal(p.plan.effectOperations[0].formsRemoved,removed);
  }
  const only=planScopedScreenEffects(settings(),'plastisol',[],[effect('puff','modify',white)],{status:'ok',inks:[combined]});
  assert.ok(only.ok);assert.equal(only.plan.formBreakdown.total,1);
});

test('Полноцветное фото не получает автоцену, физический лимит или число форм после замены цветов',()=>{
 const s=settings(),reason='Для полноцветного изображения нужно отдельное цветоделение.';
 for(const qty of [1,49,50,51,1000]){
  for(const reviewCodes of [['photo'],['photo','form-limit'],['photo','complex','form-limit']] as NonNullable<ScreenAnalysis['reviewCodes']>[]){
   const palette=reviewCodes.includes('form-limit')?analysis(red,yellow,blue,green,black,purple,cyan):analysis(red,yellow,blue);
   const photo:ScreenAnalysis={...palette,status:'manual',reviewCodes,reason};
   for(const selections of [[],[effect('foil','replace')],[effect('gel','overlay',red)]]){
    const r=quote(input(selections,photo,qty,s),s),g=r.screenGroups![0];
    assert.equal(r.price,null);assert.equal(g.forms,undefined);
    assert.equal(g.formLimit,undefined);assert.equal(g.formBreakdown,undefined);
    assert.ok(r.problems.some(p=>p.includes(reason)));
    if(selections.length){
     assert.ok(g.effectOperations?.length,'сохраняем выбранную область для ручной проверки');
     assert.ok(g.effectOperations.every(op=>op.formCountsUnconfirmed===true));
     assert.equal(g.effectPlanProblem,undefined);
    }
   }
  }
 }
});
