import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultScreenSettings, effectCompatibility, parseScreenSettings, SCREEN_NAME } from '../../shared/screenSettings';
import { calcScreenOrder, planScreenGroups, screenFormat, screenFitsEquipment, screenTariff, nearestScreenTier, screenHoodie, type ScreenOrderInput, type ScreenGroupPlanning } from '../../shared/screenPricing';
import type { Layer, Piece, Product, Project } from '../../shared/types';
import type { ScreenAnalysis, ScreenInk } from '../../shared/screenAnalysis';
import { DEFAULT_PRICING } from '../lib/defaultPricing';

const piece=(id='front',name='Перед',over:Partial<Piece>={}):Piece=>({id,name,side:'front',glbKey:id,contour:[[0,0],[1000,0],[1000,900],[0,900]],width:1000,height:900,...over});
const product=(over:Partial<Product>={}):Product=>({id:'product',name:'Футболка',status:'published',version:1,patternId:'pattern',pieces:[piece()],colors:[{name:'Белый',hex:'#ffffff',dark:false}],sizes:[{name:'M',scale:1}],techniques:[SCREEN_NAME],fabric:'Футболка, хлопок',createdAt:'',updatedAt:'',screenPrinting:{enabled:true,hoodie:false},...over});
const layer=(id='a',cx=150,cy=250,width=200,height=300,over:Partial<Layer>={}):Layer=>({id,pieceId:'front',type:'text',text:'Test',color:'#000000',cx,cy,width,height,rotation:0,visible:true,...over});
const project=(layers:Layer[]=[layer()],over:Partial<Project>={}):Project=>({id:'project',productId:'product',productVersion:1,color:'#ffffff',size:'M',technique:SCREEN_NAME,quantity:50,layers,createdAt:'',updatedAt:'',...over});
const ink=(over:Partial<ScreenInk>={}):ScreenInk=>({role:'ink',sourceHex:'#000000',hex:'#000000',name:'Test black',deltaE:0,matchPercent:100,coverage:100,...over});
const base=ink({role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',name:'Белая подложка',deltaE:null,matchPercent:null});
const analysis=(...inks:ScreenInk[]):ScreenAnalysis=>({status:'ok',inks});
const settings=()=>({...defaultScreenSettings(),enabled:true,book:[{name:'Test black',hex:'#000000'},{name:'Test white',hex:'#ffffff'}]});
function input(id:string,qty:number,key:string|undefined,prod=product(),pr=project([layer()],{quantity:qty}),colors=analysis(ink())):ScreenOrderInput {
  const planning=planScreenGroups(prod,pr,settings());
  planning.groups.forEach(g=>{g.analysis=colors;g.designKey=key;});
  return {id,product:prod,project:pr,planning};
}
const quote=(...items:ScreenOrderInput[])=>calcScreenOrder(items,DEFAULT_PRICING,settings());

test('Шелкография: строгие независимые настройки, все 126 ставок Tilda, без книги по умолчанию',()=>{
  const cfg=defaultScreenSettings();
  assert.equal(cfg.enabled,false);assert.equal(cfg.book.length,0);assert.equal(cfg.maxForms,6);
  assert.equal(cfg.formats.reduce((n,f)=>n+f.rates.flat().length,0),126);
  assert.deepEqual(cfg.formats[1].rates[3],[185,146,108,99,89,77,67]);
  assert.deepEqual(parseScreenSettings(cfg),{ok:true,settings:cfg});
  const bad=[{...cfg,quantityTiers:[50,50]},{...cfg,maxForms:7},{...cfg,book:[{name:'Test',hex:'bogus'}]},{...cfg,book:[{name:'Test',hex:'#000000'},{name:'test',hex:'#ffffff'}]},{...cfg,equipment:{widthMm:-1,heightMm:480}},{...cfg,form:undefined,formats:[{...cfg.formats[0],rates:[[NaN]]},...cfg.formats.slice(1)]}];
  for(const item of bad)assert.equal(parseScreenSettings(item).ok,false);
});
test('Шелкография: контрольные расчёты и границы ближайшего тарифа, как в Tilda',()=>{
  const cfg=settings();
  const checks:[[number,number,number],...Array<[number,number,number]>]=[[49,1,11550],[50,1,4600],[51,1,4677],[75,1,6525],[76,1,4626],[100,2,8700],[100,3,13050]];
  for(const [quantity,forms,total] of checks){
    const r=screenTariff(cfg,{widthMm:210,heightMm:300,quantity,forms,technology:'plastisol'});
    assert.ok(r.ok);assert.equal(r.total,total);
  }
  assert.deepEqual([1,75,76,150,151,250,251,400,401,750,751,2000,2001].map(q=>nearestScreenTier(q,cfg.quantityTiers)),[0,0,1,1,2,2,3,3,4,4,5,5,6]);
});
test('Шелкография: тарифицируем А4 в обеих ориентациях, оси максимума не переставляем',()=>{
  const cfg=settings();
  assert.equal(screenFormat(cfg,210,300)?.id,'a4');assert.equal(screenFormat(cfg,300,210)?.id,'a4');
  assert.equal(screenFormat(cfg,280,410)?.id,'a3');assert.equal(screenFormat(cfg,280,415)?.id,'max');
  assert.equal(screenFitsEquipment(cfg,380,480),true);assert.equal(screenFitsEquipment(cfg,480,380),false);
  assert.equal(screenFormat(cfg,480,380),undefined);
  const same=planScreenGroups(product(),project([layer('turned',250,350,480,380,{rotation:90})]),cfg);
  assert.deepEqual(same.problems,[]);assert.equal(same.groups[0].formatId,'max');
  const bad=planScreenGroups(product(),project([layer('turned',250,350,380,480,{rotation:90})]),cfg);
  assert.ok(bad.problems.length);assert.equal(bad.groups[0].formatId,undefined);
  // Обрезка зоной не позволяет обойти ограничение размеров необрезанного слоя.
  const clipped=planScreenGroups(product({pieces:[piece('front','Перед',{width:400,height:500,contour:[[0,0],[400,0],[400,500],[0,500]]})]}),project([layer('clip',180,250,400,400)],{safeMarginMm:20}),cfg);
  assert.ok(clipped.groups[0].widthMm<=380);assert.match(clipped.problems.join(),/габариты оборудования/);
});
test('Шелкография: общая композиция только на одной детали и без перемещения принтов',()=>{
  const cfg=settings(),p=product({pieces:[piece(),piece('back','Спинка'),piece('off','Кант',{printable:false})]});
  const res=planScreenGroups(p,project([
    layer('a',150,150,200,140),layer('b',150,300,200,140),layer('far',700,700,150,150),layer('back',150,200,50,50,{pieceId:'back'}),
    layer('hidden',150,150,80,80,{visible:false}),layer('disabled',150,150,100,100,{pieceId:'off'}),
  ]),cfg);
  assert.deepEqual(res.problems,[]);assert.deepEqual(res.groups.map(g=>g.layerIndices),[[0,1],[2],[3]]);
  assert.equal(res.groups[0].widthMm,200);assert.equal(res.groups[0].heightMm,290);assert.equal(res.groups[0].formatId,'a4');
  assert.equal(res.warnings.length,1);
  const overlap=planScreenGroups(p,project([layer('same',250,300,200,300),layer('same',280,350,200,200),layer('same',250,350,30,30)]),cfg);
  assert.deepEqual(overlap.groups[0].layerIndices,[0,1,2]);assert.equal(overlap.groups[0].formatId,'a3');
});
test('Шелкография: обрезка соответствует плану и полностью скрытые слои не входят',()=>{
  const cfg=settings(),p=product({pieces:[piece('front','Перед',{width:500,height:500,contour:[[0,0],[500,0],[500,500],[0,500]]})]});
  const res=planScreenGroups(p,project([layer('clip',100,200,210,300),layer('hidden',2,380,4,50)],{safeMarginMm:10}),cfg);
  assert.deepEqual(res.groups[0].layerIndices,[0]);assert.equal(res.groups[0].widthMm,195);assert.match(res.warnings.join(),/полностью скрыт/);
});
test('Шелкография: совпавшие точные формы на размерах делят подготовку один раз',()=>{
  const p=product({pieces:[piece('front','Перед',{width:400,height:600,contour:[[0,0],[400,0],[400,600],[0,600]]})],sizes:[{name:'M',scale:1,widthCm:40,lengthCm:60},{name:'L',scale:1,widthCm:50,lengthCm:65}]});
  const line=input('one',55,'same',p,project([layer('art',200,300,200,300)],{quantity:55,sizeQuantities:{M:30,L:25}}));
  assert.deepEqual(line.planning.groups.map(g=>[g.size,g.quantity,g.widthMm,g.heightMm]),[['M',30,200,300],['L',25,200,300]]);
  const result=quote(line).get('one')!;
  assert.equal(result.price?.printTotal,77*55+750);assert.equal(result.price?.lines.length,2);
  assert.equal(result.price?.lines.reduce((n,l)=>n+l.setupRub,0),750);
  assert.ok(result.screenGroups?.every(g=>g.sharedRunQty===55));
});
test('Шелкография: 30+25 идентичных, наценка свитшота только на его долю; разные формы не суммируются',()=>{
  const tee=input('tee',30,'same',product({garmentRates:[500,450,400,350]}));
  const hoodie=input('hoodie',25,'same',product({name:'Свитшот',fabric:'Толстовка',screenPrinting:{enabled:true,hoodie:false},garmentRates:[1000,950,900,850]}));
  const result=quote(tee,hoodie),a=result.get('tee')!,b=result.get('hoodie')!;
  const expected=Math.round((77*(30+25*1.5)+750*(30+25*1.5)/55)*100)/100;
  assert.equal(Math.round((a.price!.printTotal!+b.price!.printTotal!)*100)/100,expected);
  assert.equal(a.price?.garmentTotal,30*450);assert.equal(b.price?.garmentTotal,25*1000);
  assert.equal(a.screenGroups?.[0].sharedRunQty,55);assert.equal(b.screenGroups?.[0].sharedRunQty,55);
  const independent=quote(tee,input('hoodie',25,'different',hoodie.product));
  assert.equal(independent.get('tee')?.price?.printTotal,11550);
  assert.equal(independent.get('hoodie')?.price?.printTotal,11550);
  const keyless=quote(input('a',30,undefined),input('b',25,undefined));
  assert.equal(keyless.get('a')?.screenGroups?.[0].sharedRunQty,30);
  assert.equal(keyless.get('b')?.screenGroups?.[0].sharedRunQty,25);
});
test('Шелкография: ткань определяет наценку независимо от старого флага или названия изделия',()=>{
  assert.equal(screenHoodie(product({name:'Свитшот',fabric:'Футболка, хлопок',screenPrinting:{enabled:true,hoodie:true}})),false);
  assert.equal(screenHoodie(product({name:'Тестовая одежда',fabric:'Толстовка',screenPrinting:{enabled:true,hoodie:false}})),true);
  assert.equal(screenHoodie(product({fabric:'Толстовка',screenPrinting:{enabled:true}})),true);
  assert.equal(screenHoodie(product({fabric:'Футер трёхнитка',screenPrinting:{enabled:true}})),true);
  assert.equal(screenHoodie(product({productMode:'flat',fabric:'Толстовка',screenPrinting:{enabled:true,hoodie:true}})),false);
  const shirt=input('shirt',50,'same',product({screenPrinting:{enabled:true,hoodie:true}}));
  const hood=input('hood',50,'different',product({fabric:'Толстовка',screenPrinting:{enabled:true,hoodie:false}}));
  const result=calcScreenOrder([shirt,hood],DEFAULT_PRICING,{...settings(),enabled:false});
  assert.equal(result.get('shirt')?.price?.printTotal,4600);
  assert.equal(result.get('hood')?.price?.printTotal,6900);
  const notOpted=input('not-opted',50,'same',product({screenPrinting:undefined}));
  assert.equal(quote(notOpted).get('not-opted')?.price,null);
});
test('Шелкография: доплата за минимальный заказ учитывается ровно один раз на общий комплект',()=>{
  const a=input('a',20,'same'),b=input('b',20,'same');
  const result=quote(a,b),g=[result.get('a')!,result.get('b')!];
  assert.equal(g.reduce((n,r)=>n+r.price!.printTotal!,0),11550);
  assert.equal(g.reduce((n,r)=>n+r.screenGroups![0].setupRub!,0),750);
  assert.equal(g.reduce((n,r)=>n+r.screenGroups![0].minimumAdjustmentRub!,0),11550-(77*40+750));
});
test('Шелкография: подложка — физическая форма, условный тарифный цвет не обязан быть формой',()=>{
  const cfg=settings();
  const c=analysis(...Array.from({length:6},(_,i)=>ink({name:'Ink '+i})),base);
  const line=input('colored',100,'same',product(),project([layer()],{color:'#0000ff',quantity:100}),c);
  assert.equal(quote(line).get('colored')?.price,null);
  const five=analysis(...Array.from({length:5},(_,i)=>ink({name:'Ink '+i})),base);
  const accepted=quote(input('colored',100,'same',product(),project([layer()],{color:'#0000ff',quantity:100}),five)).get('colored')!;
  assert.equal(accepted.screenGroups?.[0].forms,6);assert.equal(accepted.price?.printTotal,183*100+750*6);
  const noBase=quote(input('colored',100,'same',product(),project([layer()],{color:'#0000ff',quantity:100}),analysis(ink()))).get('colored')!;
  assert.equal(noBase.price,null);assert.match(noBase.problems.join(),/подложки/);
  cfg.technologies[1].autoQuote=true;
  cfg.effects[0].autoQuote=true;cfg.effects[1].autoQuote=true;
  const effect=screenTariff(cfg,{widthMm:210,heightMm:300,quantity:100,forms:4,technology:'water',effects:['puff','glitter']});
  assert.ok(effect.ok);assert.equal(effect.physicalForms,4);assert.equal(effect.tariffColors,6);assert.equal(effect.setupRub,3000);
});
test('Шелкография: отсутствующая книга, неизвестный эффект, неопределённые цвета — без ложной цены',()=>{
  const item=input('a',50,'same'),cfg=settings();cfg.book=[];
  assert.equal(calcScreenOrder([item],DEFAULT_PRICING,cfg).get('a')?.price,null);
  const manual=input('manual',25,'same',product(),project([layer()],{quantity:25}),{status:'manual',inks:[],reason:'Нужна проверка макета'});
  const result=quote(input('a',30,'same'),manual);
  assert.equal(result.get('manual')?.price,null);assert.equal(result.get('a')?.screenGroups?.[0].sharedRunQty,30);
  const effect=input('e',50,'same');effect.planning.groups[0].effects=['puff'];
  assert.equal(quote(effect).get('e')?.price,null);
  const water=input('w',50,'same');water.planning.groups[0].technology='water';
  assert.equal(quote(water).get('w')?.price,null);
});

test('Шелкография: альтернативный план разделяет только неперекрывающиеся композиции',()=>{
  const pr=project([layer('first',150,150,180,120),layer('overlap',170,170,80,40),layer('separate',150,300,180,120)]);
  assert.deepEqual(planScreenGroups(product(),pr,settings()).groups.map(g=>g.layerIndices),[[0,1,2]]);
  assert.deepEqual(planScreenGroups(product(),pr,settings(),{mergeNearby:false}).groups.map(g=>g.layerIndices),[[0,1],[2]]);
});


test('Шелкография: совместимость эффектов с краской и друг с другом, старые настройки нормализуются',()=>{
  const cfg=settings();
  cfg.effects[0].autoQuote=true;cfg.effects[1].autoQuote=true;
  cfg.effects[0].technologies=['plastisol'];cfg.effects[0].incompatibleWith=['glitter'];
  cfg.technologies[1].autoQuote=true;
  assert.match(effectCompatibility(cfg,'water',['puff'])??'',/несовместим/);
  assert.match(effectCompatibility(cfg,'plastisol',['glitter','puff'])??'',/несовместим/);
  assert.match(effectCompatibility(cfg,'plastisol',['puff','glitter'])??'',/несовместим/);
  assert.equal(effectCompatibility(cfg,'plastisol',['puff']),undefined);
  const q=(technology:'plastisol'|'water',effects:string[])=>screenTariff(cfg,{widthMm:210,heightMm:300,quantity:50,forms:2,technology,effects});
  assert.equal(q('plastisol',['puff']).ok,true);
  assert.equal(q('plastisol',['puff','glitter']).ok,false);
  assert.equal(q('water',['puff']).ok,false);
  assert.equal(effectCompatibility(cfg,'plastisol',['not-found'])?.includes('недоступен'),true);
  cfg.effects[1].enabled=false;
  assert.equal(parseScreenSettings(cfg).ok,true); // conflict stays while temporarily disabled
  assert.equal(effectCompatibility(cfg,'plastisol',['glitter'])?.includes('недоступен'),true);
  for(const fields of [{technologies:[]},{technologies:['plastisol','plastisol']},{technologies:['unknown']},{incompatibleWith:['puff']},{incompatibleWith:['ghost']},{incompatibleWith:['glitter','glitter']}]){
    const broken={...cfg,effects:[{...cfg.effects[0],...fields},...cfg.effects.slice(1)]};
    assert.equal(parseScreenSettings(broken).ok,false);
  }
  const legacy={...cfg,effects:cfg.effects.map(({technologies:_,incompatibleWith:__,...e})=>e)};
  const parsed=parseScreenSettings(legacy);assert.ok(parsed.ok);
  assert.deepEqual(parsed.settings.effects[0].technologies,['plastisol','water','discharge']);
  assert.deepEqual(parsed.settings.effects[0].incompatibleWith,[]);
});

test('Индивидуальные нанесения: независимые тарифы, оригинальные индексы и заготовка ровно один раз',()=>{
  const p=product({garmentRates:[500,450,400,350]});
  const pr=project([
    layer('duplicate',700,700,100,150,{application:{technique:'dtf'}}),
    layer('hidden',700,700,80,80,{visible:false,application:{technique:'screen',technology:'plastisol'}}),
    layer('duplicate',180,250,200,300,{application:{technique:'screen',technology:'plastisol'}}),
    layer('dtf-second',150,650,80,80,{application:{technique:'dtf'}})
  ]);
  const result=quote(input('mixed',50,'same',p,pr)).get('mixed')!;
  assert.ok(result.price,JSON.stringify(result));
  assert.deepEqual(result.screenGroups?.map(g=>g.layerIndices),[[2]]);
  assert.deepEqual(result.dtfGroups?.map(g=>g.layerIndices),[[3],[0]]);
  assert.equal(result.price.printTotal,4600+2*130*50);
  assert.equal(result.price.garmentTotal,450*50);
  assert.equal(result.price.total,4600+2*130*50+450*50);
  assert.equal(result.price.lines.filter(l=>l.screenGroup).length,1);
  assert.ok(result.price.lines.every(l=>l.label.startsWith(l.screenGroup?'Шелкография · ':'ДТФ · ')));
});

test('Индивидуальные нанесения: 420 мм ДТФ не проверяются по ширине оборудования шелкографии',()=>{
  const pr=project([
    layer('screen',160,200,200,300,{application:{technique:'screen',technology:'plastisol'}}),
    layer('dtf',700,550,420,280,{application:{technique:'dtf'}})
  ]);
  const result=quote(input('mixed',50,'same',product(),pr)).get('mixed')!;
  assert.ok(result.price,JSON.stringify(result));
  assert.equal(result.dtfGroups?.[0].format,'A3');
  assert.equal(result.screenGroups?.[0].formatId,'a4');
  assert.equal(result.price.printTotal,4600+300*50);
});

test('Индивидуальные нанесения: раздельные эффекты не объединяются, пересечения разных проходов не получают автопрайс',()=>{
  const plain=layer('plain',100,100,80,80,{application:{technique:'screen',technology:'plastisol'}});
  const puff=layer('puff',190,100,80,80,{application:{technique:'screen',technology:'plastisol',effects:['puff']}});
  const pr=project([plain,puff]);
  const cfg=settings();cfg.effects[0].autoQuote=true;
  const planned=planScreenGroups(product(),pr,cfg);
  assert.deepEqual(planned.problems,[]);
  assert.deepEqual(planned.groups.map(g=>g.layerIndices),[[0],[1]]);
  assert.deepEqual(planned.groups.map(g=>g.effects),[[],['puff']]);
  const item=input('separate',50,'same',product(),pr);
  const out=calcScreenOrder([item],DEFAULT_PRICING,cfg).get('separate')!;
  assert.ok(out.price,JSON.stringify(out));
  assert.equal(out.price.printTotal,4600+(117*50+750));
  assert.ok(out.screenGroups?.every(g=>g.sharedRunQty===50));
  const effectOverlap=project([plain,{...puff,cx:130}]);
  const mixedOverlap=project([plain,{...puff,cx:130,application:{technique:'dtf'}}]);
  for(const candidate of [effectOverlap,mixedOverlap]){
    const item=input('overlap',50,'same',product(),candidate);
    assert.match(item.planning.problems.join(),/Нанесения разными технологиями или спецэффектами перекрываются/);
    const out=calcScreenOrder([item],DEFAULT_PRICING,cfg).get('overlap')!;
    assert.equal(out.price,null);
  }
  // Axis-aligned envelopes intersect, but the rotated rectangles are separate.
  const rotated=project([
    layer('screen',200,200,160,20,{rotation:45,application:{technique:'screen',technology:'plastisol'}}),
    layer('dtf',230,170,160,20,{rotation:45,application:{technique:'dtf'}})
  ]);
  assert.deepEqual(planScreenGroups(product(),rotated,cfg).problems,[]);
});

test('Индивидуальные нанесения: разные размеры, общая подготовка только для шелкографии',()=>{
  const p=product({sizes:[{name:'M',scale:1,widthCm:100,lengthCm:90},{name:'L',scale:1,widthCm:110,lengthCm:100}],garmentRates:[500,450,400,350]});
  const pr=project([
    layer('s',280,250,200,300,{application:{technique:'screen',technology:'plastisol'}}),
    layer('d',800,700,100,150,{application:{technique:'dtf'}})
  ],{quantity:55,sizeQuantities:{M:30,L:25}});
  const result=quote(input('mixed',55,'same',p,pr)).get('mixed')!;
  assert.ok(result.price,JSON.stringify(result));
  assert.equal(result.price.printTotal,77*55+750+110*55);
  assert.equal(result.price.garmentTotal,450*55);
  assert.equal(result.price.total,77*55+750+110*55+450*55);
  assert.deepEqual(result.screenGroups?.map(g=>[g.size,g.layerIndices,g.sharedRunQty]),[['M',[0],55],['L',[0],55]]);
  assert.deepEqual(result.dtfGroups?.map(g=>[g.size,g.layerIndices]),[['M',[1]],['L',[1]]]);
});

test('Индивидуальные нанесения: скрытая шелкография не блокирует ДТФ и не требует книги',()=>{
  const p=product({garmentRates:[500,450,400,350]});
  const pr=project([
    layer('screen',100,100,200,300,{visible:false,application:{technique:'screen',technology:'water'}}),
    layer('dtf',700,700,100,150,{application:{technique:'dtf'}})
  ],{color:'#000000'});
  const cfg=settings();cfg.book=[];
  const item=input('mixed',50,'same',p,pr);
  const out=calcScreenOrder([item],DEFAULT_PRICING,cfg).get('mixed')!;
  assert.ok(out.price,JSON.stringify(out));
  assert.equal(out.price.printTotal,130*50);
  assert.deepEqual(out.screenGroups,[]);
  assert.deepEqual(out.dtfGroups?.map(g=>g.layerIndices),[[1]]);
});

test('Индивидуальные нанесения: конфликт ткани и химии влияет на весь экземпляр, но не на другие изделия',()=>{
  const cfg=settings();cfg.technologies.find(t=>t.id==='water')!.autoQuote=true;cfg.technologies.find(t=>t.id==='discharge')!.autoQuote=true;
  const water=layer('water',100,100,80,80,{application:{technique:'screen',technology:'water'}});
  const plastisol=layer('plastic',800,800,80,80,{application:{technique:'screen',technology:'plastisol'}});
  const discharge=layer('discharge',100,100,80,80,{application:{technique:'screen',technology:'discharge'}});
  const dark='#151515',light='#e8e3d7';
  assert.match(planScreenGroups(product(),project([water],{color:dark}),cfg).problems.join(),/только на белых и светлых/);
  assert.match(planScreenGroups(product(),project([discharge],{color:light}),cfg).problems.join(),/только на тёмных/);
  assert.match(planScreenGroups(product(),project([water,plastisol],{color:light}),cfg).problems.join(),/нельзя смешивать/);
  const goodW=input('water',50,'same',product(),project([water],{color:light}));
  const goodD=input('discharge',50,'same',product(),project([discharge],{color:dark}));
  const result=calcScreenOrder([goodW,goodD],DEFAULT_PRICING,cfg);
  assert.ok(result.get('water')?.price);
  assert.ok(result.get('discharge')?.price);
  assert.equal(result.get('water')?.screenGroups?.[0].sharedRunQty,50);
  assert.equal(result.get('discharge')?.screenGroups?.[0].sharedRunQty,50);
});

test('Индивидуальные нанесения: невалидный ДТФ в смешанном заказе не даёт скидку на формы другой позиции',()=>{
  const p=product();
  const valid=input('valid',30,'same',p);
  const invalid=input('invalid',25,'same',p,project([
    layer('screen',180,250,200,300,{application:{technique:'screen',technology:'plastisol'}}),
    layer('dtf',700,600,600,600,{application:{technique:'dtf'}})
  ],{quantity:25}));
  const result=quote(valid,invalid);
  assert.equal(result.get('invalid')?.price,null);
  assert.equal(result.get('invalid')?.dtfGroups?.length,1);
  assert.equal(result.get('invalid')?.screenGroups?.length,1);
  assert.equal(result.get('valid')?.screenGroups?.[0].sharedRunQty,30);
  assert.equal(result.get('valid')?.price?.printTotal,11550);
});

test('Лимит физических форм выставляется даже без цены, независимо от тиража',()=>{
  const colors=Array.from({length:6},(_,i)=>ink({name:'Test '+i}));
  for(const qty of [1,49,50,51,1000]){
    const item=input('limit',qty,'same',product(),project([layer()],{color:'#191919',quantity:qty}),
      {status:'manual',inks:[base,...colors],reviewCodes:['form-limit'],reason:'Количество форм превышено'});
    item.planning.groups[0].hasVisibleArtwork=true;
    const r=quote(item).get('limit')!;
    assert.equal(r.price,null);
    assert.deepEqual(r.screenGroups?.[0].formLimit,{estimatedForms:7,maxForms:6,atLeast:false});
    assert.equal(r.screenGroups?.[0].forms,undefined);
    assert.equal(item.planning.groups[0].formLimit,undefined);
  }
  const item=input('boundary',100,'same',product(),project([layer()],{color:'#191919',quantity:100}),analysis(base,...colors.slice(0,5)));
  item.planning.groups[0].hasVisibleArtwork=true;
  const r=quote(item).get('boundary')!;
  assert.ok(r.price);assert.equal(r.screenGroups?.[0].formLimit,undefined);
  const cfg=settings();cfg.maxForms=5;
  assert.deepEqual(calcScreenOrder([item],DEFAULT_PRICING,cfg).get('boundary')?.screenGroups?.[0].formLimit,{estimatedForms:6,maxForms:5,atLeast:false});
  // Physical extra screens count, but price-only additions do not.
  cfg.maxForms=6;cfg.effects[0].extraForms=1;cfg.effects[0].autoQuote=false;
  item.planning.groups[0].effects=[cfg.effects[0].id];
  assert.deepEqual(calcScreenOrder([item],DEFAULT_PRICING,cfg).get('boundary')?.screenGroups?.[0].formLimit,{estimatedForms:7,maxForms:6,atLeast:false});
  cfg.effects[0].extraForms=0;cfg.effects[0].tariffExtraColors=2;
  assert.equal(calcScreenOrder([item],DEFAULT_PRICING,cfg).get('boundary')?.screenGroups?.[0].formLimit,undefined);
});

test('Лимит форм не подменяет обычную неопределённость анализа или отсутствие видимого принта',()=>{
  const item=input('manual',100,'same',product(),project([layer()],{quantity:100}),{status:'manual',inks:[ink()],reviewCodes:['book'],reason:'Нет книги'});
  const g=item.planning.groups[0];g.hasVisibleArtwork=true;
  assert.equal(quote(item).get('manual')?.screenGroups?.[0].formLimit,undefined);
  g.analysis={status:'manual',inks:[ink()],reviewCodes:['complex','form-limit']};
  assert.deepEqual(quote(item).get('manual')?.screenGroups?.[0].formLimit,{estimatedForms:7,maxForms:6,atLeast:true});
  g.hasVisibleArtwork=false;
  assert.equal(quote(item).get('manual')?.screenGroups?.[0].formLimit,undefined);
});

test('Неподтверждённая палитра v2 не объявляет лимит форм и не получает цену после замены краски',()=>{
  const cfg=settings();
  const colors=['#dd0000','#00aa00','#0000cc','#eeaa00','#880088','#888888','#111111'];
  const source:ScreenAnalysis={status:'manual',inks:colors.map((sourceHex,i)=>ink({sourceHex,hex:sourceHex,name:'Reference '+i})),
    reviewCodes:['complex','form-limit'],formCountsUnconfirmed:true,reason:'Цветовые ориентиры, требуется проверка'};
  for(const qty of [1,50,1000]){
    const pr=project([layer('a',180,250,200,300,{application:{technique:'screen',technology:'plastisol',
      colorEffects:[{effectId:'foil',mode:'replace',colors:colors.slice(0,3)}]}})],{quantity:qty});
    const item=input('unknown',qty,'same',product(),pr,source);
    item.planning.groups[0].hasVisibleArtwork=true;
    const r=calcScreenOrder([item],DEFAULT_PRICING,cfg).get('unknown')!;
    assert.equal(r.price,null);
    const group=r.screenGroups![0];
    assert.equal(group.forms,undefined);
    assert.equal(group.formLimit,undefined);
    assert.equal(group.formBreakdown,undefined);
    assert.equal(group.effectOperations?.[0]?.formCountsUnconfirmed,true);
    assert.deepEqual(group.effectOperations?.[0]?.colors,colors.slice(0,3).sort());
  }
});
