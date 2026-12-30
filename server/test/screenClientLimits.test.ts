import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SCREEN_EQUIPMENT as press, screenFitRatio, screenFits, screenResizeAllowed, type ScreenPublicEffect } from '../../web/src/screenPrintingClient';

test('screen editor uses fixed physical press axes, not a rotated price format',()=>{
  assert.equal(screenFits({width:380,height:480,rotation:0},press),true);
  assert.equal(screenFits({width:380,height:480,rotation:90},press),false);
  assert.equal(screenFits({width:480,height:380,rotation:0},press),false);
  assert.equal(screenFits({width:480,height:380,rotation:90},press),true);
  assert.equal(screenFits({width:210,height:300,rotation:90},press),true);
  assert.equal(screenFits({width:310,height:310,rotation:45},press),false);
});
test('screen editor can fit newly added prints without changing their aspect ratio',()=>{
  const shape={width:500,height:600,rotation:30};
  const factor=1/screenFitRatio(shape,press);
  const fitted={...shape,width:shape.width*factor,height:shape.height*factor};
  assert.equal(screenFits(fitted,press),true);
  assert.ok(Math.abs(fitted.height/fitted.width-shape.height/shape.width)<1e-8);
});
test('old oversize designs may shrink back to a newly reduced equipment limit',()=>{
  const small={widthMm:280,heightMm:380};
  assert.equal(screenResizeAllowed({width:300,height:360,rotation:0},{width:295,height:354,rotation:0},small),true);
  assert.equal(screenResizeAllowed({width:300,height:360,rotation:0},{width:310,height:360,rotation:0},small),false);
  assert.equal(screenResizeAllowed({width:270,height:360,rotation:0},{width:270,height:360,rotation:45},small),false);
});

test('client effect choices respect selected ink and incompatible pairs bidirectionally',async()=>{
  const {screenEffectProblem}=await import('../../web/src/screenPrintingClient');
  const effects:ScreenPublicEffect[]=[{id:'foil',label:'Фольга',enabled:true,technologies:['plastisol'],incompatibleWith:['puff']},
    {id:'puff',label:'Пафф',enabled:true},{id:'off',label:'Недоступен',enabled:false}];
  assert.equal(screenEffectProblem(effects,'foil','plastisol',[]),null);
  assert.match(screenEffectProblem(effects,'foil','water',[])!,/краской/);
  assert.match(screenEffectProblem(effects,'puff','plastisol',['foil'])!,/Фольга/);
  assert.match(screenEffectProblem(effects,'foil','plastisol',['puff'])!,/Пафф/);
  assert.match(screenEffectProblem(effects,'off','plastisol',[])!,/недоступен/);
});

test('multi-order screen choices survive serialization and shared quotes are invalidated only for screen items',async()=>{
  const {MultiOrderSession,lineFromResponse}=await import('../../web/src/multiOrderState');
  const p={id:'shirt',name:'Shirt',status:'published' as const,version:1,patternId:'',pieces:[],colors:[],sizes:[{name:'M',scale:1}],techniques:['ДТФ-печать'],fabric:'',createdAt:'',updatedAt:'',screenPrinting:{enabled:true}};
  const pr={id:'test',productId:p.id,productVersion:1,color:'#ffffff',size:'M',technique:'Шелкография',quantity:55,sizeQuantities:{M:55},layers:[],createdAt:'',updatedAt:'',screenPrinting:{pieces:{front:{technology:'plastisol' as const,effects:['foil']}}}};
  const price={price:null,problems:[],warnings:[],screenGroups:[]};
  const a=lineFromResponse({id:'a',product:p,project:pr,price}),b=lineFromResponse({id:'b',product:p,project:pr,price});
  const d=lineFromResponse({id:'d',product:p,project:{...pr,technique:'ДТФ-печать',screenPrinting:undefined},price:{price:null,problems:[],warnings:[],dtfGroups:[]}});
  a.state.screenPrinting!.pieces!.front.effects!.push('puff');
  assert.deepEqual(b.state.screenPrinting!.pieces!.front.effects,['foil']);
  const session=new MultiOrderSession([a,b,d],a.id,()=>{});session.touch(a);
  assert.equal(a.price,null);assert.equal(b.price,null);assert.ok(d.price);
  const requests:import('../../web/src/multiOrderState').DraftRequest[]=[];
  const sent=await session.flush(async(_id,request)=>{
    requests.push(request);
    return {id:'draft',revision:1,totals:{quantity:165,knownTotal:0,knownPrintTotal:0,knownGarmentTotal:0,total:null,unpricedItems:3},items:request.items.map(l=>({id:l.id,product:p,project:{...pr,...l.project,colorwayCustomHex:l.project.colorwayCustomHex??undefined},price:l.id==='d'?d.price!:price}))};
  });
  assert.equal(sent.revision,1);
  assert.deepEqual(requests[0].items[0].project.screenPrinting!.pieces!.front.effects,['foil','puff']);
  assert.deepEqual(requests[0].items[1].project.screenPrinting!.pieces!.front.effects,['foil']);
  assert.ok(a.price);assert.ok(b.price);
});

