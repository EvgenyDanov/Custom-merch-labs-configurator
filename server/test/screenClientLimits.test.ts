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
    return {id:'draft',revision:1,totals:{quantity:165,knownTotal:0,knownPrintTotal:0,knownGarmentTotal:0,total:null,unpricedItems:3},items:request.items.map(l=>({id:l.id,product:p,project:{...pr,...l.project},price:l.id==='d'?d.price!:price}))};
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
