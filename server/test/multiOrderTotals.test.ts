import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {MultiOrderLine,Product,Project,Layer} from '../../shared/types';
import {aggregateMultiOrder,summarizeMultiOrderLine} from '../../shared/multiOrder';
import {calcPrice} from '../../shared/pricing';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';

const base:Product={id:'shirt',name:'Футболка',version:1,status:'published',patternId:'',createdAt:'',updatedAt:'',
  pieces:[{id:'piece',name:'Перед',side:'front',glbKey:'f',width:400,height:500,contour:[[0,0],[400,0],[400,500],[0,500]]}],
  sizes:[{name:'M',scale:1}],baseSize:'M',colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:'',
  techniques:[DTF_NAME],garmentRates:[500,450,400,350]};
const print:Layer={id:'print',type:'text',text:'Test',pieceId:'piece',cx:200,cy:200,width:160,height:210,rotation:0,visible:true};
function line(id:string,product:Product,quantity:number,over:Partial<Project>={}):MultiOrderLine {
  const size=product.sizes[0].name;
  const project:Project={id,productId:product.id,productVersion:product.version,color:'#ffffff',size,
    technique:product.printTechnique??DTF_NAME,quantity,sizeQuantities:{[size]:quantity},layers:[print],createdAt:'',updatedAt:'',...over};
  return {id,product,project,price:calcPrice({product,project,pricing:DEFAULT_PRICING})};
}

test('ДТФ: две независимые позиции по 5 шт не получают тариф общего тиража 10 шт',()=>{
  const shirt=line('a',base,5);
  const sweatshirt=line('b',{...base,id:'sweatshirt',name:'Свитшот',garmentRates:[1000,900,800,700]},5);
  assert.equal(shirt.price.price!.lines[0].perItemRub,430);
  assert.equal(sweatshirt.price.price!.lines[0].perItemRub,430);
  assert.deepEqual(aggregateMultiOrder([shirt,sweatshirt]),{quantity:10,knownTotal:11800,
    knownPrintTotal:4300,knownGarmentTotal:7500,total:11800,unpricedItems:0});
  assert.equal(shirt.price.dtfGroups!.length,1);
  assert.equal(sweatshirt.price.dtfGroups!.length,1);
  assert.equal(summarizeMultiOrderLine(sweatshirt).productName,'Свитшот');
});

test('Общий заказ: рассчитанная печать без цены изделия и ручной расчёт не выдаются за итог',()=>{
  const shirt=line('a',base,5);
  const noBlank=line('b',{...base,id:'unknown',garmentRates:undefined},5);
  const mug=line('c',{...base,id:'mug',name:'Кружка',productMode:'volume',sizeMode:'fixed',baseSize:FIXED_SIZE,
    sizes:[{name:FIXED_SIZE,scale:1}],printPricing:'quote',printTechnique:'Сублимация'},2);
  assert.equal(noBlank.price.price!.garmentTotal,null);
  assert.equal(mug.price.price,null);
  const totals=aggregateMultiOrder([shirt,noBlank,mug]);
  assert.deepEqual(totals,{quantity:12,knownTotal:6800,knownPrintTotal:4300,knownGarmentTotal:2500,total:null,unpricedItems:2});
  assert.equal(summarizeMultiOrderLine(mug).sizeMode,'fixed');
  const empty=line('d',base,0);
  assert.equal(aggregateMultiOrder([empty]).total,null);
  assert.equal(aggregateMultiOrder([]).total,null);
});

test('Общий заказ: денежные суммы складываются без дрейфа копеек',()=>{
  const a=line('a',base,1),b=line('b',base,1);
  a.price.price={qty:1,perItem:0.1,total:0.1,printTotal:0.1,garmentTotal:0,lines:[],notes:[]};
  b.price.price={qty:1,perItem:0.2,total:0.2,printTotal:0.2,garmentTotal:0,lines:[],notes:[]};
  assert.equal(aggregateMultiOrder([a,b]).total,0.3);
});