test('extreme aspect ratio cannot be made valid merely by clamping the short side',async()=>{
  const {screenInitialFit}=await import('../../web/src/screenPrintingClient');
  assert.equal(screenInitialFit({width:1000,height:1.2,rotation:0},press),null);
  assert.ok(Math.abs(screenInitialFit({width:1000,height:500,rotation:0},press)!-.38)<1e-10);
  assert.equal(screenInitialFit({width:.8,height:2,rotation:0},press),1.25);
});

test('Подсказка ДТФ для малого тиража: 0/49/50, заданный порог и общий комплект форм',async()=>{
  const {screenSmallRunWarning}=await import('../../web/src/screenPrintingClient');
  assert.equal(screenSmallRunWarning(0,50,undefined),false);
  assert.equal(screenSmallRunWarning(1,50,undefined),true);
  assert.equal(screenSmallRunWarning(49,50,undefined),true);
  assert.equal(screenSmallRunWarning(50,50,undefined),false);
  assert.equal(screenSmallRunWarning(50,75,[]),true);
  assert.equal(screenSmallRunWarning(30,50,[{quantity:30,sharedRunQty:60}]),false);
  assert.equal(screenSmallRunWarning(30,50,[{quantity:30,sharedRunQty:60},{quantity:30,sharedRunQty:30}]),true);
  assert.equal(screenSmallRunWarning(30,50,[{quantity:30}]),true);
});

test('Per-print editor materializes legacy detail settings without changing other prints',async()=>{
  const {assignPrintApplications,materializePrintApplications,updatePrintApplicationMarker}=await import('../../web/src/screenPrintingClient');
  const {layerApplication}=await import('../../shared/printApplications');
  type Layer=import('../../shared/types').Layer;
  type Project=import('../../shared/types').Project;
  const layer=(id:string,pieceId:string):Layer=>({id,pieceId,type:'text',text:id,cx:110,cy:90,width:40,height:30,rotation:10,visible:true,color:'#aa0000'});
  const state:Pick<Project,'technique'|'screenPrinting'|'layers'>={technique:'Шелкография',screenPrinting:{pieces:{front:{technology:'plastisol',effects:['foil']},back:{technology:'water'}}},layers:[layer('a','front'),layer('b','front'),layer('c','back')]};
  const geometry=structuredClone(state.layers);
  // Only print A moves to DTF. Neither the neighboring print nor geometry moves.
  assignPrintApplications(state,new Map([[0,{technique:'dtf'}]]));
  assert.deepEqual(layerApplication(state,state.layers[0]),{technique:'dtf'});
  assert.deepEqual(layerApplication(state,state.layers[1]),{technique:'screen',technology:'plastisol',effects:['foil']});
  assert.deepEqual(layerApplication(state,state.layers[2]),{technique:'screen',technology:'water',effects:[]});
  assert.equal(state.technique,'Шелкография');
  assert.deepEqual(state.screenPrinting,{});
  assert.deepEqual(state.layers.map(({application,...l})=>l),geometry);
  // New uploads are independently DTF, even on a previously screen-only project.
  materializePrintApplications(state);
  state.layers.push({...layer('new','front'),application:{technique:'dtf'}});
  updatePrintApplicationMarker(state);
  assert.deepEqual(layerApplication(state,state.layers[3]),{technique:'dtf'});
  assignPrintApplications(state,new Map([[1,{technique:'dtf'}],[2,{technique:'dtf'}]]));
  assert.equal(state.screenPrinting,undefined);
  assert.notEqual(state.technique,'Шелкография');
  assert.ok(state.layers.every(l=>l.application?.technique==='dtf'));
});

