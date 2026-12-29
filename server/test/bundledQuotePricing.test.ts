import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Layer, MultiOrderLine, Piece, Product, Project} from '../../shared/types';
import {calcPrice} from '../../shared/pricing';
import {aggregateMultiOrder} from '../../shared/multiOrder';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE, printTechniqueName} from '../../shared/productMode';
import {DEFAULT_PRICING} from '../lib/defaultPricing';

const white={name:'Белый',hex:'#ffffff',dark:false};
const rectangle=(id='wrap',width=205,height=96):Piece=>({id,name:id,glbKey:id,side:'other',width,height,
  contour:[[0,0],[width,0],[width,height],[0,height]]});
const mug=(over:Partial<Product>={}):Product=>({id:'mug',name:'Кружка',status:'published',version:1,patternId:'',
  pieces:[rectangle()],sizes:[{name:FIXED_SIZE,scale:1}],baseSize:FIXED_SIZE,productMode:'volume',sizeMode:'fixed',
  printPricing:'quote',printTechnique:'Сублимация',quotePriceIncludesPrint:true,garmentRates:[510,450,400,350],
  colors:[white],techniques:['Сублимация'],fabric:'',createdAt:'',updatedAt:'',...over});
const text=(id='print',cx=100,cy=48,width=100,height=40,over:Partial<Layer>={}):Layer=>({id,pieceId:'wrap',
  type:'text',text:'TEXT',cx,cy,width,height,rotation:0,visible:true,...over});
const project=(p:Product,quantity=1,over:Partial<Project>={}):Project=>({id:'project',productId:p.id,productVersion:1,
  color:'#ffffff',size:p.sizes[0].name,quantity,technique:printTechniqueName(p),createdAt:'',updatedAt:'',layers:[text()],...over});
const calc=(p:Product,pr:Project)=>calcPrice({product:p,project:pr,pricing:DEFAULT_PRICING});
const option={id:'blue',name:'Голубая',colors:[white],properties:[],rates:[660,590,540,500]};

test('Кружка: цена за единицу уже включает сублимацию; печатный план идентичен ручному расчёту',()=>{
  const p=mug({pieces:[rectangle('wrap',720,100),rectangle('second',100,100)],options:[option],garmentTierStarts:[1,10,50,100]});
  const pr=project(p,10,{optionId:'blue',layers:[text('left',-15,50,80,40),text('far',680,50,80,40),
    text('other',50,50,20,20,{pieceId:'second'}),text('outside',-150,50,40,40),text('hidden',360,50,300,30,{visible:false})],safeMarginMm:0});
  const bundled=calc(p,pr);
  assert.deepEqual(bundled.price,{qty:10,perItem:590,total:5900,garmentTotal:5900,printTotal:0,
    lines:[],notes:['Нанесение включено в стоимость изделия.'],includesPrint:true});
  assert.equal(bundled.knownGarmentTotal,undefined);
  assert.deepEqual(bundled.problems,[]);
  assert.ok(bundled.warnings.some(w=>w.includes('полностью вне')));
  assert.ok(!bundled.warnings.some(w=>w.includes('Стоимость нанесения уточнит')));
  assert.ok(bundled.dtfGroups!.every(g=>g.format===undefined));
  // Same groups/geometry, including the oversized 720mm printable area, outside and hidden art.
  const old=calc({...p,quotePriceIncludesPrint:false},pr);
  assert.equal(old.price,null);assert.equal(old.knownGarmentTotal,5900);
  assert.deepEqual(bundled.dtfGroups,old.dtfGroups);
  assert.deepEqual(bundled.problems,old.problems);
  assert.deepEqual(bundled.warnings,old.warnings.filter(w=>w!=='Стоимость нанесения уточнит менеджер.'));
  assert.deepEqual(old,calc({...p,quotePriceIncludesPrint:undefined},pr));
});

