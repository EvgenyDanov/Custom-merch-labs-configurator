import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendScopedEffect, scopedAssignmentKey, scopedEffectSelection, toggleScopedEffect, changeScopedEffectMode, screenGroupHighlightTargets, screenScopedEffectProblem, retainScopedClearMarkers, screenGroupsReady } from '../../web/src/screenPrintingClient';
import type { ScreenPublicEffect } from '../../web/src/screenPrintingClient';
import type { ScreenColorEffect } from '../../shared/screenColorEffects';
import type { ScreenInk } from '../../shared/screenAnalysis';
import type { ScreenGroupPlan } from '../../shared/screenPricing';
import type { ScreenAnalysis } from '../../shared/screenAnalysis';
import type { Layer } from '../../shared/types';

const colors=['#ff0000','#00ff00','#0000ff'];
const ink=(hex:string):ScreenInk=>({role:'ink',sourceHex:hex,hex,name:hex,coverage:33,deltaE:0,matchPercent:100});
const inks=colors.map(ink);
const catalog:ScreenPublicEffect[]=[
  {id:'puff',label:'Пафф',enabled:true,applicationModes:['modify']},
  {id:'foil',label:'Фольга · Золото',enabled:true,familyId:'foil',applicationModes:['replace']},
  {id:'foil-silver',label:'Фольга · Серебро',enabled:true,familyId:'foil',applicationModes:['replace']},
  {id:'metallic',label:'Металлик',enabled:true,applicationModes:['replace']},
  {id:'gel',label:'Гель',enabled:true,applicationModes:['overlay']},
  {id:'reflective',label:'Светоотражение',enabled:true,applicationModes:['replace','overlay'],technologies:['plastisol']},
];
const gold:ScreenColorEffect={effectId:'foil',mode:'replace',colors:[colors[0]]};
const silver:ScreenColorEffect={effectId:'foil-silver',mode:'replace',colors:[colors[1]]};
const metallic:ScreenColorEffect={effectId:'metallic',mode:'replace',colors:[colors[0]]};
const puff:ScreenColorEffect={effectId:'puff',mode:'modify',colors:[colors[2]]};

test('Разные варианты фольги запрещены даже на разных цветовых областях',()=>{
  const existing=[gold,puff];
  const add=appendScopedEffect(catalog,'plastisol',[],existing,silver,undefined,undefined,inks);
  assert.equal(add.ok,false);
  assert.match(screenScopedEffectProblem(catalog,'plastisol',[],[gold,silver],inks)!,/один цвет фольги/);
  assert.match(screenScopedEffectProblem(catalog,'plastisol',[],[gold,{...silver,colors:[colors[0]]}],inks)!,/один цвет фольги/);
  assert.ok(screenScopedEffectProblem(catalog,'plastisol',[],[gold,{...puff,colors:undefined}],inks));
  assert.deepEqual(existing,[gold,puff]);
});

test('Одинаковые операции объединяют явно выбранные области, а не превращают пустой выбор во весь принт',()=>{
  const result=appendScopedEffect(catalog,'plastisol',[],[metallic],{...metallic,colors:[colors[1]]},undefined,undefined,inks);
  assert.ok(result.ok);
  assert.deepEqual(result.colorEffects,[{...metallic,colors:[colors[1],colors[0]]}]);
  assert.equal(appendScopedEffect(catalog,'plastisol',[],[],{...gold,colors:[]}).ok,false);
  const all=appendScopedEffect(catalog,'plastisol',[],[],{effectId:'gel',mode:'overlay'});
  assert.ok(all.ok);
  assert.deepEqual(all.colorEffects,[{effectId:'gel',mode:'overlay'}]);
});

test('Изменение области не удаляет другие назначения, прежний режим преобразуется только явным действием',()=>{
  const edited=appendScopedEffect(catalog,'plastisol',[],[metallic,puff],{...metallic,colors:[colors[1]]},scopedAssignmentKey(metallic),undefined,inks);
  assert.ok(edited.ok);
  assert.deepEqual(edited.colorEffects,[{...metallic,colors:[colors[1]]},puff]);
  assert.equal(appendScopedEffect(catalog,'plastisol',[],[puff],gold,scopedAssignmentKey(gold),undefined,inks).ok,false);
  // Whole-print legacy foil conflicts with the new same-area variant; conversion removes only chosen legacy foil.
  assert.equal(appendScopedEffect(catalog,'plastisol',['foil'],[],silver,undefined,undefined,inks).ok,false);
  const converted=appendScopedEffect(catalog,'plastisol',['foil','puff'],[],silver,undefined,'foil',inks);
  assert.ok(converted.ok);
  assert.deepEqual(converted.effects,['puff']);
  assert.deepEqual(converted.colorEffects,[silver]);
});