test('Mixed per-print selections survive multi-order state and hard overlap disables checkout',async()=>{
  const {MultiOrderSession,lineFromResponse,lineProblem}=await import('../../web/src/multiOrderState');
  const {MIXED_APPLICATION_OVERLAP}=await import('../../shared/printApplications');
  type Product=import('../../shared/types').Product;
  type Project=import('../../shared/types').Project;
  const p={id:'shirt',name:'Shirt',status:'published',version:1,patternId:'',pieces:[],colors:[],sizes:[{name:'M',scale:1}],techniques:['ДТФ-печать'],fabric:'',createdAt:'',updatedAt:'',screenPrinting:{enabled:true}} as Product;
  const layer=(id:string,application:import('../../shared/types').PrintApplication):import('../../shared/types').Layer=>({id,pieceId:'front',type:'text',text:'red',cx:10,cy:10,width:20,height:30,rotation:0,visible:true,application});
  const pr={id:'test',productId:p.id,productVersion:1,color:'#ffffff',size:'M',technique:'Шелкография',quantity:55,createdAt:'',updatedAt:'',screenPrinting:{},layers:[layer('a',{technique:'screen',technology:'plastisol',effects:['foil']}),layer('b',{technique:'dtf'})]} as Project;
  const group:import('../../shared/screenPricing').ScreenGroupPlan={size:'M',pieceId:'front',label:'front',layerIds:['a'],layerIndices:[0],quantity:55,x0:10,y0:10,x1:30,y1:40,members:[],widthMm:20,heightMm:30,formatId:'a4',technology:'plastisol',effects:[],hasVisibleArtwork:true,analysis:{status:'ok',inks:[]}};
  const dtf={size:'M',pieceId:'front',label:'front',layerIds:['b'],layerIndices:[1],x0:10,y0:10,x1:30,y1:40};
  const price={price:null,problems:[],warnings:[],screenGroups:[group],dtfGroups:[dtf]} as import('../../shared/types').PriceResponse;
  const line=lineFromResponse({id:'a',product:p,project:pr,price});
  assert.equal(lineProblem(line),undefined);
  const old=structuredClone(line.state.layers);
  const session=new MultiOrderSession([line],line.id,()=>{});
  await session.flush(async(_id,request)=>{
    assert.deepEqual(request.items[0].project.layers,old);
    return {id:'draft',revision:1,items:[{id:line.id,product:p,project:{...pr,...request.items[0].project,colorwayCustomHex:request.items[0].project.colorwayCustomHex??undefined},price}],totals:{quantity:55,knownTotal:0,knownPrintTotal:0,knownGarmentTotal:0,total:null,unpricedItems:1}};
  });
  assert.deepEqual(line.state.layers,old);
  line.price={...price,dtfGroups:[]};
  assert.match(lineProblem(line)!,/ДТФ/);
  line.price={...price,screenGroups:[group,{...group,layerIds:['absent'],hasVisibleArtwork:false}]};
  assert.match(lineProblem(line)!,/Дождитесь проверки/);
  line.price={...price,problems:['M · '+MIXED_APPLICATION_OVERLAP]};
  assert.match(lineProblem(line)!,/перекрываются/);
  line.state.layers[0].visible=false;
  line.price={...price,problems:[],screenGroups:[]};
  assert.equal(lineProblem(line),undefined); // a hidden screen print must not block visible DTF.
});