test('Цена включённого нанесения: базовый тариф, тираж, копейки, отсутствие принта/ставки',()=>{
  const p=mug({garmentRates:[510.15,450,400,350]});
  const missingArt=calc(p,project(p,3,{layers:[]}));
  assert.equal(missingArt.price!.total,1530.45);
  assert.equal(missingArt.price!.perItem,510.15);
  assert.equal(missingArt.price!.includesPrint,true);
  assert.ok(missingArt.problems.some(s=>s.includes('нет принтов')));
  assert.deepEqual(missingArt.dtfGroups,[]); // checkout still needs a plan
  assert.deepEqual(calc(p,project(p,0)),{price:null,problems:[],warnings:[],dtfGroups:[]});
  const noRate=calc({...p,garmentRates:[null,450,400,350]},project(p));
  assert.equal(noRate.price,null);assert.equal(noRate.knownGarmentTotal,undefined);
  assert.equal(noRate.dtfGroups?.length,1);
  assert.ok(noRate.warnings.some(w=>w.includes('Стоимость изделия с нанесением')));
  const invalid=calc({...p,garmentRates:[-1,450,400,350]},project(p));
  assert.equal(invalid.price,null);
  const noVariant=calc({...p,options:[option]},project(p));
  assert.equal(noVariant.price,null);assert.equal(noVariant.knownGarmentTotal,undefined);
});

test('Плоское изделие с габаритами: общий тираж по вариантам размеров, физические группы сохраняются',()=>{
  const p=mug({id:'flat',productMode:'flat',sizeMode:'dimensions',baseSize:'Малый',
    sizes:[{name:'Малый',scale:1,widthCm:20,lengthCm:10},{name:'Большой',scale:1,widthCm:30,lengthCm:15}],
    garmentTierStarts:[1,10,50,100],garmentRates:[500,400,350,300]});
  const pr=project(p,12,{size:'Малый',sizeQuantities:{Малый:4,Большой:8}});
  const bundled=calc(p,pr);
  assert.equal(bundled.price?.qty,12);assert.equal(bundled.price?.total,4800);
  assert.deepEqual(bundled.dtfGroups?.map(g=>g.size),['Малый','Большой']);
  assert.deepEqual(bundled.dtfGroups,calc({...p,quotePriceIncludesPrint:false},pr).dtfGroups);
});

test('Смешанный заказ: включённое нанесение не начисляется повторно, ручная позиция не выдаётся за полный итог',()=>{
  const included=mug({options:[option]});
  const apparel=mug({id:'shirt',productMode:'apparel',sizeMode:'apparel',sizes:[{name:'M',scale:1}],baseSize:'M',
    printPricing:'dtf',quotePriceIncludesPrint:false,garmentRates:[500,450,400,350],
    techniques:[DTF_NAME],pieces:[rectangle('wrap',400,500)]});
  const line=(id:string,p:Product,qty:number,over:Partial<Project>={}):MultiOrderLine=>{
    const pr=project(p,qty,over);return {id,product:p,project:pr,price:calc(p,pr)};
  };
  const a=line('a',included,2,{optionId:'blue'}),b=line('b',apparel,5,{layers:[text('shirt',200,200,160,210)]});
  const pb=b.price.price!;assert.equal(a.price.price?.total,1320);assert.ok(pb.printTotal!>0);
  assert.deepEqual(aggregateMultiOrder([a,b]),{quantity:7,knownTotal:1320+pb.total,
    knownPrintTotal:pb.printTotal,knownGarmentTotal:1320+pb.garmentTotal!,total:1320+pb.total,unpricedItems:0});
  const manual=line('c',{...included,quotePriceIncludesPrint:false},1,{optionId:'blue'});
  assert.equal(manual.price.price,null);assert.equal(manual.price.knownGarmentTotal,660);
  assert.deepEqual(aggregateMultiOrder([a,b,manual]),{quantity:8,knownTotal:1980+pb.total,
    knownPrintTotal:pb.printTotal,knownGarmentTotal:1980+pb.garmentTotal!,total:null,unpricedItems:1});
});