test('Необнаруженный цвет, недоступная технология и устаревший способ блокируют новое назначение',()=>{
  assert.equal(appendScopedEffect(catalog,'plastisol',[],[],{...puff,colors:['#cccccc']},undefined,undefined,inks).ok,false);
  assert.equal(appendScopedEffect(catalog,'plastisol',[],[],{...puff,mode:'replace'}).ok,false);
  assert.equal(appendScopedEffect(catalog,'water',[],[],{effectId:'reflective',mode:'overlay'}).ok,false);
  assert.ok(screenScopedEffectProblem(catalog,'plastisol',[],[gold],inks.slice(1)));
  assert.equal(screenScopedEffectProblem(catalog,'plastisol',[],[metallic,{effectId:'gel',mode:'overlay',colors:[colors[0]]}],inks),null);
});

test('Undo сохраняет явную очистку полей для старых клиентов, но не изменяет несвязанные слои',()=>{
  const base=(id:string):Layer=>({id,pieceId:'p',type:'text',text:'Hi',color:'#f00',cx:0,cy:0,width:20,height:30,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol',effects:[]}});
  const old=base('a');if(old.application?.technique==='screen')old.application.colorEffects=[gold];
  const next=[base('a'),base('b')];
  retainScopedClearMarkers(next,[old,base('b')]);
  assert.deepEqual(next[0].application,{technique:'screen',technology:'plastisol',effects:[],colorEffects:[]});
  assert.deepEqual(next[1],base('b'));
});

test('Невалидный сохранённый план области запрещает оформление, ручной расчёт без конфликтов сохраняется',()=>{
  const g={size:'M',hasVisibleArtwork:true,formatId:'a4',analysis:{status:'manual'}} as any;
  assert.equal(screenGroupsReady([g],['M'],true),true);
  assert.equal(screenGroupsReady([{...g,effectPlanProblem:'Цвет не обнаружен'}],['M'],true),false);
});

test('Undo до миграции из настроек детали восстанавливает прежний способ и явно очищает области',()=>{
  const legacy:Layer={id:'a',pieceId:'front',type:'text',text:'Hi',color:'#ff0000',cx:0,cy:0,width:20,height:30,rotation:0,visible:true};
  const previous:Layer={...legacy,application:{technique:'screen',technology:'plastisol',effects:[],colorEffects:[puff]}};
  retainScopedClearMarkers([legacy],[previous],{technique:'Шелкография',screenPrinting:{pieces:{front:{technology:'plastisol',effects:['foil']}}}});
  assert.deepEqual(legacy.application,{technique:'screen',technology:'plastisol',effects:['foil'],colorEffects:[]});
});

test('Очередь заказа явно очищает прежние области при восстановлении старого макета, не изменяя исходный снимок',async()=>{
  const {MultiOrderSession,lineFromResponse}=await import('../../web/src/multiOrderState');
  const layer:Layer={id:'x',pieceId:'front',type:'text',text:'Hi',color:'#ff0000',cx:0,cy:0,width:20,height:30,rotation:0,visible:true};
  const legacy={...layer};
  const scoped={...layer,application:{technique:'screen',technology:'plastisol',colorEffects:[puff]}} as Layer;
  const product={id:'product',version:1,screenPrinting:{enabled:true}} as any;
  const project={id:'project',productId:product.id,productVersion:1,technique:'Шелкография',screenPrinting:{pieces:{front:{technology:'plastisol',effects:['foil']}}},size:'M',quantity:1,color:'#ffffff',layers:[scoped]} as any;
  const price={price:null,problems:[],warnings:[]};
  const line=lineFromResponse({id:'line',product,project,price});
  line.state.layers=[legacy];
  const session=new MultiOrderSession([line],line.id,()=>{});
  await session.flush(async(_id,request)=>{
    assert.deepEqual(request.items[0].project.layers[0].application,{technique:'screen',technology:'plastisol',effects:['foil'],colorEffects:[]});
    assert.equal(line.state.layers[0].application,undefined);
    assert.deepEqual(line.savedProject?.layers[0].application,scoped.application);
    return {id:'draft',revision:1,items:[{id:line.id,product,project:{...project,...request.items[0].project},price}],totals:{quantity:1,knownTotal:0,knownPrintTotal:0,knownGarmentTotal:0,total:null,unpricedItems:1}};
  });
});

test('Два старых оттенка не объединяются молча при адаптивном подборе целей',()=>{
  const similar=[ink('#ff0000')];
  const a:ScreenColorEffect={effectId:'puff',mode:'modify',colors:['#fe0000']};
  const b:ScreenColorEffect={effectId:'gel',mode:'overlay',colors:['#fd0000']};
  assert.equal(screenScopedEffectProblem(catalog,'plastisol',[],[a],similar),null);
  assert.match(screenScopedEffectProblem(catalog,'plastisol',[],[a,b],similar)!,/совпали/);
});

test('Порядок изделий: один цвет фольги на каждую независимую видимую позицию',async()=>{
  const {lineFromResponse,lineProblem}=await import('../../web/src/multiOrderState');
  const layer=(id:string,effectId:string,visible=true):Layer=>({id,pieceId:id,type:'text',text:'Hi',color:'#ff0000',cx:0,cy:0,width:20,height:30,rotation:0,visible,application:{technique:'screen',technology:'plastisol',colorEffects:[{effectId,mode:'replace'}]}});
  const product={id:'p',version:1,screenPrinting:{enabled:true}} as any;
  const project={id:'pr',productId:'p',productVersion:1,technique:'Шелкография',screenPrinting:{},size:'M',quantity:1,color:'#ffffff',layers:[layer('a','foil'),layer('b','foil-silver')]} as any;
  const price={price:null,problems:[],warnings:[],screenGroups:[{size:'M',formatId:'a4',hasVisibleArtwork:true,analysis:{status:'ok'}} as any]};
  const line=lineFromResponse({id:'line',product,project,price});
  assert.match(lineProblem(line,catalog)!,/один цвет фольги/);
  line.state.layers[1].visible=false;assert.equal(lineProblem(line,catalog),undefined);
  line.state.layers[1]=layer('b','foil');assert.equal(lineProblem(line,catalog),undefined);
  const second=lineFromResponse({id:'second',product,project:{...project,layers:[layer('z','foil-silver')]},price});
  assert.equal(lineProblem(second,catalog),undefined);
});

test('Фольга допускает весь принт или отдельную область с другой совместимой краской',()=>{
  const whole:ScreenColorEffect={effectId:'foil',mode:'replace'};
  assert.ok(appendScopedEffect(catalog,'plastisol',[],[],whole,undefined,undefined,inks).ok);
  assert.ok(appendScopedEffect(catalog,'plastisol',[],[],gold,undefined,undefined,inks).ok);
  assert.ok(appendScopedEffect(catalog,'plastisol',[],[puff],gold,undefined,undefined,inks).ok);
  assert.equal(appendScopedEffect(catalog,'plastisol',[],[gold],silver,undefined,undefined,inks).ok,false);
});

test('Фольга допускает обычное нанесение на другой детали изделия',async()=>{
  const {lineFromResponse,lineProblem}=await import('../../web/src/multiOrderState');
  const layer=(id:string,application:Layer['application']):Layer=>({id,pieceId:id,type:'text',text:'Hi',color:'#ff0000',cx:0,cy:0,width:20,height:30,rotation:0,visible:true,application});
  const product={id:'p',version:1,screenPrinting:{enabled:true}} as any;
  const project={id:'pr',productId:'p',productVersion:1,technique:'Шелкография',screenPrinting:{},size:'M',quantity:1,color:'#ffffff',layers:[layer('a',{technique:'screen',technology:'plastisol',colorEffects:[{effectId:'foil',mode:'replace'}]}),layer('b',{technique:'dtf'})]} as any;
  const price={price:null,problems:[],warnings:[],screenGroups:[{size:'M',formatId:'a4',hasVisibleArtwork:true,analysis:{status:'ok'}} as any],dtfGroups:[{size:'M'} as any]};
  const line=lineFromResponse({id:'line',product,project,price});
  assert.equal(lineProblem(line,catalog),undefined);
});


test('Нажатие на эффект сразу добавляет и повторно снимает только выбранную область',()=>{
  const choose=(existing:ScreenColorEffect[],choice:ScreenColorEffect)=>toggleScopedEffect(catalog,'plastisol',[],existing,choice,inks);
  const a=choose([],gold);assert.ok(a.ok);assert.equal(a.removing,false);assert.deepEqual(a.colorEffects,[gold]);
  const green={...gold,colors:[colors[1]]};
  const b=choose([...a.colorEffects,puff],green);assert.ok(b.ok);assert.equal(b.removing,false);assert.equal(scopedEffectSelection(b.colorEffects,'foil',[colors[0],colors[1]],inks),'true');
  const c=choose(b.colorEffects,green);assert.ok(c.ok);assert.equal(c.removing,true);assert.deepEqual(c.colorEffects,[gold,puff]);
  const d=choose(c.colorEffects,gold);assert.ok(d.ok);assert.equal(d.removing,true);assert.deepEqual(d.colorEffects,[puff]);
  assert.equal(choose([], {...gold,colors:[]}).ok,false);
});

test('Общий эффект снимается со всей области либо только с выбранных цветов',()=>{
  const whole:ScreenColorEffect={effectId:'gel',mode:'overlay'};
  const selected={...whole,colors:[colors[1]]};
  const partial=toggleScopedEffect(catalog,'plastisol',[],[whole,puff],selected,inks);
  assert.ok(partial.ok);assert.equal(partial.removing,true);
  assert.deepEqual(partial.colorEffects,[{...whole,colors:[colors[2],colors[0]]},puff]);
  assert.equal(scopedEffectSelection(partial.colorEffects,'gel',undefined,inks),'mixed');
  const reapply=toggleScopedEffect(catalog,'plastisol',[],partial.colorEffects,whole,inks);
  assert.ok(reapply.ok);assert.deepEqual(reapply.colorEffects,[whole,puff]);
  const remove=toggleScopedEffect(catalog,'plastisol',[],reapply.colorEffects,whole);
  assert.ok(remove.ok);assert.deepEqual(remove.colorEffects,[puff]);
});

test('Смешанная область сохраняет назначенный способ, дополняет покрытие и не снимает другие эффекты',()=>{
  const existing:ScreenColorEffect={effectId:'reflective',mode:'overlay',colors:[colors[0]]};
  const target:ScreenColorEffect={effectId:'reflective',mode:'replace',colors:[colors[0],colors[1]]};
  assert.equal(scopedEffectSelection([existing],'reflective',target.colors,inks),'mixed');
  const mixed=toggleScopedEffect(catalog,'plastisol',[],[existing,puff],target,inks);
  assert.ok(mixed.ok);assert.equal(mixed.removing,false);assert.deepEqual(mixed.colorEffects,[puff,{...existing,colors:[colors[1],colors[0]]}]);
  const removed=toggleScopedEffect(catalog,'plastisol',[],mixed.colorEffects,target,inks);
  assert.ok(removed.ok);assert.equal(removed.removing,true);assert.deepEqual(removed.colorEffects,[puff]);
  assert.equal(toggleScopedEffect(catalog,'plastisol',[],[gold],silver,inks).ok,false);
});

test('Снятие области с актуальными цветами не удаляет отсутствующий сохранённый оттенок',()=>{
  const old:ScreenColorEffect={effectId:'puff',mode:'modify',colors:['#cccccc',colors[0]]};
  const removed=toggleScopedEffect(catalog,'plastisol',[],[old],{...old,colors:[colors[0]]},inks);
  assert.ok(removed.ok);assert.equal(removed.removing,true);assert.deepEqual(removed.colorEffects,[{...old,colors:['#cccccc']}]);
});


test('Независимые режимы эффекта по цветам: переключение выделенного цвета разделяет назначение',()=>{
  const a:ScreenColorEffect={effectId:'reflective',mode:'overlay',colors:[colors[0],colors[1]]};
  const b=changeScopedEffectMode(catalog,'plastisol',[],[puff,a],scopedAssignmentKey(a),'replace',[colors[1]],inks);
  assert.ok(b.ok);assert.deepEqual(b.colorEffects,[puff,{...a,colors:[colors[0]]},{effectId:'reflective',mode:'replace',colors:[colors[1]]}]);
  const whole:ScreenColorEffect={effectId:'reflective',mode:'overlay'};
  const split=changeScopedEffectMode(catalog,'plastisol',[],[whole],scopedAssignmentKey(whole),'replace',[colors[1]],inks);
  assert.ok(split.ok);assert.deepEqual(split.colorEffects,[{...whole,colors:[colors[2],colors[0]]},{effectId:'reflective',mode:'replace',colors:[colors[1]]}]);
  assert.equal(changeScopedEffectMode(catalog,'plastisol',[],[a],scopedAssignmentKey(a),'replace',[colors[2]],inks).ok,false);
});


test('Подсветка строки расчёта относится ко всем участникам своей группы по индексам, не выбранному принту',()=>{
  const layer=(id:string,application:Layer['application']):Layer=>({id,pieceId:'front',type:'text',text:'Hi',color:'#f00',cx:0,cy:0,width:20,height:30,rotation:0,visible:true,application});
  const screen:Layer['application']={technique:'screen',technology:'plastisol'};
  const layers=[layer('same',screen),layer('unrelated',{technique:'dtf'}),layer('same',screen)];
  const layout={layers,technique:'Шелкография',size:'M'};
  const under:ScreenInk={...ink('#ffffff'),role:'underbase'};
  const a={status:'ok',inks:[under,...inks]} as ScreenAnalysis;
  const group={size:'M',pieceId:'front',technology:'plastisol',layerIndices:[0,2],layerIds:['same','same'],hasVisibleArtwork:true,analysis:a} as ScreenGroupPlan;
  const price={screenGroups:[group]};
  const targets=screenGroupHighlightTargets(group,inks[0],layout,price);
  assert.deepEqual(targets.map(t=>[t.layerIndex,t.layerId,t.color]),[[0,'same','#ff0000'],[2,'same','#ff0000']]);
  assert.deepEqual(targets[0].inks,inks);assert.deepEqual(targets[1].inks,inks);
  assert.deepEqual(screenGroupHighlightTargets(group,under,layout,price),[]);
  assert.deepEqual(screenGroupHighlightTargets(group,ink('#ffffff'),layout,price),[]);
  assert.deepEqual(screenGroupHighlightTargets({...group,layerIndices:[0,1]},inks[0],layout,price),[]);
  assert.deepEqual(screenGroupHighlightTargets(group,inks[0],{...layout,layers:layers.map((l,i)=>i===2?{...l,visible:false}:l)},price),[]);
});

test('Строка другого размера использует только свежую палитру видимого размера, не подставляет чужой цвет',()=>{
  const layer:Layer={id:'a',pieceId:'front',type:'text',text:'Hi',color:'#f00',cx:0,cy:0,width:20,height:30,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
  const layout={layers:[layer],technique:'Шелкография',size:'M'};
  const group={size:'L',pieceId:'front',technology:'plastisol',layerIndices:[0],layerIds:['a'],hasVisibleArtwork:true,analysis:{status:'ok',inks} as ScreenAnalysis} as ScreenGroupPlan;
  const current={...group,size:'M',analysis:{status:'ok',inks:[ink('#fe0000'),inks[1]]} as ScreenAnalysis};
  assert.equal(screenGroupHighlightTargets(group,inks[0],layout,{screenGroups:[group,current]})[0].color,'#fe0000');
  assert.deepEqual(screenGroupHighlightTargets(group,inks[2],layout,{screenGroups:[group,current]}),[]);
  assert.deepEqual(screenGroupHighlightTargets(group,inks[0],layout,{screenGroups:[group]}),[]);
  const preview={layerId:'a',layerIndex:0,analysis:{status:'ok',inks:[inks[0]]} as ScreenAnalysis};
  assert.equal(screenGroupHighlightTargets(group,inks[0],layout,{screenPalettes:[preview]})[0].color,inks[0].sourceHex);
  assert.deepEqual(screenGroupHighlightTargets(group,inks[0],layout,{screenPalettes:[{...preview,layerId:'different'}]}),[]);
});