test('foil is one effect UI family; switching colors replaces only the selected variant ID',async()=>{
  const {screenEffectDisplayGroups,chooseScreenEffectVariant,screenEffectProblem}=await import('../../web/src/screenPrintingClient');
  type Effect=import('../../web/src/screenPrintingClient').ScreenPublicEffect;
  const effects:Effect[]=[
    {id:'puff',label:'Пафф',enabled:true},
    {id:'foil',label:'Фольга · Золото',familyId:'foil',familyName:'Фольга',variantName:'Золото',enabled:true},
    {id:'foil-silver',label:'Фольга · Серебро',familyId:'foil',familyName:'Фольга',variantName:'Серебро',enabled:true,technologies:['plastisol']},
    {id:'glow',label:'Люминофор',enabled:true},
    {id:'foil-bronze',label:'Фольга · Бронза',familyId:'foil',familyName:'Фольга',variantName:'Бронза',enabled:true,incompatibleWith:['puff']},
    {id:'foil-disabled',label:'Старая фольга',familyId:'foil',familyName:'Фольга',variantName:'Старая',enabled:false}
  ];
  const grouped=screenEffectDisplayGroups(effects,['foil']);
  assert.deepEqual(grouped.map(g=>g.kind==='family'?g.id:g.effect.id),['puff','foil','glow']);
  const family=grouped.find(g=>g.kind==='family');
  assert.ok(family&&family.kind==='family');
  assert.deepEqual(family.variants.map(v=>v.id),['foil','foil-silver','foil-bronze']);
  const original=['foil','puff'];
  assert.deepEqual(chooseScreenEffectVariant(effects,original,'plastisol','foil','foil-silver'),{ok:true,effects:['foil-silver','puff']});
  assert.deepEqual(original,['foil','puff']);
  assert.deepEqual(chooseScreenEffectVariant(effects,original,'plastisol','foil','foil'),{ok:true,effects:['foil','puff']});
  const badInk=chooseScreenEffectVariant(effects,original,'water','foil','foil-silver');
  assert.equal(badInk.ok,false);
  const conflict=chooseScreenEffectVariant(effects,original,'plastisol','foil','foil-bronze');
  assert.equal(conflict.ok,false);
  assert.match(screenEffectProblem(effects,'foil','plastisol',['foil','foil-silver'])!,/один/);
  assert.deepEqual(chooseScreenEffectVariant(effects,['puff','foil','foil-silver'],'plastisol','foil','foil-silver'),{ok:true,effects:['foil-silver','puff']});
  assert.deepEqual(chooseScreenEffectVariant(effects,['puff','foil','foil-silver'],'plastisol','foil'),{ok:true,effects:['puff']});
  const historic=screenEffectDisplayGroups(effects,['foil-disabled']).find(g=>g.kind==='family');
  assert.ok(historic&&historic.kind==='family'&&historic.variants.some(v=>v.id==='foil-disabled'&&!v.enabled));
});

test('legacy foil IDs are grouped even without public family metadata',async()=>{
  const {screenEffectDisplayGroups,chooseScreenEffectVariant}=await import('../../web/src/screenPrintingClient');
  const effects=[{id:'foil',label:'Фольга · золото',enabled:true},{id:'foil-silver',label:'Фольга · серебро',enabled:true}];
  const grouped=screenEffectDisplayGroups(effects,['foil-silver']);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].kind,'family');
  assert.deepEqual(chooseScreenEffectVariant(effects,['foil-silver','glow'],'plastisol','foil','foil'),{ok:true,effects:['foil','glow']});
  // The missing catalog must not discard a historical selection.
  const unknown=screenEffectDisplayGroups([],['foil-silver']);
  assert.equal(unknown[0].kind,'family');
  assert.deepEqual(chooseScreenEffectVariant([],['foil-silver','glow'],'plastisol','foil'),{ok:true,effects:['glow']});
});

test('Рекомендация ДТФ по лимиту использует только актуальную группу видимых принтов',async()=>{
  const {screenFormLimitGroup}=await import('../../web/src/screenPrintingClient');
  type Layer=import('../../shared/types').Layer;
  type Group=import('../../shared/screenPricing').ScreenGroupPlan;
  const layer=(id:string):Layer=>({id,pieceId:'front',type:'text',text:id,cx:110,cy:90,width:40,height:30,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}});
  const state={technique:'Шелкография',layers:[layer('a'),layer('b'),layer('c')]};
  const group=(i:number,forms:number):Group=>({size:'M',pieceId:'front',label:'Перед',layerIds:[state.layers[i].id],layerIndices:[i],quantity:100,x0:10,y0:10,x1:30,y1:40,members:[],widthMm:20,heightMm:30,technology:'plastisol',effects:[],hasVisibleArtwork:true,formLimit:{estimatedForms:forms,maxForms:6,atLeast:false}});
  const a=group(0,7),b=group(1,9),c=group(2,6);
  assert.equal(screenFormLimitGroup([a,b,c],state,6),b);
  assert.equal(screenFormLimitGroup([a,b,c],state,6,'a'),a);
  assert.equal(screenFormLimitGroup([a,b,c],state,6,'c'),b);
  assert.equal(screenFormLimitGroup([c],state,6),undefined);
  assert.equal(screenFormLimitGroup([a,b],state,5),undefined);
  assert.equal(screenFormLimitGroup(undefined,state,6),undefined);
  state.layers[1].visible=false;
  assert.equal(screenFormLimitGroup([a,b],state,6),a);
  state.layers[0].application={technique:'dtf'};
  assert.equal(screenFormLimitGroup([a,b],state,6),undefined);
  state.layers[0].application={technique:'screen',technology:'plastisol'};
  state.layers[0].id='changed';
  assert.equal(screenFormLimitGroup([a],state,6),undefined);
});

test('ДТФ: фото и лимит форм рекомендуют только для подтверждённого актуального принта, при любом положительном тираже',async()=>{
  const {screenDtfReviewGroup,screenFormLimitGroup,screenPhotoReviewGroup}=await import('../../web/src/screenPrintingClient');
  type Layer=import('../../shared/types').Layer;
  type Group=import('../../shared/screenPricing').ScreenGroupPlan;
  const layer=(id:string):Layer=>({id,pieceId:'front',type:'text',text:id,cx:110,cy:90,width:40,height:30,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}});
  const state={technique:'Шелкография',layers:[layer('photo'),layer('over'),layer('manual')]};
  const group=(i:number,qty:number):Group=>({size:'M',pieceId:'front',label:'Перед',layerIds:[state.layers[i].id],layerIndices:[i],quantity:qty,x0:10,y0:10,x1:30,y1:40,members:[],widthMm:20,heightMm:30,technology:'plastisol',effects:[],hasVisibleArtwork:true});
  for(const qty of [1,49,50,51,1000]){
    const photo={...group(0,qty),analysis:{status:'manual' as const,inks:[],reviewCodes:['photo' as const]}};
    const over={...group(1,qty),formLimit:{estimatedForms:8,maxForms:6,atLeast:false}};
    const manual={...group(2,qty),analysis:{status:'manual' as const,inks:[],reviewCodes:['book' as const]}};
    assert.deepEqual(screenDtfReviewGroup([photo,over,manual],state,6),{group:photo,reason:'photo'});
    assert.deepEqual(screenDtfReviewGroup([photo,over,manual],state,6,'over'),{group:over,reason:'form-limit'});
    assert.deepEqual(screenDtfReviewGroup([photo,over,manual],state,6,'photo'),{group:photo,reason:'photo'});
    assert.equal(screenDtfReviewGroup([manual],state,6),undefined);
    // Even if an obsolete estimate accompanies a photo, do not show it as
    // a known physical limit, or claim that the displayed colors are enough.
    assert.equal(screenFormLimitGroup([{...photo,formLimit:over.formLimit}],state,6),undefined);
  }
  const photo:Group={...group(0,60),analysis:{status:'manual',inks:[],reviewCodes:['photo']}};
  assert.equal(screenPhotoReviewGroup([{...photo,quantity:0}],state),undefined);
  assert.equal(screenPhotoReviewGroup([{...photo,hasVisibleArtwork:false}],state),undefined);
  assert.equal(screenPhotoReviewGroup([{...photo,hasVisibleArtwork:undefined}],state),undefined);
  assert.equal(screenPhotoReviewGroup([{...photo,pieceId:'back'}],state),undefined);
  assert.equal(screenPhotoReviewGroup([{...photo,technology:'water'}],state),undefined);
  assert.equal(screenPhotoReviewGroup([{...photo,layerIndices:[0,0],layerIds:['photo','photo']}],state),undefined);
  assert.equal(screenPhotoReviewGroup([{...photo,layerIndices:[0,1]}],state),undefined);
  state.layers[0].visible=false;
  assert.equal(screenPhotoReviewGroup([photo],state),undefined);
  state.layers[0].visible=true;state.layers[0].application={technique:'dtf'};
  assert.equal(screenPhotoReviewGroup([photo],state),undefined);
  state.layers[0].application={technique:'screen',technology:'plastisol'};state.layers[0].id='changed';
  assert.equal(screenPhotoReviewGroup([photo],state),undefined);
});

test('ДТФ: сложное цветоделение с числом ориентиров выше лимита без фиктивного числа форм',async()=>{
  const {screenDtfReviewGroup,screenFormLimitGroup}=await import('../../web/src/screenPrintingClient');
  type Layer=import('../../shared/types').Layer;
  type Group=import('../../shared/screenPricing').ScreenGroupPlan;
  type Analysis=import('../../shared/screenAnalysis').ScreenAnalysis;
  type Ink=import('../../shared/screenAnalysis').ScreenInk;
  const ink=(i:number):Ink=>({role:'ink',sourceHex:'#'+(0x102030+i*0x010503).toString(16).padStart(6,'0'),hex:'#102030',name:'Ориентир '+i,coverage:1,deltaE:null,matchPercent:null});
  const underbase:Ink={...ink(20),role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',whiteArtwork:{sourceHex:'#ffffff',coverage:15}};
  const layer=(id:string):Layer=>({id,pieceId:'front',type:'text',text:id,cx:110,cy:90,width:40,height:30,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}});
  const state={technique:'Шелкография',layers:[layer('complex'),layer('photo'),layer('over')]};
  const group=(i:number,qty:number):Group=>({size:'M',pieceId:'front',label:'Перед',layerIds:[state.layers[i].id],layerIndices:[i],quantity:qty,x0:10,y0:10,x1:30,y1:40,members:[],widthMm:20,heightMm:30,technology:'plastisol',effects:[],hasVisibleArtwork:true});
  const complex=(inks:Ink[],qty=100,codes:Analysis['reviewCodes']=['complex']):Group=>({...group(0,qty),analysis:{status:'manual',inks,reviewCodes:codes,formCountsUnconfirmed:true}});
  const six=Array.from({length:6},(_,i)=>ink(i)),seven=[...six,ink(6)];
  for(const qty of [1,49,50,51,1000]){
    const high=complex(seven,qty),exact=complex(six,qty);
    assert.deepEqual(screenDtfReviewGroup([high],state,6),{group:high,reason:'complex-references'});
    assert.equal(screenDtfReviewGroup([exact],state,6),undefined);
    assert.equal(screenDtfReviewGroup([high],state,7),undefined);
    const colored=complex([...six,underbase],qty),coloredSix=complex([...six.slice(0,5),underbase],qty);
    assert.deepEqual(screenDtfReviewGroup([colored],state,6),{group:colored,reason:'complex-references'});
    // White artwork on the same underbase row is not a second candidate.
    assert.equal(screenDtfReviewGroup([coloredSix],state,6),undefined);
  }
  const high=complex(seven),stale={...high,formLimit:{estimatedForms:20,maxForms:6,atLeast:false}};
  assert.equal(screenFormLimitGroup([stale],state,6),undefined);
  assert.deepEqual(screenDtfReviewGroup([stale],state,6),{group:stale,reason:'complex-references'});
  for(const codes of [['book'],['fabric'],['technology'],['alpha'],['invalid'],['form-limit'],[]] as Analysis['reviewCodes'][]){
    assert.equal(screenDtfReviewGroup([complex(seven,100,codes)],state,6),undefined);
  }
  assert.equal(screenDtfReviewGroup([{...high,analysis:{...high.analysis!,formCountsUnconfirmed:undefined}}],state,6),undefined);
  assert.equal(screenDtfReviewGroup([{...high,analysis:{...high.analysis!,status:'ok'}}],state,6),undefined);
  assert.equal(screenDtfReviewGroup([{...high,quantity:0}],state,6),undefined);
  assert.equal(screenDtfReviewGroup([{...high,hasVisibleArtwork:false}],state,6),undefined);
  assert.equal(screenDtfReviewGroup([{...high,pieceId:'back'}],state,6),undefined);
  state.layers[0].visible=false;
  assert.equal(screenDtfReviewGroup([high],state,6),undefined);
  state.layers[0].visible=true;state.layers[0].application={technique:'dtf'};
  assert.equal(screenDtfReviewGroup([high],state,6),undefined);
  state.layers[0].application={technique:'screen',technology:'plastisol'};
  const photo:Group={...group(1,100),analysis:{status:'manual',inks:seven,reviewCodes:['complex','photo'],formCountsUnconfirmed:true}};
  const over:Group={...group(2,100),formLimit:{estimatedForms:8,maxForms:6,atLeast:false}};
  assert.deepEqual(screenDtfReviewGroup([high,photo,over],state,6),{group:photo,reason:'photo'});
  assert.deepEqual(screenDtfReviewGroup([high,over],state,6),{group:over,reason:'form-limit'});
  assert.deepEqual(screenDtfReviewGroup([high,photo,over],state,6,'complex'),{group:high,reason:'complex-references'});
  assert.deepEqual(screenDtfReviewGroup([high,photo,over],state,6,'photo'),{group:photo,reason:'photo'});
  assert.deepEqual(screenDtfReviewGroup([high,photo,over],state,6,'over'),{group:over,reason:'form-limit'});
});

test('Временный сбой анализа допускает повтор актуальной цены, но не заявляет формы и не разрешает оформить неподтверждённое нанесение',async()=>{
  const {screenAnalysisRetryGroup,screenGroupsReady,screenDtfReviewGroup}=await import('../../web/src/screenPrintingClient');
  type Layer=import('../../shared/types').Layer;
  type Group=import('../../shared/screenPricing').ScreenGroupPlan;
  const layer:Layer={id:'retry',pieceId:'front',type:'text',text:'Retry',cx:110,cy:90,width:40,height:30,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
  const state={technique:'Шелкография',layers:[layer]};
  const group:Group={size:'M',pieceId:'front',label:'Перед',layerIds:['retry'],layerIndices:[0],quantity:100,x0:10,y0:10,x1:30,y1:40,members:[],widthMm:20,heightMm:30,technology:'plastisol',effects:[],formatId:'a4',
    analysis:{status:'manual',inks:[],workerUnavailable:true,reason:'Сбой анализа'}};
  assert.equal(screenAnalysisRetryGroup([group],state),group);
  assert.equal(screenGroupsReady([group],['M'],true),false);
  assert.equal(screenDtfReviewGroup([group],state,6),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,hasVisibleArtwork:true}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,hasVisibleArtwork:false}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,quantity:0}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,pieceId:'other'}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,layerIds:['stale']}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,technology:'water'}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,analysis:{status:'manual',inks:[],reviewCodes:['complex'],formCountsUnconfirmed:true}}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,analysis:{status:'manual',inks:[],reviewCodes:['book']}}],state),undefined);
  assert.equal(screenAnalysisRetryGroup([{...group,analysis:{status:'manual',inks:[],reason:'Превышен допустимый размер'}}],state),undefined);
  const review={...group,hasVisibleArtwork:true,analysis:{status:'manual' as const,inks:[],reviewCodes:['photo' as const],formCountsUnconfirmed:true as const}};
  assert.equal(screenAnalysisRetryGroup([review],state),undefined);
  assert.equal(screenGroupsReady([review],['M'],true),true);
  assert.deepEqual(screenDtfReviewGroup([review],state,6),{group:review,reason:'photo'});
  layer.visible=false;assert.equal(screenAnalysisRetryGroup([group],state),undefined);
  layer.visible=true;layer.application={technique:'dtf'};assert.equal(screenAnalysisRetryGroup([group],state),undefined);
});
